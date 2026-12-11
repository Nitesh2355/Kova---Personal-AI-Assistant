import { GoogleGenAI, ThinkingLevel, type Schema } from '@google/genai';

export const GEMINI_TEXT_MODEL = 'gemini-4-hydrogen';
export const GEMINI_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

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

export type AiErrorSource = 'request_validation' | 'supabase' | 'gemini' | 'server';

export class AiServiceError extends Error {
  readonly statusCode: number;
  readonly userMessage: string;
  readonly source: AiErrorSource;
  readonly providerCode: string;
  readonly model: string | null;
  readonly sanitizedProviderMessage: string;

  constructor(params: {
    statusCode: number;
    userMessage: string;
    source?: AiErrorSource;
    providerCode?: string;
    model?: string | null;
    sanitizedProviderMessage?: string;
  }) {
    super(params.sanitizedProviderMessage || params.userMessage);
    this.name = 'AiServiceError';
    this.statusCode = params.statusCode;
    this.userMessage = params.userMessage;
    this.source = params.source ?? 'gemini';
    this.providerCode = params.providerCode ?? 'GEMINI_ERROR';
    this.model = params.model ?? null;
    this.sanitizedProviderMessage = params.sanitizedProviderMessage || params.userMessage;
  }
}

const GEMINI_TIMEOUT_MS = 22_000;

function sanitizeProviderText(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

interface ExtractedProviderError {
  httpStatus: number | null;
  providerCode: string | null;
  message: string;
}

function extractProviderErrorDetails(err: unknown): ExtractedProviderError {
  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  let httpStatus: number | null =
    typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status <= 599
      ? errObj.status
      : null;
  let providerCode: string | null =
    typeof errObj?.code === 'string' && errObj.code.trim() ? errObj.code.trim() : null;

  const rawMessage = err instanceof Error ? err.message : String(err || '');
  let extractedMessage = rawMessage;

  // @google/genai ApiError often embeds the upstream JSON payload in err.message
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: {
          code?: number;
          status?: string;
          message?: string;
          details?: Array<{ reason?: string; message?: string }>;
        };
      };
      if (parsed?.error) {
        if (
          httpStatus === null &&
          typeof parsed.error.code === 'number' &&
          parsed.error.code >= 400 &&
          parsed.error.code <= 599
        ) {
          httpStatus = parsed.error.code;
        }
        const detailReason = parsed.error.details?.find((d) => typeof d?.reason === 'string')?.reason;
        if (detailReason) {
          providerCode = detailReason;
        } else if (typeof parsed.error.status === 'string' && parsed.error.status.trim()) {
          providerCode = parsed.error.status.trim();
        }
        if (typeof parsed.error.message === 'string' && parsed.error.message.trim()) {
          extractedMessage = parsed.error.message;
        }
      }
    } catch {
      // Keep raw message if not valid JSON
    }
  }

  return {
    httpStatus,
    providerCode,
    message: sanitizeProviderText(extractedMessage || 'Unknown Gemini provider error'),
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, model: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new AiServiceError({
          statusCode: 504,
          userMessage: 'Kova AI took too long to respond. Please try again in a moment.',
          source: 'gemini',
          providerCode: 'DEADLINE_EXCEEDED',
          model,
          sanitizedProviderMessage: `Gemini request timed out after ${ms}ms`,
        }),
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

function classifyProviderError(err: unknown, model: string): AiServiceError {
  if (err instanceof AiServiceError) return err;

  const details = extractProviderErrorDetails(err);
  const lower = `${details.providerCode ?? ''} ${details.message}`.toLowerCase();

  // Preserve original HTTP status and error code instead of collapsing errors
  if (
    details.providerCode === 'API_KEY_INVALID' ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid')
  ) {
    return new AiServiceError({
      statusCode: details.httpStatus ?? 400,
      userMessage:
        'Gemini rejected the configured API key (API_KEY_INVALID). Verify GEMINI_API_KEY in your server environment.',
      source: 'gemini',
      providerCode: 'API_KEY_INVALID',
      model,
      sanitizedProviderMessage: details.message,
    });
  }

  if (
    details.httpStatus === 403 ||
    details.httpStatus === 401 ||
    details.providerCode === 'PERMISSION_DENIED' ||
    lower.includes('permission_denied')
  ) {
    return new AiServiceError({
      statusCode: details.httpStatus ?? 403,
      userMessage:
        'Gemini API key does not have permission for this model or request (PERMISSION_DENIED).',
      source: 'gemini',
      providerCode: details.providerCode ?? 'PERMISSION_DENIED',
      model,
      sanitizedProviderMessage: details.message,
    });
  }

  if (
    details.httpStatus === 404 ||
    details.providerCode === 'NOT_FOUND' ||
    lower.includes('not_found') ||
    lower.includes('is not found')
  ) {
    return new AiServiceError({
      statusCode: 404,
      userMessage: `Gemini model "${model}" is not available for this API key or API version (NOT_FOUND).`,
      source: 'gemini',
      providerCode: details.providerCode ?? 'NOT_FOUND',
      model,
      sanitizedProviderMessage: details.message,
    });
  }

  if (
    details.httpStatus === 429 ||
    details.providerCode === 'RESOURCE_EXHAUSTED' ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota')
  ) {
    return new AiServiceError({
      statusCode: 429,
      userMessage: 'Gemini API quota limit reached. Please wait a moment and try again.',
      source: 'gemini',
      providerCode: details.providerCode ?? 'RESOURCE_EXHAUSTED',
      model,
      sanitizedProviderMessage: details.message,
    });
  }

  if (
    details.httpStatus === 400 ||
    details.providerCode === 'INVALID_ARGUMENT' ||
    details.providerCode === 'FAILED_PRECONDITION' ||
    lower.includes('invalid_argument')
  ) {
    const code = details.providerCode ?? 'INVALID_ARGUMENT';
    return new AiServiceError({
      statusCode: 400,
      userMessage: `Gemini rejected the request (${code}): ${details.message}`,
      source: 'gemini',
      providerCode: code,
      model,
      sanitizedProviderMessage: details.message,
    });
  }

  if (
    details.httpStatus === 503 ||
    lower.includes('fetch failed') ||
    lower.includes('enotfound') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('network')
  ) {
    return new AiServiceError({
      statusCode: 503,
      userMessage: 'Could not reach Gemini AI due to a temporary service or network issue. Please try again shortly.',
      source: 'gemini',
      providerCode: details.providerCode ?? 'UNAVAILABLE',
      model,
      sanitizedProviderMessage: details.message,
    });
  }

  return new AiServiceError({
    statusCode: details.httpStatus && details.httpStatus >= 400 ? details.httpStatus : 500,
    userMessage: 'Kova AI could not complete that request right now. Please try again.',
    source: 'gemini',
    providerCode: details.providerCode ?? 'INTERNAL_ERROR',
    model,
    sanitizedProviderMessage: details.message,
  });
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof AiServiceError && err.statusCode === 504) return false;
  const details = extractProviderErrorDetails(err);
  if (details.httpStatus && details.httpStatus >= 400 && details.httpStatus < 500) {
    return false;
  }
  const lower = details.message.toLowerCase();
  return (
    details.httpStatus === 503 ||
    details.httpStatus === 502 ||
    lower.includes('unavailable') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed')
  );
}

