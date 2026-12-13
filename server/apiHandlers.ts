import { randomUUID } from 'crypto';
import type { IncomingMessage } from 'http';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  chatWithKovaAssistant,
  generateProactiveRecommendations,
  generateWeeklyReview,
  interpretNaturalCommand,
  refineRecommendationWithAi,
  transcribeMultilingualAudio,
  type ChatTurnInput,
  type PromptCategory,
  type PromptEvent,
  type PromptHabit,
  type PromptItem,
  type PromptProductivitySummary,
} from './ai.ts';
import {
  buildValidatedActionProposalBundle,
  executeApprovedActionBundle,
  type WorkspaceCategorySnapshot,
  type WorkspaceEventSnapshot,
  type WorkspaceItemSnapshot,
} from './aiActions.ts';
import {
  AiServiceError,
  GEMINI_TEXT_MODEL,
  GEMINI_TRANSCRIBE_MODEL,
  getProviderAdapter,
  validateAndNormalizeCustomBaseUrl,
  type AiErrorSource,
} from './aiProvider.ts';
import { EncryptionConfigError, sanitizeSecretText } from './crypto.ts';
import {
  createEncryptedKey,
  createUserAiRunner,
  decryptOwnedKeyForServerUse,
  deleteEncryptedKey,
  getManagerState,
  recordManualKeyTestResult,
  saveUserProviderSettings,
  updateEncryptedKey,
} from './keyStore.ts';
import {
  ACTIVE_PROVIDERS,
  VOICE_PROVIDERS,
  getCatalogModels,
  getDefaultAudioModelForProvider,
  getDefaultTextModelForProvider,
  validateModelCapability,
} from './modelCatalog.ts';
import type {
  ActiveAiProviderId,
  AiActionProposalBundle,
  AiFallbackEntry,
  AiKeyStatus,
  AiRecommendation,
  CategoryIconName,
  EventReminderPreset,
  ItemStatus,
  ItemType,
  RecommendationAction,
  RecommendationActionType,
  RecommendationCategory,
  VoiceAiProviderId,
  VoiceLanguage,
} from '../src/shared/types.ts';
import { sanitizeEventLinks } from '../src/shared/urlValidation.ts';

/**
 * Runtime-neutral request/response contracts compatible with both:
 * - Express (local dev / AI Studio preview via server.ts)
 * - Vercel Node.js Serverless Functions (api/*.ts)
 */
export interface ApiRequest extends IncomingMessage {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  ip?: string;
}

export interface ApiResponse {
  statusCode: number;
  setHeader(name: string, value: string | string[]): unknown;
  status?(code: number): ApiResponse;
  json?(body: unknown): unknown;
  end(chunk?: string): unknown;
}

const VALID_VOICE_LANGS = new Set<VoiceLanguage>(['auto', 'en', 'hi', 'hinglish']);
const VALID_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/aac',
  'audio/flac',
]);
const VALID_ITEM_TYPES = new Set<ItemType>(['task', 'idea', 'note', 'reminder']);
const VALID_ITEM_STATUSES = new Set<ItemStatus>(['pending', 'completed']);
const VALID_REC_CATEGORIES = new Set<RecommendationCategory>([
  'category',
  'task',
  'organization',
  'productivity',
  'growth',
]);
const VALID_ACTION_TYPES = new Set<RecommendationActionType>([
  'merge_categories',
  'create_category',
  'rename_category',
  'reassign_items',
  'delete_duplicate_items',
  'prioritize_items',
  'reschedule_items',
  'create_habit',
]);

// Vercel Serverless Function payload ceiling is 4.5 MB.
// Keep base64 audio safely under 3.6 MB (~2.7 MB raw audio, ~2.5-3.5 min of Opus speech).
export const MAX_AUDIO_BASE64_LENGTH = Math.floor(3.6 * 1024 * 1024);
const MAX_AUDIO_BODY_BYTES = Math.floor(4.2 * 1024 * 1024);
const MAX_TEXT_BODY_BYTES = 512 * 1024;
const BASE64_PATTERN = /^[A-Za-z0-9+/=\s]+$/;

// Per-user sliding-window rate limiter (30 requests / 60s per verified user ID)
const AI_RATE_LIMIT_WINDOW_MS = 60_000;
const AI_RATE_LIMIT_MAX = 30;
const aiRateBuckets = new Map<string, number[]>();
const AUTH_TIMEOUT_MS = 8_000;

let cachedServerSupabase: SupabaseClient | null = null;
let cachedSupabaseKeySignature: string | null = null;

function firstNonEmptyEnv(...values: Array<string | undefined>): string {
  for (const value of values) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return '';
}

let cachedSupabaseHost = '';

function getServerSupabaseClient(): { client: SupabaseClient; host: string } {
  // Match the frontend's exact VITE_* precedence first so backend JWT validation
  // always targets the exact same Supabase project as the browser client.
  const url = firstNonEmptyEnv(
    process.env.VITE_SUPABASE_URL,
    process.env.VITE_SUPABASE_PROJECT_URL,
    process.env.SUPABASE_URL,
  );
  const key = firstNonEmptyEnv(
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    process.env.VITE_SUPABASE_ANON_KEY,
    process.env.SUPABASE_PUBLISHABLE_KEY,
    process.env.SUPABASE_ANON_KEY,
  );

  if (!url || !key) {
    throw new Error(
      'Supabase URL or public key (VITE_SUPABASE_PUBLISHABLE_KEY / VITE_SUPABASE_ANON_KEY) is not configured on the server.',
    );
  }

  const sig = `${url}|${key}`;
  if (!cachedServerSupabase || cachedSupabaseKeySignature !== sig) {
    cachedSupabaseKeySignature = sig;
    try {
      cachedSupabaseHost = new URL(url).host;
    } catch {
      cachedSupabaseHost = 'invalid-url';
    }
    cachedServerSupabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return { client: cachedServerSupabase, host: cachedSupabaseHost };
}

/**
 * Creates a per-request Supabase client scoped to the verified user's JWT.
 * PostgreSQL RLS (auth.uid() = user_id) enforces strict per-user isolation on every query
 * without needing or exposing any Supabase service-role key.
 */
function createUserSupabaseClient(accessToken: string): SupabaseClient {
  const url = firstNonEmptyEnv(
    process.env.VITE_SUPABASE_URL,
    process.env.VITE_SUPABASE_PROJECT_URL,
    process.env.SUPABASE_URL,
  );
  const key = firstNonEmptyEnv(
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    process.env.VITE_SUPABASE_ANON_KEY,
    process.env.SUPABASE_PUBLISHABLE_KEY,
    process.env.SUPABASE_ANON_KEY,
  );
  if (!url || !key) {
    throw new Error('Supabase URL or public key is not configured on the server.');
  }
  return createClient(url, key, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function sendJson(res: ApiResponse, statusCode: number, payload: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode);
    res.json(payload);
    return;
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(payload));
}

function applySecurityHeaders(res: ApiResponse, isPrivate: boolean): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (isPrivate) {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Vary', 'Authorization');
  }
}

function getHeaderString(req: ApiRequest, name: string): string | undefined {
  const headers = req.headers as
    | Record<string, string | string[] | undefined>
    | { get?: (key: string) => string | null }
    | undefined;
  if (!headers) return undefined;
  if (typeof headers.get === 'function') {
    return headers.get(name) ?? undefined;
  }
  const target = name.toLowerCase();
  const record = headers as Record<string, string | string[] | undefined>;
  const direct = record[target];
  if (direct !== undefined) {
    return Array.isArray(direct) ? direct[0] : typeof direct === 'string' ? direct : undefined;
  }
  for (const [k, v] of Object.entries(record)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v[0] : typeof v === 'string' ? v : undefined;
    }
  }
  return undefined;
}

