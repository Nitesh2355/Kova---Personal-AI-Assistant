import 'dotenv/config';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  handleAiActionsExecute,
  handleAiChat,
  handleAiConfig,
  handleAiInterpret,
  handleAiKeys,
  handleAiModels,
  handleAiRecommendations,
  handleAiRecommendationsRefine,
  handleAiTranscribe,
  handleAiWeeklyReview,
  handleHealth,
  type ApiRequest,
  type ApiResponse,
} from './server/apiHandlers.ts';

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

  // Match Vercel's Serverless Function body ceiling cleanly
  app.use(express.json({ limit: '5mb' }));

  // Clean JSON errors for malformed JSON or oversized payloads
  app.use(
    (
      err: { status?: number; type?: string } | null,
      _req: Request,
      res: Response,
      next: NextFunction,
    ) => {
      if (!err) {
        next();
        return;
      }
      if (err.type === 'entity.too.large' || err.status === 413) {
        res.status(413).json({ error: 'Request payload is too large.' });
        return;
      }
      if (err.status === 400) {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }
      next(err);
    },
  );

  // =========================================================================
  // SHARED SERVER-SIDE ROUTES (identical handlers to Vercel /api/* functions)
  // =========================================================================
  app.all('/api/health', (req, res) => void handleHealth(req as unknown as ApiRequest, res as unknown as ApiResponse));
  app.all('/api/ai/transcribe', (req, res) => void handleAiTranscribe(req as unknown as ApiRequest, res as unknown as ApiResponse));
  app.all('/api/ai/interpret', (req, res) => void handleAiInterpret(req as unknown as ApiRequest, res as unknown as ApiResponse));
  app.all('/api/ai/chat', (req, res) => void handleAiChat(req as unknown as ApiRequest, res as unknown as ApiResponse));
  app.all('/api/ai/actions/execute', (req, res) => void handleAiActionsExecute(req as unknown as ApiRequest, res as unknown as ApiResponse));
  app.all('/api/ai/recommendations', (req, res) => void handleAiRecommendations(req as unknown as ApiRequest, res as unknown as ApiResponse));
  app.all('/api/ai/recommendations/refine', (req, res) => void handleAiRecommendationsRefine(req as unknown as ApiRequest, res as unknown as ApiResponse));
  app.all('/api/ai/weekly-review', (req, res) => void handleAiWeeklyReview(req as unknown as ApiRequest, res as unknown as ApiResponse));
  app.all('/api/ai/keys', (req, res) => void handleAiKeys(req as unknown as ApiRequest, res as unknown as ApiResponse));
  app.all('/api/ai/config', (req, res) => void handleAiConfig(req as unknown as ApiRequest, res as unknown as ApiResponse));
  app.all('/api/ai/models', (req, res) => void handleAiModels(req as unknown as ApiRequest, res as unknown as ApiResponse));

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
