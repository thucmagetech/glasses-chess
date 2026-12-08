// Pushes game state to subscribers through Pusher Channels.
// Without the PUSHER_* env vars this is a no-op and clients fall back to polling.
import Pusher from 'pusher';

export interface RealtimeConfig {
  key: string;
  cluster: string;
}

const env = () => ({
  appId: process.env.PUSHER_APP_ID,
  key: process.env.PUSHER_KEY,
  secret: process.env.PUSHER_SECRET,
  cluster: process.env.PUSHER_CLUSTER,
});

let client: Pusher | null | undefined;
function getClient(): Pusher | null {
  if (client !== undefined) return client;
  const {appId, key, secret, cluster} = env();
  client = appId && key && secret && cluster ? new Pusher({appId, key, secret, cluster, useTLS: true}) : null;
  return client;
}

/** Public settings the browser needs to subscribe (never includes the secret). */
export function realtimeConfig(): RealtimeConfig | null {
  const {key, cluster} = env();
  return getClient() && key && cluster ? {key, cluster} : null;
}

// Presence channel: carries game state and tells each player who is online.
export const channelFor = (code: string) => `presence-game-${code}`;
// Plain channel used by app builds from before presence; kept so cached clients still get pushes.
const legacyChannelFor = (code: string) => `game-${code}`;

/** Awaited so the serverless function does not freeze before the push is sent. */
export async function publish(code: string, state: unknown): Promise<void> {
  const p = getClient();
  if (!p) return;
  try {
    await p.trigger([channelFor(code), legacyChannelFor(code)], 'state', state);
  } catch (e) {
    // Polling still delivers the update; never fail the move over a push error.
    console.error('pusher trigger failed', e);
  }
}

/** Signs a presence subscription. The member id is the seat color, never the secret player id. */
export function authorizePresence(socketId: string, channel: string, color: string) {
  const p = getClient();
  if (!p) return null;
  return p.authorizeChannel(socketId, channel, {user_id: color, user_info: {color}});
}