function checkAiRateLimit(userId: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (aiRateBuckets.size > 500) {
    for (const [key, timestamps] of aiRateBuckets.entries()) {
      const fresh = timestamps.filter((t) => now - t < AI_RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) aiRateBuckets.delete(key);
      else aiRateBuckets.set(key, fresh);
    }
  }
  const existing = aiRateBuckets.get(userId) ?? [];
  const recent = existing.filter((t) => now - t < AI_RATE_LIMIT_WINDOW_MS);
  if (recent.length >= AI_RATE_LIMIT_MAX) {
    aiRateBuckets.set(userId, recent);
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((AI_RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  aiRateBuckets.set(userId, recent);
  return { allowed: true, retryAfterSec: 0 };
}

class BodyReadError extends Error {
  readonly statusCode: number;
  readonly code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function parseJsonObjectString(raw: string, maxBytes: number): Record<string, unknown> {
  if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
    throw new BodyReadError(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return {};
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BodyReadError(400, 'INVALID_BODY_TYPE', 'Request body must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof BodyReadError) throw err;
    throw new BodyReadError(400, 'INVALID_JSON', 'Invalid JSON request body.');
  }
}

async function readJsonBody(
  req: ApiRequest,
  maxBytes: number,
): Promise<Record<string, unknown>> {
  const contentLengthHeader = getHeaderString(req, 'content-length');
  if (contentLengthHeader) {
    const declaredBytes = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      throw new BodyReadError(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
    }
  }

  // Already parsed or buffered by Express json() or Vercel Node runtime
  if (req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length > maxBytes) {
        throw new BodyReadError(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
      }
      return parseJsonObjectString(req.body.toString('utf8'), maxBytes);
    }
    if (typeof req.body === 'string') {
      return parseJsonObjectString(req.body, maxBytes);
    }
    if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
      const approxBytes = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
      if (approxBytes > maxBytes) {
        throw new BodyReadError(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
      }
      return req.body as Record<string, unknown>;
    }
    throw new BodyReadError(400, 'INVALID_BODY_TYPE', 'Request body must be a JSON object.');
  }

  // Fallback raw stream reader for serverless runtimes without pre-parsed body
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  await new Promise<void>((resolve, reject) => {
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        reject(new BodyReadError(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve());
    req.on('error', () =>
      reject(new BodyReadError(400, 'BODY_READ_FAILED', 'Failed to read request body.')),
    );
  });

  if (chunks.length === 0) {
    return {};
  }

  return parseJsonObjectString(Buffer.concat(chunks).toString('utf8'), maxBytes);
}

const MAX_ACCESS_TOKEN_LENGTH = 32_768;
const JWT_STRUCTURE_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function resolveRequestId(req: ApiRequest): string {
  const incoming =
    getHeaderString(req, 'x-vercel-id') || getHeaderString(req, 'x-request-id') || '';
  const cleaned = incoming.replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 48);
  return cleaned || `req_${randomUUID().slice(0, 12)}`;
}

function sendApiError(
  res: ApiResponse,
  params: {
    requestId: string;
    endpoint: string;
    statusCode: number;
    source: AiErrorSource;
    code: string;
    userMessage: string;
    model?: string | null;
    logMessage?: string;
    extra?: Record<string, string | number | boolean | null>;
  },
): void {
  const diagnostic = {
    requestId: params.requestId,
    endpoint: params.endpoint,
    status: params.statusCode,
    source: params.source,
    model: params.model ?? null,
    code: params.code,
    message: sanitizeSecretText(params.logMessage || params.userMessage),
    ...(params.extra ?? {}),
  };

  if (params.statusCode >= 500) {
    console.error('[Kova AI Error]', diagnostic);
  } else {
    console.warn('[Kova AI Error]', diagnostic);
  }

  sendJson(res, params.statusCode, {
    error: sanitizeSecretText(params.userMessage),
    code: params.code,
    source: params.source,
    requestId: params.requestId,
    ...(params.model ? { model: params.model } : {}),
  });
}

interface GuardedContext {
  userId: string;
  supabase: SupabaseClient;
  method: string;
  body: Record<string, unknown>;
  requestId: string;
  endpoint: string;
  model: string;
}

async function authenticateAndGuard(
  req: ApiRequest,
  res: ApiResponse,
  maxBodyBytes: number,
  endpoint: string,
  model: string,
  allowedMethods: string[] = ['POST'],
): Promise<GuardedContext | null> {
  applySecurityHeaders(res, true);
  const requestId = resolveRequestId(req);
  res.setHeader('X-Request-Id', requestId);

  const method = (req.method || 'GET').toUpperCase();
  if (!allowedMethods.includes(method)) {
    res.setHeader('Allow', allowedMethods.join(', '));
    sendApiError(res, {
      requestId,
      endpoint,
      statusCode: 405,
      source: 'request_validation',
      code: 'METHOD_NOT_ALLOWED',
      userMessage: `Method not allowed. Use ${allowedMethods.join(', ')}.`,
      model,
    });
    return null;
  }

  const contentLengthHeader = getHeaderString(req, 'content-length');
  if (contentLengthHeader) {
    const declaredBytes = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBodyBytes) {
      sendApiError(res, {
        requestId,
        endpoint,
        statusCode: 413,
        source: 'request_validation',
        code: 'PAYLOAD_TOO_LARGE',
        userMessage: 'Request payload is too large.',
        model,
        extra: { declaredBytes, maxBodyBytes },
      });
      return null;
    }
  }

  const authHeader = getHeaderString(req, 'authorization');
  const hasAuthHeader = Boolean(authHeader && authHeader.trim().length > 0);
  const bearerMatch = authHeader?.match(/^Bearer\s+(.+)$/i);

  console.info('[Kova AI Auth] Incoming request', {
    requestId,
    endpoint,
    hasAuthHeader,
    hasBearerPrefix: Boolean(bearerMatch),
  });

  if (!bearerMatch) {
    sendApiError(res, {
      requestId,
      endpoint,
      statusCode: 401,
      source: 'supabase',
      code: 'MISSING_AUTH_HEADER',
      userMessage: 'Authentication required.',
      model,
      extra: { hasAuthHeader },
    });
    return null;
  }

  const token = bearerMatch[1].trim();
  if (!token || token.length > MAX_ACCESS_TOKEN_LENGTH || !JWT_STRUCTURE_PATTERN.test(token)) {
    sendApiError(res, {
      requestId,
      endpoint,
      statusCode: 401,
      source: 'supabase',
      code: 'MALFORMED_ACCESS_TOKEN',
      userMessage: 'Missing or invalid access token.',
      model,
      extra: {
        hasAuthHeader: true,
        tokenLength: token.length,
        jwtSegments: token ? token.split('.').length : 0,
      },
    });
    return null;
  }

  let userId: string;
  try {
    const { client: supabase, host: supabaseHost } = getServerSupabaseClient();
    const authResult = await Promise.race([
      supabase.auth.getUser(token),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Auth verification timeout')), AUTH_TIMEOUT_MS),
      ),
    ]);

    if (authResult.error || !authResult.data?.user?.id) {
      sendApiError(res, {
        requestId,
        endpoint,
        statusCode: 401,
        source: 'supabase',
        code: authResult.error?.code || 'INVALID_SESSION',
        userMessage: 'Invalid or expired Supabase session.',
        model,
        logMessage: authResult.error?.message || 'Supabase getUser rejected access token',
        extra: {
          supabaseHost,
          tokenLength: token.length,
          supabaseStatus: authResult.error?.status ?? null,
        },
      });
      return null;
    }
    userId = authResult.data.user.id;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    if (msg.includes('not configured')) {
      sendApiError(res, {
        requestId,
        endpoint,
        statusCode: 503,
        source: 'server',
        code: 'SUPABASE_NOT_CONFIGURED',
        userMessage: 'Authentication service is not configured on the server.',
        model,
        logMessage: msg,
      });
      return null;
    }
    sendApiError(res, {
      requestId,
      endpoint,
      statusCode: 401,
      source: 'supabase',
      code: 'AUTH_VERIFICATION_FAILED',
      userMessage: 'Authentication verification failed.',
      model,
      logMessage: msg,
    });
    return null;
  }

  const rate = checkAiRateLimit(userId);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    sendApiError(res, {
      requestId,
      endpoint,
      statusCode: 429,
      source: 'request_validation',
      code: 'RATE_LIMIT_EXCEEDED',
      userMessage: 'Too many AI requests. Please wait a moment and try again.',
      model,
      extra: { retryAfterSec: rate.retryAfterSec },
    });
    return null;
  }

  const userSupabase = createUserSupabaseClient(token);

  if (method === 'GET' || method === 'HEAD') {
    return { userId, supabase: userSupabase, method, body: {}, requestId, endpoint, model };
  }

  try {
    const body = await readJsonBody(req, maxBodyBytes);
    return { userId, supabase: userSupabase, method, body, requestId, endpoint, model };
  } catch (err) {
    if (err instanceof BodyReadError) {
      sendApiError(res, {
        requestId,
        endpoint,
        statusCode: err.statusCode,
        source: 'request_validation',
        code: err.code,
        userMessage: err.message,
        model,
      });
      return null;
    }
    sendApiError(res, {
      requestId,
      endpoint,
      statusCode: 400,
      source: 'request_validation',
      code: 'INVALID_BODY',
      userMessage: 'Invalid request body.',
      model,
    });
    return null;
  }
}

function respondAiError(
  res: ApiResponse,
  ctx: Pick<GuardedContext, 'requestId' | 'endpoint' | 'model'>,
  err: unknown,
  fallback: string,
): void {
  if (err instanceof AiServiceError) {
    sendApiError(res, {
      requestId: ctx.requestId,
      endpoint: ctx.endpoint,
      statusCode: err.statusCode,
      source: err.source,
      code: err.providerCode,
      userMessage: err.userMessage,
      model: err.model ?? ctx.model,
      logMessage: err.sanitizedProviderMessage,
    });
    return;
  }
  sendApiError(res, {
    requestId: ctx.requestId,
    endpoint: ctx.endpoint,
    statusCode: 500,
    source: 'server',
    code: 'UNEXPECTED_ERROR',
    userMessage: fallback,
    model: ctx.model,
    logMessage: err instanceof Error ? err.message.slice(0, 200) : 'Unknown error',
  });
}

function sanitizeTimezone(raw: unknown): string {
  return typeof raw === 'string' && /^[A-Za-z0-9_/+.-]{1,64}$/.test(raw.trim())
    ? raw.trim()
    : 'Asia/Kolkata';
}

function sanitizeIso(raw: unknown): string | undefined {
  return typeof raw === 'string' && !Number.isNaN(Date.parse(raw))
    ? new Date(raw).toISOString()
    : undefined;
}

function sanitizeVoiceLanguage(raw: unknown): VoiceLanguage {
  return typeof raw === 'string' && VALID_VOICE_LANGS.has(raw as VoiceLanguage)
    ? (raw as VoiceLanguage)
    : 'auto';
}

function sanitizeCategories(raw: unknown): PromptCategory[] {
  if (!Array.isArray(raw)) return [];
  const out: PromptCategory[] = [];
  for (const entry of raw.slice(0, 50)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.id !== 'string' || typeof obj.name !== 'string') continue;
    const id = obj.id.trim().slice(0, 80);
    const name = obj.name.trim().slice(0, 80);
    if (id && name) {
      out.push({ id, name, isSystemInbox: Boolean(obj.isSystemInbox) });
    }
  }
  return out;
}

