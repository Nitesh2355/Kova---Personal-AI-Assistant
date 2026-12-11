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
  type PromptHabit,
  type PromptItem,
  type PromptProductivitySummary,
} from './ai.ts';
import { AiServiceError } from './aiProvider.ts';
import type {
  AiRecommendation,
  ItemStatus,
  ItemType,
  RecommendationAction,
  RecommendationActionType,
  RecommendationCategory,
  VoiceLanguage,
} from '../src/shared/types.ts';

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

function getServerSupabaseClient(): SupabaseClient {
  const url = firstNonEmptyEnv(
    process.env.VITE_SUPABASE_URL,
    process.env.SUPABASE_URL,
    process.env.VITE_SUPABASE_PROJECT_URL,
  );
  const key = firstNonEmptyEnv(
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    process.env.SUPABASE_PUBLISHABLE_KEY,
    process.env.VITE_SUPABASE_ANON_KEY,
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
    cachedServerSupabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedServerSupabase;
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
  const raw = req.headers[name.toLowerCase()] ?? req.headers[name];
  if (Array.isArray(raw)) return raw[0];
  return typeof raw === 'string' ? raw : undefined;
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
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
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
      throw new BodyReadError(413, 'Request payload is too large.');
    }
  }

  // Already parsed by Express json() or Vercel Node runtime
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
        throw new BodyReadError(413, 'Request payload is too large.');
      }
      try {
        const parsed = JSON.parse(req.body) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new BodyReadError(400, 'Request body must be a JSON object.');
        }
        return parsed as Record<string, unknown>;
      } catch (err) {
        if (err instanceof BodyReadError) throw err;
        throw new BodyReadError(400, 'Invalid JSON request body.');
      }
    }
    if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
      const approxBytes = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
      if (approxBytes > maxBytes) {
        throw new BodyReadError(413, 'Request payload is too large.');
      }
      return req.body as Record<string, unknown>;
    }
    throw new BodyReadError(400, 'Request body must be a JSON object.');
  }

  // Fallback raw stream reader for serverless runtimes without pre-parsed body
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  await new Promise<void>((resolve, reject) => {
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        reject(new BodyReadError(413, 'Request payload is too large.'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve());
    req.on('error', () => reject(new BodyReadError(400, 'Failed to read request body.')));
  });

  if (chunks.length === 0) {
    return {};
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BodyReadError(400, 'Request body must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof BodyReadError) throw err;
    throw new BodyReadError(400, 'Invalid JSON request body.');
  }
}

async function authenticateAndGuard(
  req: ApiRequest,
  res: ApiResponse,
  maxBodyBytes: number,
): Promise<{ userId: string; body: Record<string, unknown> } | null> {
  applySecurityHeaders(res, true);

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: 'Method not allowed. Use POST.' });
    return null;
  }

  const contentLengthHeader = getHeaderString(req, 'content-length');
  if (contentLengthHeader) {
    const declaredBytes = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBodyBytes) {
      sendJson(res, 413, { error: 'Request payload is too large.' });
      return null;
    }
  }

  const authHeader = getHeaderString(req, 'authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return null;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length > 4096) {
    sendJson(res, 401, { error: 'Missing or invalid access token.' });
    return null;
  }

  let userId: string;
  try {
    const supabase = getServerSupabaseClient();
    const authResult = await Promise.race([
      supabase.auth.getUser(token),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Auth verification timeout')), AUTH_TIMEOUT_MS),
      ),
    ]);

    if (authResult.error || !authResult.data?.user?.id) {
      sendJson(res, 401, { error: 'Invalid or expired Supabase session.' });
      return null;
    }
    userId = authResult.data.user.id;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    if (msg.includes('not configured')) {
      console.error('Server Supabase configuration missing:', msg);
      sendJson(res, 503, { error: 'Authentication service is not configured on the server.' });
      return null;
    }
    console.error('Supabase JWT verification failed:', msg);
    sendJson(res, 401, { error: 'Authentication verification failed.' });
    return null;
  }

  const rate = checkAiRateLimit(userId);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    sendJson(res, 429, { error: 'Too many AI requests. Please wait a moment and try again.' });
    return null;
  }

  try {
    const body = await readJsonBody(req, maxBodyBytes);
    return { userId, body };
  } catch (err) {
    if (err instanceof BodyReadError) {
      sendJson(res, err.statusCode, { error: err.message });
      return null;
    }
    sendJson(res, 400, { error: 'Invalid request body.' });
    return null;
  }
}

