import 'dotenv/config';
import path from 'path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  interpretNaturalCommand,
  transcribeMultilingualAudio,
  type PromptCategory,
  type PromptItem,
} from './server/ai.ts';
import type { ItemStatus, ItemType, VoiceLanguage } from './src/shared/types.ts';

interface AuthenticatedRequest extends Request {
  supabaseUserId?: string;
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
const MAX_AUDIO_BASE64_LENGTH = 12 * 1024 * 1024;
const BASE64_PATTERN = /^[A-Za-z0-9+/=\s]+$/;

// Lightweight per-user sliding-window rate limiter for AI routes (30 req / 60s)
const AI_RATE_LIMIT_WINDOW_MS = 60_000;
const AI_RATE_LIMIT_MAX = 30;
const aiRateBuckets = new Map<string, number[]>();

function checkAiRateLimit(userId: string): boolean {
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
    return false;
  }
  recent.push(now);
  aiRateBuckets.set(userId, recent);
  return true;
}

let cachedServerSupabase: SupabaseClient | null = null;

function getServerSupabaseClient(): SupabaseClient {
  if (cachedServerSupabase) return cachedServerSupabase;
  const url = process.env.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_PROJECT_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error('Supabase URL or publishable key is not configured on the server.');
  }
  cachedServerSupabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedServerSupabase;
}

function sanitizeClientError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.includes('GEMINI_API_KEY')) {
    return 'GEMINI_API_KEY is not configured. Please check your API key in Settings > Secrets.';
  }
  return fallback;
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
    if (id && name) out.push({ id, name });
  }
  return out;
}

function sanitizeRecentItems(raw: unknown): PromptItem[] {
  if (!Array.isArray(raw)) return [];
  const out: PromptItem[] = [];
  for (const entry of raw.slice(0, 35)) {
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
    out.push({ id, title, itemType, status, categoryId, dueAt });
  }
  return out;
}

async function requireSupabaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length > 4096) {
    res.status(401).json({ error: 'Missing or invalid access token.' });
    return;
  }

  try {
    const supabase = getServerSupabaseClient();
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
      res.status(401).json({ error: 'Invalid or expired Supabase session.' });
      return;
    }
    req.supabaseUserId = data.user.id;
    next();
  } catch (err) {
    console.error(
      'Supabase JWT verification failed:',
      err instanceof Error ? err.message : 'Unknown error',
    );
    res.status(401).json({ error: 'Authentication verification failed.' });
  }
}

function enforceAiRateLimit(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const userId = req.supabaseUserId || req.ip || 'anonymous';
  if (!checkAiRateLimit(userId)) {
    res.status(429).json({ error: 'Too many AI requests. Please wait a moment and try again.' });
    return;
  }
  next();
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // =========================================================================
  // SERVER-SIDE GEMINI AI ROUTES (Protected by Supabase Auth JWT + rate limit)
  // =========================================================================

  app.post(
    '/api/ai/transcribe',
    requireSupabaseAuth,
    enforceAiRateLimit,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { audioBase64, mimeType, voiceLanguage } = req.body as {
          audioBase64?: unknown;
          mimeType?: unknown;
          voiceLanguage?: unknown;
        };
        if (
          typeof audioBase64 !== 'string' ||
          audioBase64.length < 32 ||
          audioBase64.length > MAX_AUDIO_BASE64_LENGTH ||
          !BASE64_PATTERN.test(audioBase64)
        ) {
          res.status(400).json({ error: 'Audio recording is invalid or empty. Please try speaking again.' });
          return;
        }

        const rawMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : 'audio/webm';
        const safeMime = VALID_AUDIO_MIMES.has(rawMime) ? rawMime : 'audio/webm';

        const lang: VoiceLanguage =
          typeof voiceLanguage === 'string' && VALID_VOICE_LANGS.has(voiceLanguage as VoiceLanguage)
            ? (voiceLanguage as VoiceLanguage)
            : 'auto';

        const transcript = await transcribeMultilingualAudio(audioBase64, safeMime, lang);
        res.json({ transcript });
      } catch (err: unknown) {
        console.error(
          'Audio transcription error:',
          err instanceof Error ? err.message : 'Unknown error',
        );
        res.status(500).json({
          error: sanitizeClientError(err, 'Unable to transcribe audio right now. Please try again.'),
        });
      }
    },
  );

  app.post(
    '/api/ai/interpret',
    requireSupabaseAuth,
    enforceAiRateLimit,
    async (req: AuthenticatedRequest, res) => {
      try {
        const {
          transcript,
          clientNowIso,
          timezone,
          voiceLanguage,
          categories,
          recentItems,
        } = req.body as {
          transcript?: unknown;
          clientNowIso?: unknown;
          timezone?: unknown;
          voiceLanguage?: unknown;
          categories?: unknown;
          recentItems?: unknown;
        };

        if (typeof transcript !== 'string' || !transcript.trim()) {
          res.status(400).json({ error: 'No command text provided.' });
          return;
        }

        const safeTimezone =
          typeof timezone === 'string' && /^[A-Za-z0-9_/+.-]{1,64}$/.test(timezone.trim())
            ? timezone.trim()
            : 'Asia/Kolkata';

        const safeLang: VoiceLanguage =
          typeof voiceLanguage === 'string' && VALID_VOICE_LANGS.has(voiceLanguage as VoiceLanguage)
            ? (voiceLanguage as VoiceLanguage)
            : 'auto';

        const safeClientNowIso =
          typeof clientNowIso === 'string' && !Number.isNaN(Date.parse(clientNowIso))
            ? new Date(clientNowIso).toISOString()
            : undefined;

        const interpretation = await interpretNaturalCommand({
          transcript: transcript.trim().slice(0, 1000),
          categories: sanitizeCategories(categories),
          recentItems: sanitizeRecentItems(recentItems),
          timezone: safeTimezone,
          voiceLanguage: safeLang,
          clientNowIso: safeClientNowIso,
        });

        res.json({ interpretation });
      } catch (err: unknown) {
        console.error(
          'AI interpret error:',
          err instanceof Error ? err.message : 'Unknown error',
        );
        res.status(500).json({
          error: sanitizeClientError(
            err,
            'Could not interpret your command right now. Please try again or save manually.',
          ),
        });
      }
    },
  );

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    // Vite 8 middleware mode still injects /@vite/client with an unconditional WebSocket
    // connection even when hmr/ws are disabled. Intercept /@vite/client to provide CSS
    // injection and hot-context shims without opening a WebSocket on port 3000.
    const NO_WS_VITE_CLIENT = `
const sheetsMap = new Map();

export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}

export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    if (style.parentNode) {
      style.parentNode.removeChild(style);
    }
    sheetsMap.delete(id);
  }
}

export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}

export function injectQuery(url, queryToInject) {
  if (!url || !queryToInject) return url;
  const hashIndex = url.indexOf('#');
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const sep = base.includes('?') ? '&' : '?';
  return base + sep + queryToInject + hash;
}

const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};
export class ErrorOverlay extends BaseElement {}
`.trimStart();

    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(NO_WS_VITE_CLIENT);
    });

    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kova server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