function sanitizeItems(raw: unknown, limit = 120): PromptItem[] {
  if (!Array.isArray(raw)) return [];
  const out: PromptItem[] = [];
  for (const entry of raw.slice(0, limit)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.id !== 'string' || typeof obj.title !== 'string') continue;
    const id = obj.id.trim().slice(0, 80);
    const title = obj.title.replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    if (!id || !title) continue;
    const itemType: ItemType =
      typeof obj.itemType === 'string' && VALID_ITEM_TYPES.has(obj.itemType as ItemType)
        ? (obj.itemType as ItemType)
        : 'task';
    const status: ItemStatus =
      typeof obj.status === 'string' && VALID_ITEM_STATUSES.has(obj.status as ItemStatus)
        ? (obj.status as ItemStatus)
        : 'pending';
    const categoryId = typeof obj.categoryId === 'string' ? obj.categoryId.trim().slice(0, 80) : '';
    const dueAt =
      typeof obj.dueAt === 'string' && !Number.isNaN(Date.parse(obj.dueAt))
        ? obj.dueAt.slice(0, 64)
        : null;
    const completedAt =
      typeof obj.completedAt === 'string' && !Number.isNaN(Date.parse(obj.completedAt))
        ? obj.completedAt.slice(0, 64)
        : null;
    const description =
      typeof obj.description === 'string'
        ? obj.description.replace(/[\r\n]+/g, ' ').trim().slice(0, 140)
        : undefined;
    out.push({
      id,
      title,
      description,
      itemType,
      status,
      categoryId,
      isFavourite: Boolean(obj.isFavourite),
      dueAt,
      completedAt,
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt.slice(0, 64) : undefined,
    });
  }
  return out;
}

function sanitizeEvents(raw: unknown, limit = 80): PromptEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: PromptEvent[] = [];
  for (const entry of raw.slice(0, limit)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.id !== 'string' || typeof obj.title !== 'string' || typeof obj.eventDate !== 'string') {
      continue;
    }
    const id = obj.id.trim().slice(0, 80);
    const title = obj.title.replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    const eventDate = obj.eventDate.trim().slice(0, 10);
    if (!id || !title || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) continue;
    out.push({
      id,
      title,
      location: typeof obj.location === 'string' ? obj.location.trim().slice(0, 240) : '',
      eventDate,
      eventTime:
        typeof obj.eventTime === 'string' && /^\d{1,2}:\d{2}/.test(obj.eventTime.trim())
          ? obj.eventTime.trim().slice(0, 5)
          : null,
      reminderEnabled: Boolean(obj.reminderEnabled),
      reminderPreset: typeof obj.reminderPreset === 'string' ? obj.reminderPreset.slice(0, 20) : 'none',
      reminderAt:
        typeof obj.reminderAt === 'string' && !Number.isNaN(Date.parse(obj.reminderAt))
          ? obj.reminderAt.slice(0, 64)
          : null,
      description:
        typeof obj.description === 'string'
          ? obj.description.replace(/[\r\n]+/g, ' ').trim().slice(0, 240)
          : '',
      links: sanitizeEventLinks(obj.links),
    });
  }
  return out;
}

function sanitizeHabits(raw: unknown): PromptHabit[] {
  if (!Array.isArray(raw)) return [];
  const out: PromptHabit[] = [];
  for (const entry of raw.slice(0, 25)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.id !== 'string' || typeof obj.name !== 'string') continue;
    const name = obj.name.trim().slice(0, 80);
    if (!name) continue;
    out.push({
      id: obj.id.trim().slice(0, 80),
      name,
      targetDaysPerWeek:
        typeof obj.targetDaysPerWeek === 'number'
          ? Math.max(1, Math.min(7, Math.round(obj.targetDaysPerWeek)))
          : 5,
      active: obj.active !== false,
      currentStreak:
        typeof obj.currentStreak === 'number' ? Math.max(0, Math.round(obj.currentStreak)) : 0,
      weeklyCompleted:
        typeof obj.weeklyCompleted === 'number'
          ? Math.max(0, Math.min(7, Math.round(obj.weeklyCompleted)))
          : 0,
    });
  }
  return out;
}

function sanitizeProductivity(raw: unknown): PromptProductivitySummary | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const numOrNull = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : null;
  const nonNeg = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
  return {
    hasEnoughData: Boolean(obj.hasEnoughData),
    overallScore: numOrNull(obj.overallScore),
    todayScore: numOrNull(obj.todayScore),
    weeklyScore: numOrNull(obj.weeklyScore),
    monthlyScore: numOrNull(obj.monthlyScore),
    completedThisWeek: nonNeg(obj.completedThisWeek),
    completedThisMonth: nonNeg(obj.completedThisMonth),
    pendingTasks: nonNeg(obj.pendingTasks),
    overdueTasks: nonNeg(obj.overdueTasks),
    activeDaysLast7: Math.min(7, nonNeg(obj.activeDaysLast7)),
    habitConsistencyPercent: numOrNull(obj.habitConsistencyPercent),
  };
}