async function withRetry<T>(fn: () => Promise<T>, model: string, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await withTimeout(fn(), GEMINI_TIMEOUT_MS, model);
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isRetryableError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 450 * attempt));
        continue;
      }
      throw classifyProviderError(err, model);
    }
  }
  throw classifyProviderError(lastErr, model);
}

class GeminiAiProvider implements AiProvider {
  readonly name = 'gemini';
  private client: GoogleGenAI | null = null;
  private transcribeClient: GoogleGenAI | null = null;
  private cachedKey: string | null = null;

  private getApiKey(model: string): string {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      throw new AiServiceError({
        statusCode: 503,
        userMessage:
          'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in your server environment secrets.',
        source: 'server',
        providerCode: 'GEMINI_NOT_CONFIGURED',
        model,
        sanitizedProviderMessage: 'Missing GEMINI_API_KEY environment variable',
      });
    }
    return apiKey;
  }

  private getClient(model: string): GoogleGenAI {
    const apiKey = this.getApiKey(model);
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
    this.getClient(GEMINI_TRANSCRIBE_MODEL);
    return this.transcribeClient!;
  }

  async generateText(req: AiGenerateTextRequest): Promise<string> {
    return withRetry(async () => {
      const ai = this.getClient(GEMINI_TEXT_MODEL);
      const response = await ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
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
    }, GEMINI_TEXT_MODEL);
  }

  async transcribeAudio(req: AiTranscribeAudioRequest): Promise<string> {
    return withRetry(async () => {
      const ai = this.getTranscribeClient();
      const cleanMime = req.mimeType.split(';')[0].trim() || 'audio/webm';
      const response = await ai.models.generateContent({
        model: GEMINI_TRANSCRIBE_MODEL,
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
    }, GEMINI_TRANSCRIBE_MODEL);
  }
}

let activeProvider: AiProvider | null = null;

export function getAiProvider(): AiProvider {
  if (!activeProvider) {
    activeProvider = new GeminiAiProvider();
  }
  return activeProvider;
}
