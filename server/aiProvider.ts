import { GoogleGenAI, ThinkingLevel, type Schema } from '@google/genai';
import type { ActiveAiProviderId, AiKeyStatus, AiModelInfo } from '../src/shared/types.ts';
import { sanitizeSecretText } from './crypto.ts';
import {
  DEFAULT_GEMINI_TEXT_MODEL,
  DEFAULT_GEMINI_TRANSCRIBE_MODEL,
  DEFAULT_OPENAI_TEXT_MODEL,
  DEFAULT_OPENAI_TRANSCRIBE_MODEL,
  getCatalogModels,
  inferModelInfo,
} from './modelCatalog.ts';

export const GEMINI_TEXT_MODEL = DEFAULT_GEMINI_TEXT_MODEL;
export const GEMINI_TRANSCRIBE_MODEL = DEFAULT_GEMINI_TRANSCRIBE_MODEL;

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
  languageHint?: string;
}

export interface AiUsageMetadata {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export interface AiExecutionResult {
  text: string;
  provider: ActiveAiProviderId;
  model: string;
  usage: AiUsageMetadata;
  keyId: string | null;
  fallbackUsed: boolean;
}

export interface AiProviderTestOutput {
  valid: boolean;
  provider: ActiveAiProviderId;
  status: AiKeyStatus;
  message: string;
  testedAt: string;
  checksBillingQuota: boolean;
  availableModels: AiModelInfo[];
}

export type AiErrorSource = 'request_validation' | 'supabase' | 'gemini' | 'openai' | 'server';

export type AiFailureCategory =
  | 'auth_invalid'
  | 'bad_request'
  | 'quota_exhausted'
  | 'rate_limited'
  | 'timeout'
  | 'outage'
  | 'model_not_found'
  | 'model_access'
  | 'not_configured'
  | 'internal';

export class AiServiceError extends Error {
  readonly statusCode: number;
  readonly userMessage: string;
  readonly source: AiErrorSource;
  readonly providerCode: string;
  readonly model: string | null;
  readonly sanitizedProviderMessage: string;
  readonly failureCategory: AiFailureCategory;

  constructor(params: {
    statusCode: number;
    userMessage: string;
    source?: AiErrorSource;
    providerCode?: string;
    model?: string | null;
    sanitizedProviderMessage?: string;
    failureCategory?: AiFailureCategory;
  }) {
    super(params.sanitizedProviderMessage || params.userMessage);
    this.name = 'AiServiceError';
    this.statusCode = params.statusCode;
    this.userMessage = params.userMessage;
    this.source = params.source ?? 'gemini';
    this.providerCode = params.providerCode ?? 'AI_PROVIDER_ERROR';
    this.model = params.model ?? null;
    this.sanitizedProviderMessage = sanitizeSecretText(
      params.sanitizedProviderMessage || params.userMessage,
    );
    this.failureCategory = params.failureCategory ?? 'internal';
  }

  /**
   * Automatic fallback is allowed on quota exhaustion, temporary rate limits,
   * timeouts, transient outages, or model availability/permission mismatches.
   * Never retry or mask invalid API keys, authentication failures, or malformed requests.
   */
  get isFallbackEligible(): boolean {
    return (
      this.failureCategory === 'quota_exhausted' ||
      this.failureCategory === 'rate_limited' ||
      this.failureCategory === 'timeout' ||
      this.failureCategory === 'outage' ||
      this.failureCategory === 'model_not_found' ||
      this.failureCategory === 'model_access'
    );
  }

  /**
   * Only brief transient service/network outages are eligible for a single short retry
   * when no healthy fallback candidate is available. Never retry quota exhaustion,
   * auth errors, timeouts, or bad requests.
   */
  get isTransientRetryable(): boolean {
    return this.failureCategory === 'outage';
  }

  /**
   * Cooldown duration before attempting this key again when healthier alternatives exist.
   */
  get cooldownMs(): number {
    switch (this.failureCategory) {
      case 'quota_exhausted':
        return 20 * 60 * 1000; // 20 minutes - avoid hammering exhausted billing/daily quota
      case 'rate_limited':
        return 45 * 1000; // 45 seconds
      case 'outage':
      case 'timeout':
        return 60 * 1000; // 60 seconds
      default:
        return 0;
    }
  }