function sanitizeChatHistory(raw: unknown, limit = 15): ChatTurnInput[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatTurnInput[] = [];
  for (const entry of raw.slice(-limit)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if ((obj.role !== 'user' && obj.role !== 'assistant') || typeof obj.content !== 'string') {
      continue;
    }
    const content = obj.content.trim().slice(0, 1500);
    if (content) out.push({ role: obj.role, content });
  }
  return out;
}

function sanitizeOlderMessages(raw: unknown): ChatTurnInput[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatTurnInput[] = [];
  for (const entry of raw.slice(0, 12)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if ((obj.role !== 'user' && obj.role !== 'assistant') || typeof obj.content !== 'string') {
      continue;
    }
    const content = obj.content.trim().slice(0, 1000);
    if (content) out.push({ role: obj.role, content });
  }
  return out;
}

function sanitizeRecommendationAction(raw: unknown): RecommendationAction | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.type !== 'string' || !VALID_ACTION_TYPES.has(obj.type as RecommendationActionType)) {
    return null;
  }
  const type = obj.type as RecommendationActionType;
  const description =
    typeof obj.description === 'string' && obj.description.trim()
      ? obj.description.trim().slice(0, 220)
      : type.replace(/_/g, ' ');

  return {
    type,
    description,
    sourceCategoryNames: Array.isArray(obj.sourceCategoryNames)
      ? obj.sourceCategoryNames
          .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
          .map((n) => n.trim().slice(0, 80))
          .slice(0, 10)
      : undefined,
    targetCategoryName:
      typeof obj.targetCategoryName === 'string' && obj.targetCategoryName.trim()
        ? obj.targetCategoryName.trim().slice(0, 80)
        : undefined,
    newCategoryColor:
      typeof obj.newCategoryColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(obj.newCategoryColor)
        ? obj.newCategoryColor
        : undefined,
    itemIds: Array.isArray(obj.itemIds)
      ? obj.itemIds
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim().slice(0, 80))
          .slice(0, 30)
      : undefined,
    itemTitles: Array.isArray(obj.itemTitles)
      ? obj.itemTitles
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim().slice(0, 160))
          .slice(0, 30)
      : undefined,
    dueAt: sanitizeIso(obj.dueAt),
    markFavourite: typeof obj.markFavourite === 'boolean' ? obj.markFavourite : undefined,
    habitName:
      typeof obj.habitName === 'string' && obj.habitName.trim()
        ? obj.habitName.trim().slice(0, 80)
        : undefined,
    targetDaysPerWeek:
      typeof obj.targetDaysPerWeek === 'number'
        ? Math.max(1, Math.min(7, Math.round(obj.targetDaysPerWeek)))
        : undefined,
  };
}

// =========================================================================
// SHARED ROUTE HANDLERS (Express + Vercel Serverless Functions)
// =========================================================================

export async function handleHealth(req: ApiRequest, res: ApiResponse): Promise<void> {
  applySecurityHeaders(res, false);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }
  sendJson(res, 200, { ok: true });
}

export async function handleAiTranscribe(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(
    req,
    res,
    MAX_AUDIO_BODY_BYTES,
    '/api/ai/transcribe',
    GEMINI_TRANSCRIBE_MODEL,
  );
  if (!ctx) return;

  try {
    const { audioBase64, mimeType, voiceLanguage } = ctx.body;
    if (
      typeof audioBase64 !== 'string' ||
      audioBase64.length < 32 ||
      audioBase64.length > MAX_AUDIO_BASE64_LENGTH ||
      !BASE64_PATTERN.test(audioBase64)
    ) {
      sendApiError(res, {
        requestId: ctx.requestId,
        endpoint: ctx.endpoint,
        statusCode: 400,
        source: 'request_validation',
        code: 'INVALID_AUDIO_PAYLOAD',
        userMessage:
          'Audio recording is invalid, empty, or exceeds the 3.6 MB limit. Please record a shorter clip and try again.',
        model: ctx.model,
        extra: {
          hasAudioBase64: typeof audioBase64 === 'string',
          audioLength: typeof audioBase64 === 'string' ? audioBase64.length : 0,
        },
      });
      return;
    }

    const rawMime =
      typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : 'audio/webm';
    const safeMime = VALID_AUDIO_MIMES.has(rawMime) ? rawMime : 'audio/webm';
    const lang = sanitizeVoiceLanguage(voiceLanguage);

    const runner = createUserAiRunner(ctx.supabase, ctx.userId);
    const transcript = await transcribeMultilingualAudio(audioBase64, safeMime, lang, runner);
    const meta = runner.getLastExecution?.();
    sendJson(res, 200, { transcript, ...(meta ? meta : {}) });
  } catch (err: unknown) {
    respondAiError(res, ctx, err, 'Unable to transcribe audio right now. Please try again.');
  }
}

export async function handleAiInterpret(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(
    req,
    res,
    MAX_TEXT_BODY_BYTES,
    '/api/ai/interpret',
    GEMINI_TEXT_MODEL,
  );
  if (!ctx) return;

  try {
    const { transcript, clientNowIso, timezone, voiceLanguage, categories, recentItems } = ctx.body;
    if (typeof transcript !== 'string' || !transcript.trim()) {
      sendApiError(res, {
        requestId: ctx.requestId,
        endpoint: ctx.endpoint,
        statusCode: 400,
        source: 'request_validation',
        code: 'MISSING_TRANSCRIPT',
        userMessage: 'No command text provided.',
        model: ctx.model,
      });
      return;
    }

    const runner = createUserAiRunner(ctx.supabase, ctx.userId);
    const interpretation = await interpretNaturalCommand(
      {
        transcript: transcript.trim().slice(0, 1000),
        categories: sanitizeCategories(categories),
        recentItems: sanitizeItems(recentItems, 35),
        timezone: sanitizeTimezone(timezone),
        voiceLanguage: sanitizeVoiceLanguage(voiceLanguage),
        clientNowIso: sanitizeIso(clientNowIso),
      },
      runner,
    );

    const meta = runner.getLastExecution?.();
    sendJson(res, 200, { interpretation, ...(meta ? meta : {}) });
  } catch (err: unknown) {
    respondAiError(
      res,
      ctx,
      err,
      'Could not interpret your command right now. Please try again or save manually.',
    );
  }
}

