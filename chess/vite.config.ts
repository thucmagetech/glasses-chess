import react from '@vitejs/plugin-react';
import type {Connect, Plugin} from 'vite';
import {defineConfig, loadEnv} from 'vite';
import {handleGameRequest} from './server/game';

// Serves /api/game locally (dev + preview) with the same handler Vercel runs.
function localApi(): Plugin {
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/api/game') return next();
    let raw = '';
    req.on('data', chunk => (raw += chunk));
    req.on('end', async () => {
      let body: Record<string, unknown> | null = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = null;
      }
      const out = await handleGameRequest({
        method: req.method ?? 'GET',
        query: Object.fromEntries(url.searchParams),
        body,
      });
      res.statusCode = out.status;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(out.body));
    });
  };
  return {
    name: 'local-chess-api',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig(({mode}) => {
  // Only the Pusher keys reach the local API; Redis stays in-memory locally.
  for (const [k, v] of Object.entries(loadEnv(mode, process.cwd(), 'PUSHER_'))) process.env[k] ??= v;
  return {plugins: [react(), localApi()]};
});