  /**
   * Maps failure category to accurate key health status.
   * Never classifies temporary network/outage/timeout/model issues as an invalid key.
   */
  get keyStatusImpact(): AiKeyStatus | null {
    switch (this.failureCategory) {
      case 'auth_invalid':
        return 'invalid';
      case 'quota_exhausted':
        return 'quota_exceeded';
      case 'rate_limited':
        return 'rate_limited';
      case 'outage':
      case 'timeout':
      case 'internal':
        return 'temporarily_unavailable';
      case 'model_not_found':
      case 'model_access':
        return 'model_error';
      default:
        return null;
    }
  }
}

export interface AiRouteCandidate {
  provider: ActiveAiProviderId;
  model: string;
  apiKey: string;
  keyId: string | null;
  label: string;
  isLegacyEnv?: boolean;
}

export interface AiExecutionRunner {
  generateText(req: AiGenerateTextRequest): Promise<AiExecutionResult>;
  transcribeAudio(req: AiTranscribeAudioRequest): Promise<AiExecutionResult>;
  getLastExecution?: () => {
    provider: ActiveAiProviderId;
    model: string;
    fallbackUsed: boolean;
  } | null;
}

/**
 * Provider-independent adapter contract.
 * Extensible for OpenRouter, Claude (Anthropic), and DeepSeek by adding new adapters.
 */
export interface AiProviderAdapter {
  readonly id: ActiveAiProviderId;
  generateText(params: {
    apiKey: string;
    model: string;
    request: AiGenerateTextRequest;
  }): Promise<{ text: string; usage: AiUsageMetadata }>;
  transcribeAudio(params: {
    apiKey: string;
    model: string;
    request: AiTranscribeAudioRequest;
  }): Promise<{ text: string; usage: AiUsageMetadata }>;
  testKey(apiKey: string): Promise<AiProviderTestOutput>;
  listModels(apiKey: string): Promise<AiModelInfo[]>;
}

const PROVIDER_TIMEOUT_MS = 22_000;
const KEY_TEST_TIMEOUT_MS = 12_000;
const MAX_FALLBACK_CANDIDATES = 4;

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  source: ActiveAiProviderId,
  model: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new AiServiceError({
          statusCode: 504,
          userMessage: `${source === 'openai' ? 'OpenAI' : 'Gemini'} took too long to respond. Please try again in a moment.`,
          source,
          providerCode: 'DEADLINE_EXCEEDED',
          model,
          sanitizedProviderMessage: `${source} request timed out after ${ms}ms`,
          failureCategory: 'timeout',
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

// =========================================================================
// GEMINI PROVIDER ADAPTER (Official @google/genai SDK)
// =========================================================================

interface ExtractedGeminiError {
  httpStatus: number | null;
  providerCode: string | null;
  message: string;
}

function extractGeminiErrorDetails(err: unknown): ExtractedGeminiError {
  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  let httpStatus: number | null =
    typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status <= 599
      ? errObj.status
      : null;
  let providerCode: string | null =
    typeof errObj?.code === 'string' && errObj.code.trim() ? errObj.code.trim() : null;

  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof errObj?.message === 'string'
        ? errObj.message
        : String(err || '');
  let extractedMessage = rawMessage;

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
    message: sanitizeSecretText(extractedMessage || 'Unknown Gemini provider error'),
  };
}

export function classifyGeminiError(err: unknown, model: string): AiServiceError {
  if (err instanceof AiServiceError) return err;

  const details = extractGeminiErrorDetails(err);
  const errObj = err as { name?: unknown; code?: unknown; cause?: { name?: unknown; code?: unknown; message?: unknown } } | null;
  const errName = typeof errObj?.name === 'string' ? errObj.name : '';
  const errCode = typeof errObj?.code === 'string' ? errObj.code : '';
  const causeText = errObj?.cause
    ? `${typeof errObj.cause.name === 'string' ? errObj.cause.name : ''} ${typeof errObj.cause.code === 'string' ? errObj.cause.code : ''} ${typeof errObj.cause.message === 'string' ? errObj.cause.message : ''}`
    : '';
  const lower = `${errName} ${errCode} ${causeText} ${details.providerCode ?? ''} ${details.message}`.toLowerCase();

  if (
    details.providerCode === 'API_KEY_INVALID' ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    details.httpStatus === 401
  ) {
    return new AiServiceError({
      statusCode: 401,
      userMessage: 'Gemini rejected the API key. Check your key in Settings -> AI Providers.',
      source: 'gemini',
      providerCode: 'API_KEY_INVALID',
      model,
      sanitizedProviderMessage: details.message,
      failureCategory: 'auth_invalid',
    });
  }

  if (
    details.httpStatus === 403 ||
    details.providerCode === 'PERMISSION_DENIED' ||
    lower.includes('permission_denied')
  ) {
    const isExplicitKeyAuthFailure =
      lower.includes('api key not valid') ||
      lower.includes('api_key_invalid') ||
      lower.includes('revoked') ||
      lower.includes('expired') ||
      lower.includes('unregistered callers');
    return new AiServiceError({
      statusCode: 403,
      userMessage: isExplicitKeyAuthFailure
        ? 'Gemini rejected this API key. Verify or rotate your key in Settings -> AI Providers.'
        : `Gemini API key does not have access to model "${model}" (permission restricted).`,
      source: 'gemini',
      providerCode: details.providerCode ?? 'PERMISSION_DENIED',
      model,
      sanitizedProviderMessage: details.message,
      failureCategory: isExplicitKeyAuthFailure ? 'auth_invalid' : 'model_access',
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
      userMessage: `Gemini model "${model}" is not available for this API key.`,
      source: 'gemini',
      providerCode: details.providerCode ?? 'NOT_FOUND',
      model,
      sanitizedProviderMessage: details.message,
      failureCategory: 'model_not_found',
    });
  }

  if (
    details.httpStatus === 429 ||
    details.providerCode === 'RESOURCE_EXHAUSTED' ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    const isDailyQuota =
      lower.includes('per day') ||
      lower.includes('daily') ||
      lower.includes('exceeded your current quota') ||
      lower.includes('billing') ||
      lower.includes('free_tier') ||
      lower.includes('limit: 0');
    return new AiServiceError({
      statusCode: 429,
      userMessage: isDailyQuota
        ? 'Gemini daily or billing quota reached for this API key. Check your Google AI Studio quota or switch to a backup provider.'
        : 'Gemini temporary rate limit reached. Kova will cool down briefly and retry or use a backup model.',
      source: 'gemini',
      providerCode: isDailyQuota ? 'QUOTA_EXHAUSTED' : 'RATE_LIMITED',
      model,
      sanitizedProviderMessage: details.message,
      failureCategory: isDailyQuota ? 'quota_exhausted' : 'rate_limited',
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
      failureCategory: 'bad_request',
    });
  }

  if (
    details.httpStatus === 504 ||
    details.providerCode === 'DEADLINE_EXCEEDED' ||
    lower.includes('deadline_exceeded') ||
    lower.includes('etimedout') ||
    lower.includes('timed out') ||
    lower.includes('timeouterror') ||
    lower.includes('aborterror') ||
    lower.includes('operation was aborted')
  ) {
    return new AiServiceError({
      statusCode: 504,
      userMessage: 'Gemini timed out before completing the response. Please try again in a moment.',
      source: 'gemini',
      providerCode: details.providerCode ?? 'DEADLINE_EXCEEDED',
      model,
      sanitizedProviderMessage: details.message,
      failureCategory: 'timeout',
    });
  }

  if (
    details.httpStatus === 500 ||
    details.httpStatus === 502 ||
    details.httpStatus === 503 ||
    details.httpStatus === 529 ||
    lower.includes('fetch failed') ||
    lower.includes('enotfound') ||
    lower.includes('econnreset') ||
    lower.includes('econnrefused') ||
    lower.includes('socket') ||
    lower.includes('und_err') ||
    lower.includes('overloaded') ||
    lower.includes('unavailable') ||
    lower.includes('network')
  ) {
    return new AiServiceError({
      statusCode: 503,
      userMessage: 'Gemini is temporarily unavailable due to a transient service or network issue.',
      source: 'gemini',
      providerCode: details.providerCode ?? 'UNAVAILABLE',
      model,
      sanitizedProviderMessage: details.message,
      failureCategory: 'outage',
    });
  }

  return new AiServiceError({
    statusCode: details.httpStatus && details.httpStatus >= 400 ? details.httpStatus : 503,
    userMessage: 'Gemini could not complete that request right now.',
    source: 'gemini',
    providerCode: details.providerCode ?? 'INTERNAL_ERROR',
    model,
    sanitizedProviderMessage: details.message,
    failureCategory: details.httpStatus && details.httpStatus >= 500 ? 'outage' : 'internal',
  });
}

function createGeminiSdkClient(apiKey: string, apiVersion?: 'v1' | 'v1beta'): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/**
 * `thinkingLevel` is strictly supported on Gemini 3 and Gemini 4 series models.
 * Sending `thinkingLevel` to Gemini 2.5 models causes API rejections/instability.
 */
function modelSupportsThinkingConfig(model: string): boolean {
  const lower = model.toLowerCase();
  return lower.includes('gemini-4') || lower.includes('gemini-3');
}

export class GeminiProviderAdapter implements AiProviderAdapter {
  readonly id: ActiveAiProviderId = 'gemini';

  async generateText(params: {
    apiKey: string;
    model: string;
    request: AiGenerateTextRequest;
  }): Promise<{ text: string; usage: AiUsageMetadata }> {
    const model = params.model || DEFAULT_GEMINI_TEXT_MODEL;
    try {
      return await withTimeout(
        (async () => {
          const ai = createGeminiSdkClient(params.apiKey);
          const response = await ai.models.generateContent({
            model,
            contents: params.request.contents,
            config: {
              systemInstruction: params.request.systemInstruction,
              ...(modelSupportsThinkingConfig(model)
                ? {
                    thinkingConfig: params.request.thinkingLevel
                      ? { thinkingLevel: params.request.thinkingLevel }
                      : { thinkingLevel: ThinkingLevel.LOW },
                  }
                : {}),
              ...(params.request.jsonMode || params.request.responseSchema
                ? {
                    responseMimeType: 'application/json',
                    ...(params.request.responseSchema
                      ? { responseSchema: params.request.responseSchema }
                      : {}),
                  }
                : {}),
            },
          });

          const meta = response.usageMetadata;
          const inputTokens =
            typeof meta?.promptTokenCount === 'number' ? meta.promptTokenCount : null;
          const outputTokens =
            typeof meta?.candidatesTokenCount === 'number' ? meta.candidatesTokenCount : null;
          const totalTokens =
            typeof meta?.totalTokenCount === 'number'
              ? meta.totalTokenCount
              : inputTokens !== null && outputTokens !== null
                ? inputTokens + outputTokens
                : null;

          return {
            text: (response.text ?? '').trim(),
            usage: { inputTokens, outputTokens, totalTokens },
          };
        })(),
        PROVIDER_TIMEOUT_MS,
        'gemini',
        model,
      );
    } catch (err) {
      throw classifyGeminiError(err, model);
    }
  }

  async transcribeAudio(params: {
    apiKey: string;
    model: string;
    request: AiTranscribeAudioRequest;
  }): Promise<{ text: string; usage: AiUsageMetadata }> {
    const model = params.model || DEFAULT_GEMINI_TRANSCRIBE_MODEL;
    try {
      return await withTimeout(
        (async () => {
          const apiVersion = model === 'gemini-3.5-transcribe' ? 'v1beta' : undefined;
          const ai = createGeminiSdkClient(params.apiKey, apiVersion);
          const cleanMime = params.request.mimeType.split(';')[0].trim() || 'audio/webm';
          const response = await ai.models.generateContent({
            model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: params.request.base64Audio,
                  },
                },
                { text: params.request.prompt },
              ],
            },
          });
          const meta = response.usageMetadata;
          const inputTokens =
            typeof meta?.promptTokenCount === 'number' ? meta.promptTokenCount : null;
          const outputTokens =
            typeof meta?.candidatesTokenCount === 'number' ? meta.candidatesTokenCount : null;
          return {
            text: (response.text ?? '').trim(),
            usage: {
              inputTokens,
              outputTokens,
              totalTokens:
                typeof meta?.totalTokenCount === 'number' ? meta.totalTokenCount : null,
            },
          };
        })(),
        PROVIDER_TIMEOUT_MS,
        'gemini',
        model,
      );
    } catch (err) {
      throw classifyGeminiError(err, model);
    }
  }

  async listModels(apiKey: string): Promise<AiModelInfo[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), KEY_TEST_TIMEOUT_MS);
    try {
      const response = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
        {
          method: 'GET',
          headers: {
            'x-goog-api-key': apiKey,
          },
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw { status: response.status, message: errBody || `HTTP ${response.status}` };
      }

      const data = (await response.json()) as {
        models?: Array<{
          name?: string;
          displayName?: string;
          supportedGenerationMethods?: string[];
        }>;
      };

      const byId = new Map<string, AiModelInfo>();
      for (const m of data.models || []) {
        const methods = m.supportedGenerationMethods || [];
        if (!methods.includes('generateContent')) continue;
        const info = inferModelInfo('gemini', m.name || '', m.displayName);
        if (info) byId.set(info.id, info);
      }

      // Include maintained defaults if absent from v1beta list (e.g. gemini-4-hydrogen)
      for (const fallback of getCatalogModels('gemini')) {
        if (!byId.has(fallback.id)) {
          byId.set(fallback.id, fallback);
        }
      }

      return Array.from(byId.values());
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AiServiceError({
          statusCode: 504,
          userMessage: 'Timed out while validating your Gemini API key.',
          source: 'gemini',
          providerCode: 'DEADLINE_EXCEEDED',
          failureCategory: 'timeout',
        });
      }
      throw classifyGeminiError(err, DEFAULT_GEMINI_TEXT_MODEL);
    } finally {
      clearTimeout(timer);
    }
  }

  async testKey(apiKey: string): Promise<AiProviderTestOutput> {
    const testedAt = new Date().toISOString();
    try {
      const models = await this.listModels(apiKey);
      const verifiedCount = models.filter((m) => m.availability === 'verified').length;
      return {
        valid: true,
        provider: 'gemini',
        status: 'connected',
        message:
          verifiedCount > 0
            ? `Key authenticated with Google Gemini (${verifiedCount} models accessible). Connection tests verify key validity only - runtime quotas and uptime still apply.`
            : 'Key authenticated with Google Gemini. Connection tests verify key validity only.',
        testedAt,
        checksBillingQuota: false,
        availableModels: models,
      };
    } catch (err) {
      const classified = classifyGeminiError(err, DEFAULT_GEMINI_TEXT_MODEL);
      return {
        valid: false,
        provider: 'gemini',
        status: classified.keyStatusImpact ?? 'temporarily_unavailable',
        message: classified.userMessage,
        testedAt,
        checksBillingQuota: false,
        availableModels: getCatalogModels('gemini'),
      };
    }
  }
}

