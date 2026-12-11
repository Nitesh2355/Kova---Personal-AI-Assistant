import { GoogleGenAI, ThinkingLevel, type Schema } from '@google/genai';

export interface AiGenerateTextRequest {
  systemInstruction?: string;
  contents: string | Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
  thinkingLevel?: ThinkingLevel;
  responseSchema?: Schema;
  jsonMode?: boolean;
}

export interface AiTranscribeAudioRequest {
  base64Audio: string;
  mimeType: string;
  prompt: string;
}

/**
 * Modular server-side AI Provider abstraction so another provider
 * can be plugged in later without rewriting Kova's domain workflows.
 */
export interface AiProvider {
  readonly name: string;
  generateText(req: AiGenerateTextRequest): Promise<string>;
  transcribeAudio(req: AiTranscribeAudioRequest): Promise<string>;
}

export class AiServiceError extends Error {
  readonly statusCode: number;
  readonly userMessage: string;

  constructor(statusCode: number, userMessage: string, causeMessage?: string) {
    super(causeMessage || userMessage);
    this.name = 'AiServiceError';
    this.statusCode = statusCode;
    this.userMessage = userMessage;
  }
}

const GEMINI_TIMEOUT_MS = 22_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new AiServiceError(
          504,
          'Kova AI took too long to respond. Please try again in a moment.',
          `Gemini request timed out after ${ms}ms`,
        ),
      );
    }, ms);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function classifyProviderError(err: unknown): AiServiceError {
  if (err instanceof AiServiceError) return err;
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('403') ||
    lower.includes('gemini_api_key')
  ) {
    return new AiServiceError(
      403,
      'Gemini API key is missing or invalid on the server. Please verify GEMINI_API_KEY in your deployment environment variables.',
      'Gemini API authentication error',
    );
  }

  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return new AiServiceError(
      429,
      'Gemini API quota limit reached. Please wait a moment and try again.',
      'Gemini API quota exceeded',
    );
  }

  if (lower.includes('404') || lower.includes('not_found') || lower.includes('not found')) {
    return new AiServiceError(
      502,
      'The configured Gemini model is temporarily unavailable for this API key. Please try again shortly.',
      'Gemini model not found',
    );
  }

  if (
    lower.includes('fetch failed') ||
    lower.includes('enotfound') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('network')
  ) {
    return new AiServiceError(
      503,
      'Could not reach Gemini AI due to a network issue. Please try again shortly.',
      'Gemini network failure',
    );
  }

  return new AiServiceError(
    500,
    'Kova AI could not complete that request right now. Please try again.',
    'Gemini unexpected upstream error',
  );
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof AiServiceError && err.statusCode === 504) return false;
  const raw = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    raw.includes('503') ||
    raw.includes('502') ||
    raw.includes('unavailable') ||
    raw.includes('etimedout') ||
    raw.includes('econnreset') ||
    raw.includes('fetch failed')
  );
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await withTimeout(fn(), GEMINI_TIMEOUT_MS);
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isRetryableError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 450 * attempt));
        continue;
      }
      throw classifyProviderError(err);
    }
  }
  throw classifyProviderError(lastErr);
}

class GeminiAiProvider implements AiProvider {
  readonly name = 'gemini';
  private client: GoogleGenAI | null = null;
  private transcribeClient: GoogleGenAI | null = null;
  private cachedKey: string | null = null;

  private getApiKey(): string {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      throw new AiServiceError(
        503,
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in your server environment secrets.',
      );
    }
    return apiKey;
  }

  private getClient(): GoogleGenAI {
    const apiKey = this.getApiKey();
    if (!this.client || this.cachedKey !== apiKey) {
      this.cachedKey = apiKey;
      this.client = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      // @google/genai >= 3.0 defaults to v1; gemini-3.5-transcribe requires v1beta.
      this.transcribeClient = new GoogleGenAI({
        apiKey,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    }
    return this.client;
  }

  private getTranscribeClient(): GoogleGenAI {
    this.getClient();
    return this.transcribeClient!;
  }

  async generateText(req: AiGenerateTextRequest): Promise<string> {
    return withRetry(async () => {
      const ai = this.getClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: req.contents,
        config: {
          systemInstruction: req.systemInstruction,
          thinkingConfig: req.thinkingLevel
            ? { thinkingLevel: req.thinkingLevel }
            : { thinkingLevel: ThinkingLevel.LOW },
          ...(req.jsonMode || req.responseSchema
            ? {
                responseMimeType: 'application/json',
                ...(req.responseSchema ? { responseSchema: req.responseSchema } : {}),
              }
            : {}),
        },
      });
      return (response.text ?? '').trim();
    });
  }

  async transcribeAudio(req: AiTranscribeAudioRequest): Promise<string> {
    return withRetry(async () => {
      const ai = this.getTranscribeClient();
      const cleanMime = req.mimeType.split(';')[0].trim() || 'audio/webm';
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: req.base64Audio,
              },
            },
            { text: req.prompt },
          ],
        },
      });
      return (response.text ?? '').trim();
    });
  }
}

let activeProvider: AiProvider | null = null;

export function getAiProvider(): AiProvider {
  if (!activeProvider) {
    activeProvider = new GeminiAiProvider();
  }
  return activeProvider;
}
