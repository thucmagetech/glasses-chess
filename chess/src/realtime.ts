// Live game updates and opponent presence over Pusher.
// pusher-js is loaded only when the server enables realtime.
import {authorizeRealtime} from './api';
import type {Color, GameState, RealtimeConfig, Seat} from './api';

export interface LiveHandlers {
  onState(state: GameState): void;
  /** true once the socket is connected and subscribed; false when it drops. */
  onLive(live: boolean): void;
  /** Which seats currently have the room open. */
  onPresence(online: Set<Color>): void;
}

/** Subscribes to a room. Returns a function that closes the socket. */
export function subscribeGame(cfg: RealtimeConfig, seat: Seat, h: LiveHandlers): () => void {
  let closed = false;
  let close = () => {};

  void import('pusher-js')
    .then(({default: Pusher}) => {
      if (closed) return;
      const pusher = new Pusher(cfg.key, {
        cluster: cfg.cluster,
        channelAuthorization: {
          customHandler: ({socketId, channelName}, done) => {
            authorizeRealtime(seat, socketId, channelName).then(
              data => done(null, data),
              (e: Error) => done(e, null),
            );
          },
        },
      });
      const channel = pusher.subscribe(`presence-game-${seat.code}`);
      const online = new Set<Color>();
      const report = () => h.onPresence(new Set(online));

      channel.bind('state', (s: GameState) => h.onState(s));
      channel.bind('pusher:subscription_succeeded', (members: {each(cb: (m: {id: string}) => void): void}) => {
        online.clear();
        members.each(m => online.add(m.id as Color));
        report();
        h.onLive(true);
      });
      channel.bind('pusher:member_added', (m: {id: string}) => {
        online.add(m.id as Color);
        report();
      });
      channel.bind('pusher:member_removed', (m: {id: string}) => {
        online.delete(m.id as Color);
        report();
      });
      pusher.connection.bind('state_change', ({current}: {current: string}) => {
        if (current !== 'connected') h.onLive(false);
        else if (channel.subscribed) h.onLive(true);
      });
      close = () => pusher.disconnect();
    })
    .catch(() => h.onLive(false));

  return () => {
    closed = true;
    h.onLive(false);
    close();
  };
}