// =========================================================================
// OPENAI PROVIDER ADAPTER (Official OpenAI REST API v1)
// =========================================================================

function convertGeminiSchemaToJsonSchema(schema: Schema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const rawType = typeof schema.type === 'string' ? schema.type.toLowerCase() : 'object';
  const typeMap: Record<string, string> = {
    object: 'object',
    array: 'array',
    string: 'string',
    number: 'number',
    integer: 'integer',
    boolean: 'boolean',
  };
  const jsonType = typeMap[rawType] || 'string';
  out.type = schema.nullable ? [jsonType, 'null'] : jsonType;

  if (schema.description) out.description = schema.description;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    out.enum = schema.nullable ? [...schema.enum, null] : schema.enum;
  }
  if (schema.properties && typeof schema.properties === 'object') {
    const props: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(schema.properties)) {
      props[key] = convertGeminiSchemaToJsonSchema(val as Schema);
    }
    out.properties = props;
  }
  if (Array.isArray(schema.required) && schema.required.length > 0) {
    out.required = schema.required;
  }
  if (schema.items) {
    out.items = convertGeminiSchemaToJsonSchema(schema.items as Schema);
  }
  return out;
}

export function classifyOpenAiError(
  status: number,
  bodyText: string,
  model: string,
): AiServiceError {
  let code = 'OPENAI_ERROR';
  let type = '';
  let message = bodyText;

  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: string; type?: string; code?: string };
    };
    if (parsed?.error) {
      if (parsed.error.code) code = String(parsed.error.code);
      if (parsed.error.type) type = String(parsed.error.type);
      if (parsed.error.message) message = parsed.error.message;
    }
  } catch {
    // Use plain text fallback
  }

  const sanitized = sanitizeSecretText(message || `OpenAI HTTP ${status}`);
  const lower = `${code} ${type} ${sanitized}`.toLowerCase();

  if (status === 401 || code === 'invalid_api_key' || lower.includes('incorrect api key')) {
    return new AiServiceError({
      statusCode: 401,
      userMessage: 'OpenAI rejected the API key. Check your key in Settings -> AI Providers.',
      source: 'openai',
      providerCode: 'INVALID_API_KEY',
      model,
      sanitizedProviderMessage: sanitized,
      failureCategory: 'auth_invalid',
    });
  }

  if (status === 403) {
    const isKeyRevoked =
      lower.includes('invalid_api_key') ||
      lower.includes('revoked') ||
      lower.includes('deactivated');
    return new AiServiceError({
      statusCode: 403,
      userMessage: isKeyRevoked
        ? 'OpenAI rejected this API key. Check or rotate your key in Settings -> AI Providers.'
        : `OpenAI API key does not have access to model "${model}" or this project permission.`,
      source: 'openai',
      providerCode: code || 'FORBIDDEN',
      model,
      sanitizedProviderMessage: sanitized,
      failureCategory: isKeyRevoked ? 'auth_invalid' : 'model_access',
    });
  }

  if (status === 404 || code === 'model_not_found' || lower.includes('does not exist')) {
    return new AiServiceError({
      statusCode: 404,
      userMessage: `OpenAI model "${model}" is not available for this API key.`,
      source: 'openai',
      providerCode: 'MODEL_NOT_FOUND',
      model,
      sanitizedProviderMessage: sanitized,
      failureCategory: 'model_not_found',
    });
  }

  if (status === 429) {
    const isQuotaExhausted =
      code === 'insufficient_quota' ||
      type === 'insufficient_quota' ||
      lower.includes('insufficient_quota') ||
      lower.includes('exceeded your current quota') ||
      lower.includes('billing') ||
      lower.includes('hard limit') ||
      lower.includes('check your plan');
    return new AiServiceError({
      statusCode: 429,
      userMessage: isQuotaExhausted
        ? 'OpenAI API billing quota is exhausted for this key. OpenAI API credits are billed separately from ChatGPT subscriptions - add API billing credits in OpenAI Platform or switch to a backup provider.'
        : 'OpenAI temporary rate limit reached. Kova will cool down briefly or switch to a backup provider.',
      source: 'openai',
      providerCode: isQuotaExhausted ? 'QUOTA_EXHAUSTED' : 'RATE_LIMITED',
      model,
      sanitizedProviderMessage: sanitized,
      failureCategory: isQuotaExhausted ? 'quota_exhausted' : 'rate_limited',
    });
  }

  if (status === 400 || status === 422) {
    return new AiServiceError({
      statusCode: 400,
      userMessage: `OpenAI rejected the request (${code}): ${sanitized}`,
      source: 'openai',
      providerCode: code || 'BAD_REQUEST',
      model,
      sanitizedProviderMessage: sanitized,
      failureCategory: 'bad_request',
    });
  }

  if (status >= 500) {
    return new AiServiceError({
      statusCode: status === 504 ? 504 : 503,
      userMessage: 'OpenAI is temporarily experiencing a service outage.',
      source: 'openai',
      providerCode: code || 'SERVICE_UNAVAILABLE',
      model,
      sanitizedProviderMessage: sanitized,
      failureCategory: status === 504 ? 'timeout' : 'outage',
    });
  }

  return new AiServiceError({
    statusCode: status >= 400 ? status : 500,
    userMessage: 'OpenAI could not complete that request right now.',
    source: 'openai',
    providerCode: code || 'OPENAI_ERROR',
    model,
    sanitizedProviderMessage: sanitized,
    failureCategory: 'internal',
  });
}

