// Shared game logic for the PvP sync server.
// Runs as a Vercel function in production (api/game.ts) and as Vite
// middleware during local development (vite.config.ts).
import {Chess} from 'chess.js';
import {Redis} from '@upstash/redis';
import {authorizePresence, channelFor, publish, realtimeConfig} from './realtime.js';

export type Color = 'w' | 'b';

export interface GameRecord {
  code: string;
  moves: string[]; // UCI-style moves, e.g. "e2e4", "e7e8q"
  version: number;
  white: string | null; // player ids (secret tokens)
  black: string | null;
  result: {winner: Color | null; reason: string} | null;
  updatedAt: number;
}

export interface PublicState {
  code: string;
  fen: string;
  version: number;
  turn: Color;
  inCheck: boolean;
  lastMove: {from: string; to: string} | null;
  opponentJoined: boolean;
  result: GameRecord['result'];
}

// ---------- storage ----------

interface Store {
  get(code: string): Promise<GameRecord | null>;
  put(rec: GameRecord): Promise<void>;
  create(rec: GameRecord): Promise<boolean>; // false if code already taken
  kind: string;
}

const TTL_SECONDS = 60 * 60 * 24; // games expire after a day of inactivity

function makeStore(): Store {
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (url && token) {
    const redis = new Redis({url, token});
    const key = (code: string) => `chess:game:${code}`;
    return {
      kind: 'redis',
      async get(code) {
        return (await redis.get<GameRecord>(key(code))) ?? null;
      },
      async put(rec) {
        await redis.set(key(rec.code), rec, {ex: TTL_SECONDS});
      },
      async create(rec) {
        const ok = await redis.set(key(rec.code), rec, {ex: TTL_SECONDS, nx: true});
        return ok === 'OK';
      },
    };
  }
  // In-memory fallback for local testing only (not shared across serverless instances).
  const mem = new Map<string, GameRecord>();
  return {
    kind: 'memory',
    async get(code) {
      const rec = mem.get(code);
      return rec ? structuredClone(rec) : null;
    },
    async put(rec) {
      mem.set(rec.code, structuredClone(rec));
    },
    async create(rec) {
      if (mem.has(rec.code)) return false;
      mem.set(rec.code, structuredClone(rec));
      return true;
    },
  };
}

let store: Store | null = null;
function getStore(): Store {
  if (!store) store = makeStore();
  return store;
}

// ---------- helpers ----------

const CODE_ALPHABET = '0123456789';
const CODE_RE = /^[0-9]{4}$/;
const MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

function randomCode(): string {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return s;
}

function replay(moves: string[]): Chess {
  const chess = new Chess();
  for (const m of moves) {
    chess.move({from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4]});
  }
  return chess;
}

function toPublic(rec: GameRecord): PublicState {
  const chess = replay(rec.moves);
  const last = rec.moves[rec.moves.length - 1];
  return {
    code: rec.code,
    fen: chess.fen(),
    version: rec.version,
    turn: chess.turn(),
    inCheck: chess.inCheck(),
    lastMove: last ? {from: last.slice(0, 2), to: last.slice(2, 4)} : null,
    opponentJoined: Boolean(rec.white && rec.black),
    result: rec.result,
  };
}

function colorOf(rec: GameRecord, playerId: unknown): Color | null {
  if (typeof playerId !== 'string' || !playerId) return null;
  if (rec.white === playerId) return 'w';
  if (rec.black === playerId) return 'b';
  return null;
}

function newId(): string {
  return crypto.randomUUID();
}

// ---------- request handling ----------

export interface ApiRequest {
  method: string;
  query: Record<string, string | undefined>;
  body: Record<string, unknown> | null;
}
export interface ApiResponse {
  status: number;
  body: unknown;
}

const err = (status: number, error: string): ApiResponse => ({status, body: {error}});

// Push the new state to both players, then answer the caller.
async function changed(rec: GameRecord): Promise<ApiResponse> {
  const state = toPublic(rec);
  await publish(rec.code, state);
  return {status: 200, body: {state}};
}

