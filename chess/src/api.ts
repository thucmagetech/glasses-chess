// Client for the /api/game sync server.
export type Color = 'w' | 'b';

export interface GameState {
  code: string;
  fen: string;
  version: number;
  turn: Color;
  inCheck: boolean;
  lastMove: {from: string; to: string} | null;
  opponentJoined: boolean;
  result: {winner: Color | null; reason: string} | null;
}

export interface RealtimeConfig {
  key: string;
  cluster: string;
}

export interface Seat {
  code: string;
  playerId: string;
  color: Color;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(init: RequestInit & {query?: string}): Promise<T> {
  const res = await fetch(`/api/game${init.query ?? ''}`, {
    ...init,
    headers: {'Content-Type': 'application/json'},
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status);
  return data as T;
}

const post = <T>(body: object, signal?: AbortSignal) =>
  call<T>({method: 'POST', body: JSON.stringify(body), signal});

export function createGame() {
  return post<{playerId: string; color: Color; state: GameState}>({action: 'create'});
}

export function joinGame(code: string, playerId?: string) {
  return post<{playerId: string; color: Color; state: GameState}>({action: 'join', code, playerId});
}

export function fetchGame(code: string, signal?: AbortSignal) {
  return call<{state: GameState; realtime?: RealtimeConfig | null}>({method: 'GET', query: `?code=${encodeURIComponent(code)}`, signal});
}

export function sendMove(seat: Seat, version: number, move: string) {
  return post<{state: GameState}>({action: 'move', code: seat.code, playerId: seat.playerId, version, move});
}

/** Signs this player's subscription to the room's presence channel. */
export function authorizeRealtime(seat: Seat, socketId: string, channelName: string) {
  return post<{auth: string; channel_data?: string}>({
    action: 'auth',
    code: seat.code,
    playerId: seat.playerId,
    socketId,
    channelName,
  });
}

export function resignGame(seat: Seat) {
  return post<{state: GameState}>({action: 'resign', code: seat.code, playerId: seat.playerId});
}

// ---- seat persistence (so a reload keeps your side) ----

const seatKey = (code: string) => `chess-seat:${code}`;

export function loadSeat(code: string): Seat | null {
  try {
    const raw = sessionStorage.getItem(seatKey(code));
    return raw ? (JSON.parse(raw) as Seat) : null;
  } catch {
    return null;
  }
}

export function saveSeat(seat: Seat) {
  try {
    sessionStorage.setItem(seatKey(seat.code), JSON.stringify(seat));
  } catch {
    // storage unavailable; seat lives only for this page
  }
}

export function normalizeCode(text: string): string {
  return text.replace(/[^0-9]/g, '').slice(0, 4);
}