function extensionForAudioMime(mimeType: string): string {
  const clean = mimeType.split(';')[0].trim().toLowerCase();
  if (clean.includes('mp4') || clean.includes('m4a')) return 'm4a';
  if (clean.includes('mpeg') || clean.includes('mp3')) return 'mp3';
  if (clean.includes('wav')) return 'wav';
  if (clean.includes('ogg')) return 'ogg';
  if (clean.includes('flac')) return 'flac';
  return 'webm';
}

export class OpenAiProviderAdapter implements AiProviderAdapter {
  readonly id: ActiveAiProviderId = 'openai';

  async generateText(params: {
    apiKey: string;
    model: string;
    request: AiGenerateTextRequest;
  }): Promise<{ text: string; usage: AiUsageMetadata }> {
    const model = params.model || DEFAULT_OPENAI_TEXT_MODEL;
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];

    let systemText = params.request.systemInstruction?.trim() || '';
    const wantsJson = Boolean(params.request.jsonMode || params.request.responseSchema);

    if (params.request.responseSchema) {
      const jsonSchema = convertGeminiSchemaToJsonSchema(params.request.responseSchema);
      const schemaDirective = `\n\nRespond ONLY with a valid JSON object strictly matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`;
      systemText = `${systemText}${schemaDirective}`.trim();
    } else if (wantsJson && !systemText.toLowerCase().includes('json')) {
      systemText = `${systemText}\n\nRespond ONLY with valid JSON.`.trim();
    }

