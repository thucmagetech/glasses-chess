// Vercel serverless function: /api/game
import {handleGameRequest} from '../server/game.js';

interface VercelReq {
  method?: string;
  query: Record<string, string | string[] | undefined>;
  body?: unknown;
}
interface VercelRes {
  status(code: number): VercelRes;
  setHeader(name: string, value: string): void;
  json(body: unknown): void;
}

export default async function handler(req: VercelReq, res: VercelRes) {
  const query: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.query ?? {})) query[k] = Array.isArray(v) ? v[0] : v;
  let body: Record<string, unknown> | null = null;
  if (typeof req.body === 'string') {
    try {
      body = JSON.parse(req.body);
    } catch {
      body = null;
    }
  } else if (req.body && typeof req.body === 'object') {
    body = req.body as Record<string, unknown>;
  }
  try {
    const out = await handleGameRequest({method: req.method ?? 'GET', query, body});
    res.setHeader('Cache-Control', 'no-store');
    res.status(out.status).json(out.body);
  } catch (e) {
    console.error(e);
    res.status(500).json({error: 'Server error'});
  }
}
