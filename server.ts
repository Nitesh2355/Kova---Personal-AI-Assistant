import 'dotenv/config';
import path from 'path';
import { createClient } from '@supabase/supabase-js';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { interpretNaturalCommand, transcribeMultilingualAudio } from './server/ai.ts';
import type { Category, Item, VoiceLanguage } from './src/shared/types.ts';

interface AuthenticatedRequest extends Request {
  supabaseUserId?: string;
}

const VALID_VOICE_LANGS = new Set<VoiceLanguage>(['auto', 'en', 'hi', 'hinglish']);

function getServerSupabaseClient() {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error('Supabase URL or publishable key is not configured on the server.');
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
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
  if (!token) {
    res.status(401).json({ error: 'Missing access token.' });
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
    console.error('Supabase JWT verification failed:', err);
    res.status(401).json({ error: 'Authentication verification failed.' });
  }
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // =========================================================================
  // SERVER-SIDE GEMINI AI ROUTES (Protected by Supabase Auth JWT)
  // =========================================================================

  app.post('/api/ai/transcribe', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { audioBase64, mimeType, voiceLanguage } = req.body as {
        audioBase64?: unknown;
        mimeType?: unknown;
        voiceLanguage?: unknown;
      };
      if (typeof audioBase64 !== 'string' || audioBase64.length < 32) {
        res.status(400).json({ error: 'Audio recording is empty. Please try speaking again.' });
        return;
      }
      const lang: VoiceLanguage =
        typeof voiceLanguage === 'string' && VALID_VOICE_LANGS.has(voiceLanguage as VoiceLanguage)
          ? (voiceLanguage as VoiceLanguage)
          : 'auto';

      const transcript = await transcribeMultilingualAudio(
        audioBase64,
        typeof mimeType === 'string' ? mimeType : 'audio/webm',
        lang,
      );
      res.json({ transcript });
    } catch (err: unknown) {
      console.error('Audio transcription error:', err);
      const message =
        err instanceof Error ? err.message : 'Unable to transcribe audio right now.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/interpret', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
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
        typeof timezone === 'string' && timezone.trim() ? timezone.trim() : 'Asia/Kolkata';
      const safeLang: VoiceLanguage =
        typeof voiceLanguage === 'string' && VALID_VOICE_LANGS.has(voiceLanguage as VoiceLanguage)
          ? (voiceLanguage as VoiceLanguage)
          : 'auto';

      const safeCategories: Category[] = Array.isArray(categories)
        ? (categories.slice(0, 50) as Category[])
        : [];
      const safeRecentItems: Item[] = Array.isArray(recentItems)
        ? (recentItems.slice(0, 35) as Item[])
        : [];

      const interpretation = await interpretNaturalCommand({
        transcript: transcript.trim().slice(0, 1000),
        categories: safeCategories,
        recentItems: safeRecentItems,
        timezone: safeTimezone,
        voiceLanguage: safeLang,
        clientNowIso: typeof clientNowIso === 'string' ? clientNowIso : undefined,
      });

      res.json({ interpretation });
    } catch (err: unknown) {
      console.error('AI interpret error:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'Could not interpret your command. Check your Gemini API key in Settings > Secrets.';
      res.status(500).json({ error: message });
    }
  });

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