    if (systemText) {
      messages.push({ role: 'system', content: systemText });
    }

    if (typeof params.request.contents === 'string') {
      messages.push({ role: 'user', content: params.request.contents });
    } else {
      for (const turn of params.request.contents) {
        const joined = turn.parts.map((p) => p.text).join('\n').trim();
        if (!joined) continue;
        messages.push({
          role: turn.role === 'model' ? 'assistant' : 'user',
          content: joined,
        });
      }
    }

    const body: Record<string, unknown> = {
      model,
      messages,
      ...(wantsJson ? { response_format: { type: 'json_object' } } : {}),
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);

    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const rawText = await response.text();
      if (!response.ok) {
        throw classifyOpenAiError(response.status, rawText, model);
      }

      const data = JSON.parse(rawText) as {
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

      const content = data.choices?.[0]?.message?.content?.trim() || '';
      const inputTokens =
        typeof data.usage?.prompt_tokens === 'number' ? data.usage.prompt_tokens : null;
      const outputTokens =
        typeof data.usage?.completion_tokens === 'number' ? data.usage.completion_tokens : null;
      const totalTokens =
        typeof data.usage?.total_tokens === 'number' ? data.usage.total_tokens : null;

      return {
        text: content,
        usage: { inputTokens, outputTokens, totalTokens },
      };
    } catch (err) {
      if (err instanceof AiServiceError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AiServiceError({
          statusCode: 504,
          userMessage: 'OpenAI took too long to respond. Please try again in a moment.',
          source: 'openai',
          providerCode: 'DEADLINE_EXCEEDED',
          model,
          sanitizedProviderMessage: `OpenAI request timed out after ${PROVIDER_TIMEOUT_MS}ms`,
          failureCategory: 'timeout',
        });
      }
      throw new AiServiceError({
        statusCode: 503,
        userMessage: 'Could not reach OpenAI due to a network issue.',
        source: 'openai',
        providerCode: 'NETWORK_ERROR',
        model,
        sanitizedProviderMessage: sanitizeSecretText(
          err instanceof Error ? err.message : 'OpenAI network failure',
        ),
        failureCategory: 'outage',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async transcribeAudio(params: {
    apiKey: string;
    model: string;
    request: AiTranscribeAudioRequest;
  }): Promise<{ text: string; usage: AiUsageMetadata }> {
    const model = params.model || DEFAULT_OPENAI_TRANSCRIBE_MODEL;
    const cleanMime = params.request.mimeType.split(';')[0].trim() || 'audio/webm';
    const ext = extensionForAudioMime(cleanMime);
    const buffer = Buffer.from(params.request.base64Audio, 'base64');

    const form = new FormData();
    form.append('file', new Blob([buffer], { type: cleanMime }), `voice.${ext}`);
    form.append('model', model);
    if (params.request.prompt) {
      form.append('prompt', params.request.prompt.slice(0, 400));
    }
    if (params.request.languageHint === 'en' || params.request.languageHint === 'hi') {
      form.append('language', params.request.languageHint);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);

    try {
      const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
        },
        body: form,
        signal: controller.signal,
      });

      const rawText = await response.text();
      if (!response.ok) {
        throw classifyOpenAiError(response.status, rawText, model);
      }

      const data = JSON.parse(rawText) as {
        text?: string;
        usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number };
      };

      return {
        text: (data.text || '').trim(),
        usage: {
          inputTokens: typeof data.usage?.input_tokens === 'number' ? data.usage.input_tokens : null,
          outputTokens:
            typeof data.usage?.output_tokens === 'number' ? data.usage.output_tokens : null,
          totalTokens: typeof data.usage?.total_tokens === 'number' ? data.usage.total_tokens : null,
        },
      };
    } catch (err) {
      if (err instanceof AiServiceError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AiServiceError({
          statusCode: 504,
          userMessage: 'OpenAI voice transcription timed out.',
          source: 'openai',
          providerCode: 'DEADLINE_EXCEEDED',
          model,
          sanitizedProviderMessage: 'OpenAI transcription timed out',
          failureCategory: 'timeout',
        });
      }
      throw new AiServiceError({
        statusCode: 503,
        userMessage: 'Could not reach OpenAI for voice transcription.',
        source: 'openai',
        providerCode: 'NETWORK_ERROR',
        model,
        sanitizedProviderMessage: sanitizeSecretText(
          err instanceof Error ? err.message : 'OpenAI transcription network error',
        ),
        failureCategory: 'outage',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async listModels(apiKey: string): Promise<AiModelInfo[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), KEY_TEST_TIMEOUT_MS);
    try {
      const response = await fetch('https://api.openai.com/v1/models', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
      });

      const rawText = await response.text();
      if (!response.ok) {
        throw classifyOpenAiError(response.status, rawText, DEFAULT_OPENAI_TEXT_MODEL);
      }

      const data = JSON.parse(rawText) as { data?: Array<{ id?: string }> };
      const byId = new Map<string, AiModelInfo>();

      // Preserve curated ordering first when verified
      const availableSet = new Set((data.data || []).map((m) => m.id || ''));
      for (const catalog of getCatalogModels('openai')) {
        if (availableSet.has(catalog.id)) {
          byId.set(catalog.id, { ...catalog, availability: 'verified' });
        }
      }
      for (const raw of data.data || []) {
        if (!raw.id || byId.has(raw.id)) continue;
        const inferred = inferModelInfo('openai', raw.id);
        if (inferred) byId.set(inferred.id, inferred);
      }

      // If OpenAI returned a restricted project list, ensure maintained catalog entries remain visible
      if (byId.size === 0) {
        for (const fallback of getCatalogModels('openai')) {
          byId.set(fallback.id, fallback);
        }
      }

      return Array.from(byId.values());
    } catch (err) {
      if (err instanceof AiServiceError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AiServiceError({
          statusCode: 504,
          userMessage: 'Timed out while validating your OpenAI API key.',
          source: 'openai',
          providerCode: 'DEADLINE_EXCEEDED',
          failureCategory: 'timeout',
        });
      }
      throw new AiServiceError({
        statusCode: 503,
        userMessage: 'Could not reach OpenAI to verify this key.',
        source: 'openai',
        providerCode: 'NETWORK_ERROR',
        sanitizedProviderMessage: sanitizeSecretText(
          err instanceof Error ? err.message : 'OpenAI model list error',
        ),
        failureCategory: 'outage',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async testKey(apiKey: string): Promise<AiProviderTestOutput> {
    const testedAt = new Date().toISOString();
    try {
      const models = await this.listModels(apiKey);
      const verifiedCount = models.filter((m) => m.availability === 'verified').length;
      return {
        valid: true,
        provider: 'openai',
        status: 'connected',
        message:
          verifiedCount > 0
            ? `Key authenticated with OpenAI (${verifiedCount} models listed). Note: connection tests verify key validity only - active OpenAI API billing credits are still required for chat requests.`
            : 'Key authenticated with OpenAI. Note: active OpenAI API billing credits are still required for chat requests.',
        testedAt,
        checksBillingQuota: false,
        availableModels: models,
      };
    } catch (err) {
      const classified =
        err instanceof AiServiceError
          ? err
          : classifyOpenAiError(500, String(err || ''), DEFAULT_OPENAI_TEXT_MODEL);
      return {
        valid: false,
        provider: 'openai',
        status: classified.keyStatusImpact ?? 'temporarily_unavailable',
        message: classified.userMessage,
        testedAt,
        checksBillingQuota: false,
        availableModels: getCatalogModels('openai'),
      };
    }
  }
}

// =========================================================================
// PROVIDER REGISTRY & AUTOMATIC FALLBACK ENGINE
// =========================================================================

const adapters: Record<ActiveAiProviderId, AiProviderAdapter> = {
  gemini: new GeminiProviderAdapter(),
  openai: new OpenAiProviderAdapter(),
};

export function getProviderAdapter(provider: ActiveAiProviderId): AiProviderAdapter {
  return adapters[provider];
}

export interface FallbackAttemptOutcome {
  candidate: AiRouteCandidate;
  success: boolean;
  usage?: AiUsageMetadata;
  error?: AiServiceError;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes an AI call across an ordered list of configured provider/model candidates.
 * - Tries candidates sequentially (capped to prevent infinite loops).
 * - Performs at most ONE short jittered retry ONLY for brief transient outages when no
 *   fallback candidate remains (never retries quota exhaustion, auth errors, or bad requests).
 * - Automatically falls back on quota exhaustion, temporary rate limits, timeouts,
 *   service outages, or model availability/access mismatches.
 * - Fails immediately (no retry/fallback) on invalid API keys or malformed requests.
 */
export async function executeWithFallback(params: {
  candidates: AiRouteCandidate[];
  mode: 'text' | 'audio';
  textRequest?: AiGenerateTextRequest;
  audioRequest?: AiTranscribeAudioRequest;
  retryDelayMs?: number;
  onAttemptComplete?: (outcome: FallbackAttemptOutcome) => Promise<void> | void;
}): Promise<AiExecutionResult> {
  const limited = params.candidates.slice(0, MAX_FALLBACK_CANDIDATES);
  if (limited.length === 0) {
    throw new AiServiceError({
      statusCode: 503,
      userMessage:
        'No AI provider key is configured. Add a Gemini or OpenAI API key in Settings -> AI Providers.',
      source: 'server',
      providerCode: 'NO_AI_PROVIDER_CONFIGURED',
      failureCategory: 'not_configured',
    });
  }

  const baseRetryDelayMs = params.retryDelayMs ?? 550;
  let lastError: AiServiceError | null = null;

  for (let i = 0; i < limited.length; i++) {
    const candidate = limited[i];
    const adapter = getProviderAdapter(candidate.provider);
    const hasNext = i < limited.length - 1;
    // Allow 1 bounded transient retry ONLY when no fallback candidate remains so we don't add latency
    // before falling over to a healthy backup, while still recovering from brief single-provider blips.
    const maxAttemptsForCandidate = hasNext ? 1 : 2;

    for (let attempt = 1; attempt <= maxAttemptsForCandidate; attempt++) {
      try {
        const result =
          params.mode === 'audio'
            ? await adapter.transcribeAudio({
                apiKey: candidate.apiKey,
                model: candidate.model,
                request: params.audioRequest!,
              })
            : await adapter.generateText({
                apiKey: candidate.apiKey,
                model: candidate.model,
                request: params.textRequest!,
              });

        if (params.onAttemptComplete) {
          try {
            await params.onAttemptComplete({
              candidate,
              success: true,
              usage: result.usage,
            });
          } catch {
            // Usage tracking must never break a successful user AI response
          }
        }

        return {
          text: result.text,
          provider: candidate.provider,
          model: candidate.model,
          usage: result.usage,
          keyId: candidate.keyId,
          fallbackUsed: i > 0,
        };
      } catch (err) {
        const serviceErr =
          err instanceof AiServiceError
            ? err
            : new AiServiceError({
                statusCode: 503,
                userMessage: 'AI provider temporarily failed to complete the request.',
                source: candidate.provider,
                model: candidate.model,
                sanitizedProviderMessage: sanitizeSecretText(
                  err instanceof Error ? err.message : 'Unknown error',
                ),
                failureCategory: 'outage',
              });

        lastError = serviceErr;

        // Brief single retry on transient outage when this is the last candidate
        if (attempt < maxAttemptsForCandidate && serviceErr.isTransientRetryable) {
          const jitter = Math.floor(Math.random() * Math.max(20, Math.round(baseRetryDelayMs * 0.35)));
          await sleep(baseRetryDelayMs + jitter);
          continue;
        }

        if (params.onAttemptComplete) {
          try {
            await params.onAttemptComplete({
              candidate,
              success: false,
              error: serviceErr,
            });
          } catch {
            // Non-blocking error telemetry
          }
        }

        if (!hasNext || !serviceErr.isFallbackEligible) {
          throw serviceErr;
        }

        console.warn('[Kova AI Fallback]', {
          fromProvider: candidate.provider,
          fromModel: candidate.model,
          reason: serviceErr.failureCategory,
          code: serviceErr.providerCode,
          nextProvider: limited[i + 1].provider,
          nextModel: limited[i + 1].model,
        });
        break;
      }
    }
  }

  throw (
    lastError ??
    new AiServiceError({
      statusCode: 503,
      userMessage: 'All configured AI providers failed.',
      source: 'server',
      providerCode: 'ALL_PROVIDERS_FAILED',
      failureCategory: 'outage',
    })
  );
}

/**
 * Legacy server-env Gemini runner (used during migration when a user has not configured own keys
 * or when unit tests invoke server/ai.ts directly).
 */
export function getLegacyGeminiApiKey(): string | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return apiKey;
}

export function createLegacyGeminiRunner(): AiExecutionRunner {
  return {
    async generateText(request: AiGenerateTextRequest): Promise<AiExecutionResult> {
      const apiKey = getLegacyGeminiApiKey();
      const candidates: AiRouteCandidate[] = apiKey
        ? [
            {
              provider: 'gemini',
              model: DEFAULT_GEMINI_TEXT_MODEL,
              apiKey,
              keyId: null,
              label: 'Server Gemini (Legacy)',
              isLegacyEnv: true,
            },
          ]
        : [];
      return executeWithFallback({ candidates, mode: 'text', textRequest: request });
    },
    async transcribeAudio(request: AiTranscribeAudioRequest): Promise<AiExecutionResult> {
      const apiKey = getLegacyGeminiApiKey();
      const candidates: AiRouteCandidate[] = apiKey
        ? [
            {
              provider: 'gemini',
              model: DEFAULT_GEMINI_TRANSCRIBE_MODEL,
              apiKey,
              keyId: null,
              label: 'Server Gemini Voice (Legacy)',
              isLegacyEnv: true,
            },
          ]
        : [];
      return executeWithFallback({ candidates, mode: 'audio', audioRequest: request });
    },
  };
}