function respondAiError(res: ApiResponse, err: unknown, fallback: string): void {
  if (err instanceof AiServiceError) {
    sendJson(res, err.statusCode, { error: err.userMessage });
    return;
  }
  sendJson(res, 500, { error: fallback });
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

function sanitizeChatHistory(raw: unknown): ChatTurnInput[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatTurnInput[] = [];
  for (const entry of raw.slice(-10)) {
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
  const ctx = await authenticateAndGuard(req, res, MAX_AUDIO_BODY_BYTES);
  if (!ctx) return;

  try {
    const { audioBase64, mimeType, voiceLanguage } = ctx.body;
    if (
      typeof audioBase64 !== 'string' ||
      audioBase64.length < 32 ||
      audioBase64.length > MAX_AUDIO_BASE64_LENGTH ||
      !BASE64_PATTERN.test(audioBase64)
    ) {
      sendJson(res, 400, {
        error:
          'Audio recording is invalid, empty, or exceeds the 3.6 MB limit. Please record a shorter clip and try again.',
      });
      return;
    }

    const rawMime =
      typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : 'audio/webm';
    const safeMime = VALID_AUDIO_MIMES.has(rawMime) ? rawMime : 'audio/webm';
    const lang = sanitizeVoiceLanguage(voiceLanguage);

    const transcript = await transcribeMultilingualAudio(audioBase64, safeMime, lang);
    sendJson(res, 200, { transcript });
  } catch (err: unknown) {
    console.error('Audio transcription error:', err instanceof Error ? err.message : 'Unknown error');
    respondAiError(res, err, 'Unable to transcribe audio right now. Please try again.');
  }
}

export async function handleAiInterpret(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(req, res, MAX_TEXT_BODY_BYTES);
  if (!ctx) return;

  try {
    const { transcript, clientNowIso, timezone, voiceLanguage, categories, recentItems } = ctx.body;
    if (typeof transcript !== 'string' || !transcript.trim()) {
      sendJson(res, 400, { error: 'No command text provided.' });
      return;
    }

    const interpretation = await interpretNaturalCommand({
      transcript: transcript.trim().slice(0, 1000),
      categories: sanitizeCategories(categories),
      recentItems: sanitizeItems(recentItems, 35),
      timezone: sanitizeTimezone(timezone),
      voiceLanguage: sanitizeVoiceLanguage(voiceLanguage),
      clientNowIso: sanitizeIso(clientNowIso),
    });

    sendJson(res, 200, { interpretation });
  } catch (err: unknown) {
    console.error('AI interpret error:', err instanceof Error ? err.message : 'Unknown error');
    respondAiError(
      res,
      err,
      'Could not interpret your command right now. Please try again or save manually.',
    );
  }
}

export async function handleAiChat(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(req, res, MAX_TEXT_BODY_BYTES);
  if (!ctx) return;

  try {
    const body = ctx.body;
    if (typeof body.message !== 'string' || !body.message.trim()) {
      sendJson(res, 400, { error: 'Please enter a message for Kova.' });
      return;
    }

    const result = await chatWithKovaAssistant({
      message: body.message.trim().slice(0, 1500),
      history: sanitizeChatHistory(body.history),
      displayName:
        typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : undefined,
      timezone: sanitizeTimezone(body.timezone),
      voiceLanguage: sanitizeVoiceLanguage(body.voiceLanguage),
      categories: sanitizeCategories(body.categories),
      items: sanitizeItems(body.items, 120),
      habits: sanitizeHabits(body.habits),
      productivity: sanitizeProductivity(body.productivity),
      weeklyReviewContext:
        typeof body.weeklyReviewContext === 'string'
          ? body.weeklyReviewContext.trim().slice(0, 1500)
          : undefined,
      clientNowIso: sanitizeIso(body.clientNowIso),
    });

    sendJson(res, 200, result);
  } catch (err: unknown) {
    console.error('AI chat error:', err instanceof Error ? err.message : 'Unknown error');
    respondAiError(res, err, 'Kova AI could not reply right now. Please try again.');
  }
}

export async function handleAiRecommendations(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(req, res, MAX_TEXT_BODY_BYTES);
  if (!ctx) return;

  try {
    const body = ctx.body;
    const dismissedTitles = Array.isArray(body.dismissedTitles)
      ? body.dismissedTitles
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim().slice(0, 140))
          .slice(0, 25)
      : [];

    const result = await generateProactiveRecommendations({
      displayName:
        typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : undefined,
      timezone: sanitizeTimezone(body.timezone),
      categories: sanitizeCategories(body.categories),
      items: sanitizeItems(body.items, 120),
      habits: sanitizeHabits(body.habits),
      productivity: sanitizeProductivity(body.productivity),
      dismissedTitles,
      clientNowIso: sanitizeIso(body.clientNowIso),
    });

    sendJson(res, 200, result);
  } catch (err: unknown) {
    console.error(
      'AI recommendations error:',
      err instanceof Error ? err.message : 'Unknown error',
    );
    respondAiError(res, err, 'Could not analyze recommendations right now. Please try again.');
  }
}

export async function handleAiRecommendationsRefine(
  req: ApiRequest,
  res: ApiResponse,
): Promise<void> {
  const ctx = await authenticateAndGuard(req, res, MAX_TEXT_BODY_BYTES);
  if (!ctx) return;

  try {
    const body = ctx.body;
    if (typeof body.instruction !== 'string' || !body.instruction.trim()) {
      sendJson(res, 400, { error: 'Please tell Kova what you would like to change.' });
      return;
    }
    if (!body.recommendation || typeof body.recommendation !== 'object') {
      sendJson(res, 400, { error: 'Missing recommendation to refine.' });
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
      sendJson(res, 400, { error: 'Recommendation title is required.' });
      return;
    }

    const result = await refineRecommendationWithAi({
      recommendation: safeRec,
      instruction: body.instruction.trim().slice(0, 600),
      timezone: sanitizeTimezone(body.timezone),
      categories: sanitizeCategories(body.categories),
      items: sanitizeItems(body.items, 120),
      clientNowIso: sanitizeIso(body.clientNowIso),
    });

    sendJson(res, 200, result);
  } catch (err: unknown) {
    console.error(
      'AI recommendation refine error:',
      err instanceof Error ? err.message : 'Unknown error',
    );
    respondAiError(res, err, 'Could not refine this recommendation right now.');
  }
}

export async function handleAiWeeklyReview(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ctx = await authenticateAndGuard(req, res, MAX_TEXT_BODY_BYTES);
  if (!ctx) return;

  try {
    const body = ctx.body;
    const result = await generateWeeklyReview({
      displayName:
        typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : undefined,
      timezone: sanitizeTimezone(body.timezone),
      categories: sanitizeCategories(body.categories),
      items: sanitizeItems(body.items, 120),
      habits: sanitizeHabits(body.habits),
      productivity: sanitizeProductivity(body.productivity),
      clientNowIso: sanitizeIso(body.clientNowIso),
    });

    sendJson(res, 200, result);
  } catch (err: unknown) {
    console.error(
      'AI weekly review error:',
      err instanceof Error ? err.message : 'Unknown error',
    );
    respondAiError(res, err, 'Could not generate your weekly review right now.');
  }
}