export async function handleGameRequest(req: ApiRequest): Promise<ApiResponse> {
  const db = getStore();

  if (req.method === 'GET') {
    const code = String(req.query.code ?? '');
    if (!CODE_RE.test(code)) return err(400, 'Invalid room code');
    const rec = await db.get(code);
    if (!rec) return err(404, 'Game not found');
    return {status: 200, body: {state: toPublic(rec), realtime: realtimeConfig()}};
  }

  if (req.method !== 'POST') return err(405, 'Method not allowed');
  const body = req.body ?? {};
  const action = body.action;

  if (action === 'create') {
    for (let attempt = 0; attempt < 10; attempt++) {
      const playerId = newId();
      const rec: GameRecord = {
        code: randomCode(),
        moves: [],
        version: 1,
        white: playerId,
        black: null,
        result: null,
        updatedAt: Date.now(),
      };
      if (await db.create(rec)) {
        return {status: 200, body: {playerId, color: 'w', state: toPublic(rec), store: db.kind}};
      }
    }
    return err(503, 'Could not allocate a room code');
  }

  const code = String(body.code ?? '');
  if (!CODE_RE.test(code)) return err(400, 'Invalid room code');
  const rec = await db.get(code);
  if (!rec) return err(404, 'Game not found');

  if (action === 'join') {
    const existing = colorOf(rec, body.playerId);
    if (existing) {
      return {status: 200, body: {playerId: body.playerId, color: existing, state: toPublic(rec)}};
    }
    if (rec.black) return err(409, 'Game is full');
    const playerId = newId();
    rec.black = playerId;
    rec.version++;
    rec.updatedAt = Date.now();
    await db.put(rec);
    const state = toPublic(rec);
    await publish(code, state);
    return {status: 200, body: {playerId, color: 'b', state}};
  }

  const color = colorOf(rec, body.playerId);
  if (!color) return err(403, 'Not a player in this game');

  if (action === 'move') {
    if (rec.result) return err(409, 'Game is over');
    if (!rec.white || !rec.black) return err(409, 'Waiting for opponent');
    if (body.version !== rec.version) return err(409, 'Out of date');
    const move = String(body.move ?? '');
    if (!MOVE_RE.test(move)) return err(400, 'Bad move format');
    const chess = replay(rec.moves);
    if (chess.turn() !== color) return err(409, 'Not your turn');
    try {
      chess.move({from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] ?? 'q'});
    } catch {
      return err(400, 'Illegal move');
    }
    const played = chess.history({verbose: true}).at(-1)!;
    rec.moves.push(played.from + played.to + (played.promotion ?? ''));
    if (chess.isCheckmate()) rec.result = {winner: color, reason: 'checkmate'};
    else if (chess.isStalemate()) rec.result = {winner: null, reason: 'stalemate'};
    else if (chess.isThreefoldRepetition()) rec.result = {winner: null, reason: 'repetition'};
    else if (chess.isInsufficientMaterial()) rec.result = {winner: null, reason: 'insufficient material'};
    else if (chess.isDraw()) rec.result = {winner: null, reason: '50-move rule'};
    rec.version++;
    rec.updatedAt = Date.now();
    await db.put(rec);
    return changed(rec);
  }

  // Pusher presence auth: only the two seated players may join the room channel.
  if (action === 'auth') {
    const socketId = String(body.socketId ?? '');
    if (body.channelName !== channelFor(code) || !/^\d+\.\d+$/.test(socketId)) return err(400, 'Bad channel');
    const auth = authorizePresence(socketId, channelFor(code), color);
    return auth ? {status: 200, body: auth} : err(503, 'Realtime disabled');
  }

  if (action === 'resign') {
    if (rec.result) return err(409, 'Game is over');
    rec.result = {winner: color === 'w' ? 'b' : 'w', reason: 'resignation'};
    rec.version++;
    rec.updatedAt = Date.now();
    await db.put(rec);
    return changed(rec);
  }

  return err(400, 'Unknown action');
}