export async function handleAiChat(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(
    req,
    res,
    MAX_TEXT_BODY_BYTES,
    '/api/ai/chat',
    GEMINI_TEXT_MODEL,
  );
  if (!ctx) return;

  try {
    const body = ctx.body;
    if (typeof body.message !== 'string' || !body.message.trim()) {
      sendApiError(res, {
        requestId: ctx.requestId,
        endpoint: ctx.endpoint,
        statusCode: 400,
        source: 'request_validation',
        code: 'MISSING_MESSAGE',
        userMessage: 'Please enter a message for Kova.',
        model: ctx.model,
      });
      return;
    }

    const tz = sanitizeTimezone(body.timezone);
    const reqCategories = sanitizeCategories(body.categories);
    const reqItems = sanitizeItems(body.items, 120);
    const reqEvents = sanitizeEvents(body.events, 80);

    const runner = createUserAiRunner(ctx.supabase, ctx.userId);
    const result = await chatWithKovaAssistant(
      {
        message: body.message.trim().slice(0, 1500),
        history: sanitizeChatHistory(body.history, 15),
        conversationSummary:
          typeof body.conversationSummary === 'string'
            ? body.conversationSummary.trim().slice(0, 1200)
            : undefined,
        olderMessagesToSummarize: sanitizeOlderMessages(body.olderMessagesToSummarize),
        displayName:
          typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : undefined,
        timezone: tz,
        voiceLanguage: sanitizeVoiceLanguage(body.voiceLanguage),
        categories: reqCategories,
        items: reqItems,
        events: reqEvents,
        habits: sanitizeHabits(body.habits),
        productivity: sanitizeProductivity(body.productivity),
        weeklyReviewContext:
          typeof body.weeklyReviewContext === 'string'
            ? body.weeklyReviewContext.trim().slice(0, 1500)
            : undefined,
        clientNowIso: sanitizeIso(body.clientNowIso),
      },
      runner,
    );

    let actionProposal: AiActionProposalBundle | null = null;
    if (result.rawProposedActions.length > 0) {
      // Load authoritative owned records from Supabase (RLS-enforced) so diffs and targets
      // are always grounded in verified database truth before signing the approval bundle.
      const [catRes, itemRes, evRes] = await Promise.all([
        ctx.supabase
          .from('categories')
          .select('id, name, icon, color, is_system_inbox')
          .eq('user_id', ctx.userId),
        ctx.supabase
          .from('items')
          .select('id, title, description, item_type, status, category_id, is_favourite, due_at, has_explicit_time')
          .eq('user_id', ctx.userId)
          .limit(300),
        ctx.supabase
          .from('events')
          .select(
            'id, title, location, event_date, event_time, reminder_enabled, reminder_preset, reminder_at, description, links',
          )
          .eq('user_id', ctx.userId)
          .limit(200),
      ]);

      const authoritativeCategories: WorkspaceCategorySnapshot[] =
        !catRes.error && Array.isArray(catRes.data)
          ? (catRes.data as Array<Record<string, unknown>>).map((c) => ({
              id: String(c.id),
              name: String(c.name),
              icon: c.icon as CategoryIconName | undefined,
              color: typeof c.color === 'string' ? c.color : undefined,
              isSystemInbox: Boolean(c.is_system_inbox),
            }))
          : reqCategories.map((c) => ({
              id: c.id,
              name: c.name,
              icon: c.icon as CategoryIconName | undefined,
              color: c.color,
              isSystemInbox: c.isSystemInbox,
            }));

      const authoritativeItems: WorkspaceItemSnapshot[] =
        !itemRes.error && Array.isArray(itemRes.data)
          ? (itemRes.data as Array<Record<string, unknown>>).map((i) => ({
              id: String(i.id),
              title: String(i.title),
              description: typeof i.description === 'string' ? i.description : '',
              itemType: (i.item_type as ItemType) || 'task',
              status: (i.status as ItemStatus) || 'pending',
              categoryId: String(i.category_id || ''),
              isFavourite: Boolean(i.is_favourite),
              dueAt: typeof i.due_at === 'string' ? i.due_at : null,
              hasExplicitTime: Boolean(i.has_explicit_time),
            }))
          : reqItems;

      const authoritativeEvents: WorkspaceEventSnapshot[] =
        !evRes.error && Array.isArray(evRes.data)
          ? (evRes.data as Array<Record<string, unknown>>).map((e) => ({
              id: String(e.id),
              title: String(e.title),
              location: typeof e.location === 'string' ? e.location : '',
              eventDate: String(e.event_date),
              eventTime: typeof e.event_time === 'string' ? e.event_time.slice(0, 5) : null,
              reminderEnabled: Boolean(e.reminder_enabled),
              reminderPreset: (e.reminder_preset as EventReminderPreset) || 'none',
              reminderAt: typeof e.reminder_at === 'string' ? e.reminder_at : null,
              description: typeof e.description === 'string' ? e.description : '',
              links: sanitizeEventLinks(e.links),
            }))
          : reqEvents.map((e) => ({
              ...e,
              reminderPreset: (e.reminderPreset as EventReminderPreset) || 'none',
            }));

      actionProposal = buildValidatedActionProposalBundle({
        userId: ctx.userId,
        rawActions: result.rawProposedActions,
        categories: authoritativeCategories,
        items: authoritativeItems,
        events: authoritativeEvents,
        timezone: tz,
      });
    }

    const meta = runner.getLastExecution?.();
    sendJson(res, 200, {
      reply: result.reply,
      ...(result.updatedSummary ? { updatedSummary: result.updatedSummary } : {}),
      actionProposal,
      ...(meta ? meta : {}),
    });
  } catch (err: unknown) {
    respondAiError(res, ctx, err, 'Kova AI could not reply right now. Please try again.');
  }
}

export async function handleAiActionsExecute(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(
    req,
    res,
    MAX_TEXT_BODY_BYTES,
    '/api/ai/actions/execute',
    'action-executor',
    ['POST'],
  );
  if (!ctx) return;

  try {
    const body = ctx.body;
    // The client sends { proposal, approvedActionIds }. Also accept the legacy
    // flattened shape so older clients remain compatible during deployment.
    const proposalPayload =
      body.proposal && typeof body.proposal === 'object' && !Array.isArray(body.proposal)
        ? (body.proposal as Record<string, unknown>)
        : body;
    const proposalId =
      typeof proposalPayload.proposalId === 'string' ? proposalPayload.proposalId.trim() : '';
    const expiresAt =
      typeof proposalPayload.expiresAt === 'string' ? proposalPayload.expiresAt.trim() : '';
    const approvalToken =
      typeof proposalPayload.approvalToken === 'string'
        ? proposalPayload.approvalToken.trim()
        : '';
    const actions = Array.isArray(proposalPayload.actions)
      ? (proposalPayload.actions as AiActionProposalBundle['actions'])
      : [];
    const approvedActionIds = Array.isArray(body.approvedActionIds)
      ? body.approvedActionIds.filter((id): id is string => typeof id === 'string')
      : [];

    const outcome = await executeApprovedActionBundle({
      supabase: ctx.supabase,
      userId: ctx.userId,
      proposalId,
      expiresAt,
      approvalToken,
      actions,
      approvedActionIds,
    });

    if (outcome.error || !outcome.response) {
      sendApiError(res, {
        requestId: ctx.requestId,
        endpoint: ctx.endpoint,
        statusCode: outcome.statusCode,
        source: 'request_validation',
        code: outcome.code || 'ACTION_EXECUTION_REJECTED',
        userMessage: outcome.error || 'Could not verify approved action.',
      });
      return;
    }

    sendJson(res, 200, outcome.response);
  } catch (err: unknown) {
    respondAiError(
      res,
      ctx,
      err,
      'Could not apply the approved actions right now. Please try again.',
    );
  }
}

export async function handleAiRecommendations(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(
    req,
    res,
    MAX_TEXT_BODY_BYTES,
    '/api/ai/recommendations',
    GEMINI_TEXT_MODEL,
  );
  if (!ctx) return;

  try {
    const body = ctx.body;
    const dismissedTitles = Array.isArray(body.dismissedTitles)
      ? body.dismissedTitles
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim().slice(0, 140))
          .slice(0, 25)
      : [];

    const runner = createUserAiRunner(ctx.supabase, ctx.userId);
    const result = await generateProactiveRecommendations(
      {
        displayName:
          typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : undefined,
        timezone: sanitizeTimezone(body.timezone),
        categories: sanitizeCategories(body.categories),
        items: sanitizeItems(body.items, 120),
        habits: sanitizeHabits(body.habits),
        productivity: sanitizeProductivity(body.productivity),
        dismissedTitles,
        clientNowIso: sanitizeIso(body.clientNowIso),
      },
      runner,
    );

    const meta = runner.getLastExecution?.();
    sendJson(res, 200, { ...result, ...(meta ? meta : {}) });
  } catch (err: unknown) {
    respondAiError(res, ctx, err, 'Could not analyze recommendations right now. Please try again.');
  }
}

export async function handleAiRecommendationsRefine(
  req: ApiRequest,
  res: ApiResponse,
): Promise<void> {
  const ctx = await authenticateAndGuard(
    req,
    res,
    MAX_TEXT_BODY_BYTES,
    '/api/ai/recommendations/refine',
    GEMINI_TEXT_MODEL,
  );
  if (!ctx) return;

  try {
    const body = ctx.body;
    if (typeof body.instruction !== 'string' || !body.instruction.trim()) {
      sendApiError(res, {
        requestId: ctx.requestId,
        endpoint: ctx.endpoint,
        statusCode: 400,
        source: 'request_validation',
        code: 'MISSING_INSTRUCTION',
        userMessage: 'Please tell Kova what you would like to change.',
        model: ctx.model,
      });
      return;
    }
    if (!body.recommendation || typeof body.recommendation !== 'object') {
      sendApiError(res, {
        requestId: ctx.requestId,
        endpoint: ctx.endpoint,
        statusCode: 400,
        source: 'request_validation',
        code: 'MISSING_RECOMMENDATION',
        userMessage: 'Missing recommendation to refine.',
        model: ctx.model,
      });
      return;
    }

    const rawRec = body.recommendation as Record<string, unknown>;
    const sanitizedActions: RecommendationAction[] = Array.isArray(rawRec.proposedChanges)
      ? rawRec.proposedChanges
          .slice(0, 5)
          .map(sanitizeRecommendationAction)
          .filter((a): a is RecommendationAction => a !== null)
      : [];

    const safeRec: AiRecommendation = {
      id: typeof rawRec.id === 'string' ? rawRec.id.trim().slice(0, 80) : 'draft',
      category:
        typeof rawRec.category === 'string' &&
        VALID_REC_CATEGORIES.has(rawRec.category as RecommendationCategory)
          ? (rawRec.category as RecommendationCategory)
          : 'organization',
      title: typeof rawRec.title === 'string' ? rawRec.title.trim().slice(0, 140) : '',
      summary: typeof rawRec.summary === 'string' ? rawRec.summary.trim().slice(0, 320) : '',
      reason: typeof rawRec.reason === 'string' ? rawRec.reason.trim().slice(0, 320) : '',
      expectedBenefit:
        typeof rawRec.expectedBenefit === 'string'
          ? rawRec.expectedBenefit.trim().slice(0, 260)
          : '',
      proposedChanges: sanitizedActions,
      isDestructive: Boolean(rawRec.isDestructive),
      status: 'pending',
      createdAt:
        typeof rawRec.createdAt === 'string'
          ? rawRec.createdAt.slice(0, 64)
          : new Date().toISOString(),
    };

    if (!safeRec.title) {
      sendApiError(res, {
        requestId: ctx.requestId,
        endpoint: ctx.endpoint,
        statusCode: 400,
        source: 'request_validation',
        code: 'MISSING_RECOMMENDATION_TITLE',
        userMessage: 'Recommendation title is required.',
        model: ctx.model,
      });
      return;
    }

    const runner = createUserAiRunner(ctx.supabase, ctx.userId);
    const result = await refineRecommendationWithAi(
      {
        recommendation: safeRec,
        instruction: body.instruction.trim().slice(0, 600),
        timezone: sanitizeTimezone(body.timezone),
        categories: sanitizeCategories(body.categories),
        items: sanitizeItems(body.items, 120),
        clientNowIso: sanitizeIso(body.clientNowIso),
      },
      runner,
    );

    const meta = runner.getLastExecution?.();
    sendJson(res, 200, { ...result, ...(meta ? meta : {}) });
  } catch (err: unknown) {
    respondAiError(res, ctx, err, 'Could not refine this recommendation right now.');
  }
}

export async function handleAiWeeklyReview(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(
    req,
    res,
    MAX_TEXT_BODY_BYTES,
    '/api/ai/weekly-review',
    GEMINI_TEXT_MODEL,
  );
  if (!ctx) return;

  try {
    const body = ctx.body;
    const runner = createUserAiRunner(ctx.supabase, ctx.userId);
    const result = await generateWeeklyReview(
      {
        displayName:
          typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : undefined,
        timezone: sanitizeTimezone(body.timezone),
        categories: sanitizeCategories(body.categories),
        items: sanitizeItems(body.items, 120),
        habits: sanitizeHabits(body.habits),
        productivity: sanitizeProductivity(body.productivity),
        clientNowIso: sanitizeIso(body.clientNowIso),
      },
      runner,
    );

    const meta = runner.getLastExecution?.();
    sendJson(res, 200, { ...result, ...(meta ? meta : {}) });
  } catch (err: unknown) {
    respondAiError(res, ctx, err, 'Could not generate your weekly review right now.');
  }
}

// =========================================================================
// SECURE API KEY MANAGER, PROVIDER CONFIG & MODEL DISCOVERY ENDPOINTS
// =========================================================================

const MAX_KEY_BODY_BYTES = 32 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseActiveProvider(raw: unknown): ActiveAiProviderId | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase();
  return ACTIVE_PROVIDERS.has(clean as ActiveAiProviderId) ? (clean as ActiveAiProviderId) : null;
}

function parseVoiceProvider(raw: unknown): VoiceAiProviderId | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase();
  return VOICE_PROVIDERS.has(clean as VoiceAiProviderId) ? (clean as VoiceAiProviderId) : null;
}

function parseOptionalModelId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 120);
  return trimmed.length > 0 ? trimmed : null;
}

function validateRawApiKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length < 8 || trimmed.length > 300 || /\s/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function getQueryParam(req: ApiRequest, name: string): string | null {
  const url = req.url || '';
  const qIdx = url.indexOf('?');
  if (qIdx === -1) return null;
  try {
    const params = new URLSearchParams(url.slice(qIdx + 1));
    const val = params.get(name);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export async function handleAiKeys(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(
    req,
    res,
    MAX_KEY_BODY_BYTES,
    '/api/ai/keys',
    'key-manager',
    ['GET', 'POST', 'PATCH', 'DELETE'],
  );
  if (!ctx) return;

  try {
    if (ctx.method === 'GET') {
      const state = await getManagerState(ctx.supabase, ctx.userId);
      sendJson(res, 200, state);
      return;
    }

    if (ctx.method === 'POST') {
      const action = typeof ctx.body.action === 'string' ? ctx.body.action : 'create';

      // 1. Test a candidate API key BEFORE saving (never persisted, never logged)
      if (action === 'test') {
        const provider = parseActiveProvider(ctx.body.provider);
        const apiKey = validateRawApiKey(ctx.body.apiKey);
        if (!provider) {
          sendApiError(res, {
            requestId: ctx.requestId,
            endpoint: ctx.endpoint,
            statusCode: 400,
            source: 'request_validation',
            code: 'INVALID_PROVIDER',
            userMessage: 'Select a supported provider (Gemini, OpenAI, or Custom).',
          });
          return;
        }
        if (!apiKey) {
          sendApiError(res, {
            requestId: ctx.requestId,
            endpoint: ctx.endpoint,
            statusCode: 400,
            source: 'request_validation',
            code: 'INVALID_API_KEY_FORMAT',
            userMessage: 'Enter a valid API key without spaces.',
          });
          return;
        }

        let normalizedBaseUrl: string | null = null;
        let defaultModel: string | null = null;
        if (provider === 'custom') {
          normalizedBaseUrl = validateAndNormalizeCustomBaseUrl(
            typeof ctx.body.baseUrl === 'string' ? ctx.body.baseUrl : '',
          );
          defaultModel = parseOptionalModelId(ctx.body.defaultModel);
          if (defaultModel && !validateModelCapability('custom', defaultModel, 'chat').valid) {
            sendApiError(res, {
              requestId: ctx.requestId,
              endpoint: ctx.endpoint,
              statusCode: 400,
              source: 'request_validation',
              code: 'INVALID_DEFAULT_MODEL',
              userMessage: 'Enter a valid default model ID without spaces.',
            });
            return;
          }
        }

        const test = await getProviderAdapter(provider).testKey(apiKey, {
          baseUrl: normalizedBaseUrl,
          defaultModel,
        });
        sendJson(res, 200, { test });
        return;
      }

      // 2. Re-test an existing saved key owned by the user
      if (action === 'test_saved') {
        const keyId = typeof ctx.body.keyId === 'string' ? ctx.body.keyId.trim() : '';
        if (!UUID_PATTERN.test(keyId)) {
          sendApiError(res, {
            requestId: ctx.requestId,
            endpoint: ctx.endpoint,
            statusCode: 400,
            source: 'request_validation',
            code: 'INVALID_KEY_ID',
            userMessage: 'Invalid key identifier.',
          });
          return;
        }
        const owned = await decryptOwnedKeyForServerUse(ctx.supabase, ctx.userId, keyId);
        const test = await getProviderAdapter(owned.provider).testKey(owned.apiKey, {
          baseUrl: owned.baseUrl,
          defaultModel: owned.defaultModel,
        });
        const updatedKey = await recordManualKeyTestResult(ctx.supabase, ctx.userId, keyId, test);
        sendJson(res, 200, { test, key: updatedKey });
        return;
      }

      // 3. Encrypt and save a new API key
      const provider = parseActiveProvider(ctx.body.provider);
      const apiKey = validateRawApiKey(ctx.body.apiKey);
      const label =
        typeof ctx.body.label === 'string' && ctx.body.label.trim()
          ? ctx.body.label.trim().slice(0, 64)
          : '';

      if (!provider) {
        sendApiError(res, {
          requestId: ctx.requestId,
          endpoint: ctx.endpoint,
          statusCode: 400,
          source: 'request_validation',
          code: 'INVALID_PROVIDER',
          userMessage: 'Select a supported provider (Gemini, OpenAI, or Custom).',
        });
        return;
      }
      if (!label) {
        sendApiError(res, {
          requestId: ctx.requestId,
          endpoint: ctx.endpoint,
          statusCode: 400,
          source: 'request_validation',
          code: 'MISSING_LABEL',
          userMessage: 'Give this API key a custom name (for example, "Personal Gemini").',
        });
        return;
      }
      if (!apiKey) {
        sendApiError(res, {
          requestId: ctx.requestId,
          endpoint: ctx.endpoint,
          statusCode: 400,
          source: 'request_validation',
          code: 'INVALID_API_KEY_FORMAT',
          userMessage: 'Enter a valid API key without spaces.',
        });
        return;
      }

      let normalizedBaseUrl: string | null = null;
      let defaultModel: string | null = null;
      if (provider === 'custom') {
        normalizedBaseUrl = validateAndNormalizeCustomBaseUrl(
          typeof ctx.body.baseUrl === 'string' ? ctx.body.baseUrl : '',
        );
        defaultModel = parseOptionalModelId(ctx.body.defaultModel);
        if (defaultModel && !validateModelCapability('custom', defaultModel, 'chat').valid) {
          sendApiError(res, {
            requestId: ctx.requestId,
            endpoint: ctx.endpoint,
            statusCode: 400,
            source: 'request_validation',
            code: 'INVALID_DEFAULT_MODEL',
            userMessage: 'Enter a valid default model ID without spaces.',
          });
          return;
        }
      }

      let status: AiKeyStatus = 'connected';
      let lastTestedAt: string | null = null;
      let lastTestValid: boolean | null = null;
      let lastTestMessage: string | null = null;
      let lastError: string | null = null;

      if (ctx.body.verifyBeforeSave !== false) {
        const test = await getProviderAdapter(provider).testKey(apiKey, {
          baseUrl: normalizedBaseUrl,
          defaultModel,
        });
        lastTestedAt = test.testedAt || new Date().toISOString();
        lastTestValid = test.valid;
        lastTestMessage = test.message;
        status = test.status;
        lastError = test.valid ? null : test.message;
        if (provider === 'custom' && !defaultModel && test.availableModels.length > 0) {
          defaultModel = test.availableModels[0].id;
        }
        if (!test.valid && ctx.body.allowUnverified !== true) {
          sendApiError(res, {
            requestId: ctx.requestId,
            endpoint: ctx.endpoint,
            statusCode: 400,
            source: provider,
            code: 'KEY_VALIDATION_FAILED',
            userMessage: test.message,
          });
          return;
        }
      }

      const saved = await createEncryptedKey(ctx.supabase, ctx.userId, {
        provider,
        label,
        apiKey,
        baseUrl: normalizedBaseUrl,
        defaultModel,
        status,
        lastTestedAt,
        lastTestValid,
        lastTestMessage,
        lastError,
      });
      sendJson(res, 201, { key: saved });
      return;
    }

    if (ctx.method === 'PATCH') {
      const keyId = typeof ctx.body.keyId === 'string' ? ctx.body.keyId.trim() : '';
      if (!UUID_PATTERN.test(keyId)) {
        sendApiError(res, {
          requestId: ctx.requestId,
          endpoint: ctx.endpoint,
          statusCode: 400,
          source: 'request_validation',
          code: 'INVALID_KEY_ID',
          userMessage: 'Invalid key identifier.',
        });
        return;
      }

      const patch: {
        label?: string;
        apiKey?: string;
        baseUrl?: string | null;
        defaultModel?: string | null;
        enabled?: boolean;
        status?: AiKeyStatus;
        lastTestedAt?: string | null;
        lastTestValid?: boolean | null;
        lastTestMessage?: string | null;
        lastError?: string | null;
        lastErrorAt?: string | null;
        cooldownUntil?: string | null;
      } = {};

      if (ctx.body.label !== undefined) {
        if (typeof ctx.body.label !== 'string' || !ctx.body.label.trim()) {
          sendApiError(res, {
            requestId: ctx.requestId,
            endpoint: ctx.endpoint,
            statusCode: 400,
            source: 'request_validation',
            code: 'INVALID_LABEL',
            userMessage: 'Key name cannot be empty.',
          });
          return;
        }
        patch.label = ctx.body.label.trim().slice(0, 64);
      }

      if (typeof ctx.body.enabled === 'boolean') {
        patch.enabled = ctx.body.enabled;
      }

      let storedProvider: ActiveAiProviderId | null = null;
      let storedBaseUrl: string | null = null;
      let storedDefaultModel: string | null = null;

      if (
        ctx.body.apiKey !== undefined ||
        ctx.body.baseUrl !== undefined ||
        ctx.body.defaultModel !== undefined
      ) {
        const storedRes = await ctx.supabase
          .from('ai_provider_keys')
          .select('provider, base_url, default_model')
          .eq('id', keyId)
          .eq('user_id', ctx.userId)
          .maybeSingle();

        if (storedRes.error && storedRes.error.message?.includes('does not exist')) {
          const fallbackRes = await ctx.supabase
            .from('ai_provider_keys')
            .select('provider')
            .eq('id', keyId)
            .eq('user_id', ctx.userId)
            .maybeSingle();
          storedProvider = parseActiveProvider(
            (fallbackRes.data as { provider?: string } | null)?.provider,
          );
        } else {
          const row = storedRes.data as {
            provider?: string;
            base_url?: string | null;
            default_model?: string | null;
          } | null;
          storedProvider = parseActiveProvider(row?.provider);
          storedBaseUrl = row?.base_url ?? null;
          storedDefaultModel = row?.default_model ?? null;
        }
      }

      if (ctx.body.baseUrl !== undefined && storedProvider === 'custom') {
        patch.baseUrl = validateAndNormalizeCustomBaseUrl(
          typeof ctx.body.baseUrl === 'string' ? ctx.body.baseUrl : '',
        );
      }

      if (ctx.body.defaultModel !== undefined && storedProvider === 'custom') {
        const parsedModel = parseOptionalModelId(ctx.body.defaultModel);
        if (parsedModel && !validateModelCapability('custom', parsedModel, 'chat').valid) {
          sendApiError(res, {
            requestId: ctx.requestId,
            endpoint: ctx.endpoint,
            statusCode: 400,
            source: 'request_validation',
            code: 'INVALID_DEFAULT_MODEL',
            userMessage: 'Enter a valid default model ID without spaces.',
          });
          return;
        }
        patch.defaultModel = parsedModel;
      }

      if (ctx.body.apiKey !== undefined) {
        const rotatedKey = validateRawApiKey(ctx.body.apiKey);
        if (!rotatedKey) {
          sendApiError(res, {
            requestId: ctx.requestId,
            endpoint: ctx.endpoint,
            statusCode: 400,
            source: 'request_validation',
            code: 'INVALID_API_KEY_FORMAT',
            userMessage: 'Enter a valid API key without spaces.',
          });
          return;
        }
        patch.apiKey = rotatedKey;

        if (storedProvider && ctx.body.verifyBeforeSave !== false) {
          const effectiveBaseUrl =
            storedProvider === 'custom' ? (patch.baseUrl ?? storedBaseUrl) : null;
          const effectiveDefaultModel =
            storedProvider === 'custom'
              ? (patch.defaultModel !== undefined ? patch.defaultModel : storedDefaultModel)
              : null;
          const test = await getProviderAdapter(storedProvider).testKey(rotatedKey, {
            baseUrl: effectiveBaseUrl,
            defaultModel: effectiveDefaultModel,
          });
          patch.lastTestedAt = test.testedAt || new Date().toISOString();
          patch.lastTestValid = test.valid;
          patch.lastTestMessage = test.message;
          patch.status = test.status;
          patch.lastError = test.valid ? null : test.message;
          patch.lastErrorAt = test.valid ? null : patch.lastTestedAt;
          patch.cooldownUntil = null;
          if (!test.valid) {
            sendApiError(res, {
              requestId: ctx.requestId,
              endpoint: ctx.endpoint,
              statusCode: 400,
              source: storedProvider,
              code: 'KEY_VALIDATION_FAILED',
              userMessage: test.message,
            });
            return;
          }
        }
      }

      const updated = await updateEncryptedKey(ctx.supabase, ctx.userId, keyId, patch);
      sendJson(res, 200, { key: updated });
      return;
    }

    if (ctx.method === 'DELETE') {
      const keyId =
        (typeof ctx.body.keyId === 'string' ? ctx.body.keyId.trim() : '') ||
        getQueryParam(req, 'id') ||
        '';
      if (!UUID_PATTERN.test(keyId)) {
        sendApiError(res, {
          requestId: ctx.requestId,
          endpoint: ctx.endpoint,
          statusCode: 400,
          source: 'request_validation',
          code: 'INVALID_KEY_ID',
          userMessage: 'Invalid key identifier.',
        });
        return;
      }
      await deleteEncryptedKey(ctx.supabase, ctx.userId, keyId);
      sendJson(res, 200, { ok: true, id: keyId });
    }
  } catch (err: unknown) {
    if (err instanceof EncryptionConfigError) {
      sendApiError(res, {
        requestId: ctx.requestId,
        endpoint: ctx.endpoint,
        statusCode: 503,
        source: 'server',
        code: err.code,
        userMessage: err.message,
      });
      return;
    }
    respondAiError(res, ctx, err, 'Could not complete API key request.');
  }
}

export async function handleAiConfig(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(
    req,
    res,
    MAX_KEY_BODY_BYTES,
    '/api/ai/config',
    'provider-config',
    ['GET', 'PUT'],
  );
  if (!ctx) return;

  try {
    if (ctx.method === 'GET') {
      const state = await getManagerState(ctx.supabase, ctx.userId);
      sendJson(res, 200, state);
      return;
    }

    const primaryProvider = parseActiveProvider(ctx.body.primaryProvider);
    const voiceProvider = parseVoiceProvider(ctx.body.voiceProvider) ?? 'gemini';
    if (!primaryProvider) {
      sendApiError(res, {
        requestId: ctx.requestId,
        endpoint: ctx.endpoint,
        statusCode: 400,
        source: 'request_validation',
        code: 'INVALID_PROVIDER',
        userMessage: 'Select a valid primary AI provider (Gemini, OpenAI, or Custom).',
      });
      return;
    }

    const primaryModel =
      typeof ctx.body.primaryModel === 'string' && ctx.body.primaryModel.trim()
        ? ctx.body.primaryModel.trim().slice(0, 100)
        : getDefaultTextModelForProvider(primaryProvider);

    const voiceModel =
      typeof ctx.body.voiceModel === 'string' && ctx.body.voiceModel.trim()
        ? ctx.body.voiceModel.trim().slice(0, 100)
        : getDefaultAudioModelForProvider(voiceProvider);

    const primaryCap = validateModelCapability(primaryProvider, primaryModel, 'chat');
    if (!primaryCap.valid) {
      sendApiError(res, {
        requestId: ctx.requestId,
        endpoint: ctx.endpoint,
        statusCode: 400,
        source: 'request_validation',
        code: 'UNSUPPORTED_MODEL_CAPABILITY',
        userMessage: primaryCap.reason || 'Selected primary model does not support chat.',
      });
      return;
    }

    const voiceCap = validateModelCapability(voiceProvider, voiceModel, 'audio');
    if (!voiceCap.valid) {
      sendApiError(res, {
        requestId: ctx.requestId,
        endpoint: ctx.endpoint,
        statusCode: 400,
        source: 'request_validation',
        code: 'UNSUPPORTED_VOICE_MODEL',
        userMessage: voiceCap.reason || 'Selected voice model does not support audio transcription.',
      });
      return;
    }

    const primaryKeyId =
      typeof ctx.body.primaryKeyId === 'string' && UUID_PATTERN.test(ctx.body.primaryKeyId.trim())
        ? ctx.body.primaryKeyId.trim()
        : null;

    const voiceKeyId =
      typeof ctx.body.voiceKeyId === 'string' && UUID_PATTERN.test(ctx.body.voiceKeyId.trim())
        ? ctx.body.voiceKeyId.trim()
        : null;

    const fallbackChain: AiFallbackEntry[] = Array.isArray(ctx.body.fallbackChain)
      ? (ctx.body.fallbackChain as AiFallbackEntry[])
      : [];

    const saved = await saveUserProviderSettings(ctx.supabase, ctx.userId, {
      primaryProvider,
      primaryKeyId,
      primaryModel,
      fallbackChain,
      voiceProvider,
      voiceKeyId,
      voiceModel,
      allowLegacyFallback: ctx.body.allowLegacyFallback !== false,
    });

    sendJson(res, 200, { settings: saved });
  } catch (err: unknown) {
    respondAiError(res, ctx, err, 'Could not update AI provider settings.');
  }
}

export async function handleAiModels(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(
    req,
    res,
    MAX_KEY_BODY_BYTES,
    '/api/ai/models',
    'model-catalog',
    ['GET', 'POST'],
  );
  if (!ctx) return;

  try {
    const providerRaw =
      ctx.method === 'GET' ? getQueryParam(req, 'provider') : ctx.body.provider;
    const provider = parseActiveProvider(providerRaw) ?? 'gemini';
    const keyIdRaw = ctx.method === 'GET' ? getQueryParam(req, 'keyId') : ctx.body.keyId;
    const keyId = typeof keyIdRaw === 'string' && UUID_PATTERN.test(keyIdRaw.trim()) ? keyIdRaw.trim() : null;

    let apiKeyForLiveFetch: string | null = null;
    let baseUrlForLiveFetch: string | null = null;
    let defaultModelForLiveFetch: string | null = null;

    if (keyId) {
      const owned = await decryptOwnedKeyForServerUse(ctx.supabase, ctx.userId, keyId);
      if (owned.provider === provider) {
        apiKeyForLiveFetch = owned.apiKey;
        baseUrlForLiveFetch = owned.baseUrl;
        defaultModelForLiveFetch = owned.defaultModel;
      }
    } else if (ctx.method === 'POST' && ctx.body.apiKey) {
      apiKeyForLiveFetch = validateRawApiKey(ctx.body.apiKey);
      if (provider === 'custom') {
        try {
          baseUrlForLiveFetch = validateAndNormalizeCustomBaseUrl(
            typeof ctx.body.baseUrl === 'string' ? ctx.body.baseUrl : '',
          );
        } catch {
          baseUrlForLiveFetch = null;
        }
        defaultModelForLiveFetch = parseOptionalModelId(ctx.body.defaultModel);
      }
    }

    if (apiKeyForLiveFetch && (provider !== 'custom' || baseUrlForLiveFetch)) {
      try {
        const liveModels = await getProviderAdapter(provider).listModels(apiKeyForLiveFetch, {
          baseUrl: baseUrlForLiveFetch,
          defaultModel: defaultModelForLiveFetch,
        });
        sendJson(res, 200, { provider, models: liveModels, source: 'live' });
        return;
      } catch {
        // Fall back cleanly to the maintained catalog if live discovery fails
      }
    }

    sendJson(res, 200, {
      provider,
      models: getCatalogModels(provider),
      source: 'catalog',
    });
  } catch (err: unknown) {
    respondAiError(res, ctx, err, 'Could not load AI models.');
  }
}
