import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {KeyboardEvent} from 'react';
import {useNavigate, useParams} from 'react-router-dom';
import {Chess} from 'chess.js';
import type {Square} from 'chess.js';
import {
  Button,
  ButtonRail,
  Page,
  TextColor,
  TextStyle,
  TextView,
  Toast,
} from '@wearables-ui-toolkit/mrbd';
import {ApiError, fetchGame, joinGame, loadSeat, normalizeCode, resignGame, saveSeat, sendMove} from './api';
import type {GameState, Seat} from './api';
import {Board} from './Board';
import {subscribeGame} from './realtime';

const POLL_MS = 1000;
const LIVE_POLL_MS = 15000;
// Keep the socket briefly while hidden so a short display sleep doesn't look like leaving.
const HIDDEN_DISCONNECT_MS = 30000;
// How long the opponent must be gone before we say so (rides out reloads and reconnects).
const LEFT_GRACE_MS = 3000;
const BACK_KEYS = new Set(['Escape', 'BrowserBack', 'GoBack']);
const EMPTY = new Set<string>();

function statusText(state: GameState | null, seat: Seat | null, error: string | null, away: boolean): string {
  if (error) return error;
  if (!state || !seat) return 'Connecting';
  const r = state.result;
  if (r) {
    if (!r.winner) return 'Draw';
    return r.winner === seat.color ? 'You win' : 'You lose';
  }
  if (!state.opponentJoined) return 'Waiting';
  if (away) return 'Away';
  if (state.turn === seat.color) return state.inCheck ? 'Check! Your move' : 'Your move';
  return 'Their move';
}

function focusFirstControl(root: HTMLElement | null) {
  root?.querySelector<HTMLElement>('button, [tabindex="0"]')?.focus({preventScroll: true});
}

export function GamePage() {
  const params = useParams();
  const code = normalizeCode(params.code ?? '');
  const navigate = useNavigate();
  const [seat, setSeat] = useState<Seat | null>(() => loadSeat(code));
  const [state, setState] = useState<GameState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState<Square>(() => (loadSeat(code)?.color === 'b' ? 'e7' : 'e2'));
  const [selected, setSelected] = useState<Square | null>(null);
  const [busy, setBusy] = useState(false);
  // null = unknown (no realtime, or our own connection is down).
  const [opponentOnline, setOpponentOnline] = useState<boolean | null>(null);
  const [opponentGone, setOpponentGone] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const busyRef = useRef(false);
  const joinStarted = useRef(false);
  const boardRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  // Stops polling and closes the socket; set by the sync effect below.
  const disconnectRef = useRef<() => void>(() => {});

  // Every way out of a room lands in the lobby.
  const leave = useCallback(() => {
    // Close the room connection now so the opponent sees us leave at once,
    // without waiting for the page transition to unmount this route.
    disconnectRef.current();
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate('/', {replace: true});
  }, [navigate]);

  // System Back (middle pinch on the glasses, Escape on a PC) always returns to the lobby,
  // whatever has focus and however this room was opened.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!BACK_KEYS.has(e.key) || e.repeat) return;
      e.preventDefault();
      e.stopPropagation();
      leave();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [leave]);

  // Opening /game/CODE without a seat joins as the second player.
  useEffect(() => {
    if (seat || joinStarted.current) return;
    joinStarted.current = true;
    joinGame(code)
      .then(r => {
        const s: Seat = {code, playerId: r.playerId, color: r.color};
        saveSeat(s);
        setSeat(s);
        setState(r.state);
        setCursor(r.color === 'b' ? 'e7' : 'e2');
      })
      .catch((e: Error) => setError(e.message));
  }, [code, seat]);

  // Live updates and presence arrive over Pusher; polling catches anything missed.
  // While the socket is live it only polls slowly, otherwise every second.
  const gameOver = Boolean(state?.result);
  useEffect(() => {
    if (!seat || gameOver) return;
    const other = seat.color === 'w' ? 'b' : 'w';
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closeTimer: ReturnType<typeof setTimeout> | undefined;
    let ctrl: AbortController | undefined;
    let stopped = true;
    let live = false;
    let unsubscribe: (() => void) | null = null;

    const apply = (next: GameState, strict: boolean) =>
      setState(prev => (!prev || next.version > prev.version || (!strict && next.version === prev.version) ? next : prev));

    const schedule = () => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(tick, live ? LIVE_POLL_MS : POLL_MS);
    };

    const closeSocket = () => {
      clearTimeout(closeTimer);
      unsubscribe?.();
      unsubscribe = null;
      live = false;
      setOpponentOnline(null);
    };

    async function tick() {
      ctrl?.abort();
      ctrl = new AbortController();
      try {
        const r = await fetchGame(code, ctrl.signal);
        if (!busyRef.current) apply(r.state, false);
        setError(null);
        if (r.realtime && !unsubscribe && !stopped && seat) {
          unsubscribe = subscribeGame(r.realtime, seat, {
            // A pushed state is always newer than what we hold, even mid-move.
            onState: s => apply(s, true),
            onPresence: online => setOpponentOnline(online.has(other)),
            onLive: isLive => {
              const wasLive = live;
              live = isLive;
              if (!isLive) setOpponentOnline(null);
              // Fetch once on (re)connect to catch updates sent while offline.
              if (isLive && !wasLive && !stopped) void tick();
              else if (!isLive && wasLive) schedule();
            },
          });
        }
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        setError(e instanceof ApiError && e.status === 404 ? 'Game not found' : 'Reconnecting');
      }
      schedule();
    }
    const start = () => {
      clearTimeout(closeTimer);
      stopped = false;
      void tick();
    };
    const pause = () => {
      stopped = true;
      clearTimeout(timer);
      ctrl?.abort();
      clearTimeout(closeTimer);
      closeTimer = setTimeout(closeSocket, HIDDEN_DISCONNECT_MS);
    };
    const onVisibility = () => (document.hidden ? pause() : start());
    const disconnect = () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stopped = true;
      clearTimeout(timer);
      ctrl?.abort();
      closeSocket();
    };
    disconnectRef.current = disconnect;

    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return disconnect;
  }, [code, seat, gameOver]);

  // The opponent counts as gone once they have been missing for a few seconds mid-game.
  const opponentMissing = Boolean(state?.opponentJoined && !state.result && opponentOnline === false);
  useEffect(() => {
    if (!opponentMissing) {
      setOpponentGone(false);
      return;
    }
    const t = setTimeout(() => setOpponentGone(true), LEFT_GRACE_MS);
    return () => clearTimeout(t);
  }, [opponentMissing]);

  // When they come back, say so and drop the waiting state.
  const wasGone = useRef(false);
  useEffect(() => {
    if (wasGone.current && !opponentGone) {
      setWaiting(false);
      if (opponentOnline && !gameOver) Toast.show('Opponent is back');
    }
    wasGone.current = opponentGone;
  }, [opponentGone, opponentOnline, gameOver]);

  const showLeftNotice = opponentGone && !waiting;

  // Focus follows what is on screen: the notice, the board, or the lobby action once the game ends.
  const loaded = Boolean(state && seat);
  useEffect(() => {
    if (showLeftNotice || gameOver) focusFirstControl(dockRef.current);
    else if (loaded) boardRef.current?.focus({preventScroll: true});
  }, [loaded, showLeftNotice, gameOver]);

  const chess = useMemo(() => new Chess(state?.fen), [state?.fen]);

  const myTurn = Boolean(
    state && seat && !state.result && state.opponentJoined && state.turn === seat.color && !busy,
  );

  const targets = useMemo(() => {
    if (!selected || !myTurn) return EMPTY;
    return new Set(chess.moves({square: selected, verbose: true}).map(m => m.to as string));
  }, [chess, selected, myTurn]);

  const makeMove = useCallback(
    async (from: Square, to: Square) => {
      if (!state || !seat) return;
      const local = new Chess(state.fen);
      const m = local.move({from, to, promotion: 'q'});
      const uci = m.from + m.to + (m.promotion ?? '');
      // Optimistic update; the server's answer replaces it.
      busyRef.current = true;
      setBusy(true);
      setSelected(null);
      setState({...state, fen: local.fen(), turn: local.turn(), inCheck: local.inCheck(), lastMove: {from, to}});
      try {
        const r = await sendMove(seat, state.version, uci);
        setState(r.state);
      } catch (e) {
        Toast.show((e as Error).message);
        try {
          setState((await fetchGame(code)).state);
        } catch {
          setState(state);
        }
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [state, seat, code],
  );

  const activate = useCallback(
    (sq: Square) => {
      if (!myTurn || !seat) return;
      if (selected && targets.has(sq)) {
        void makeMove(selected, sq);
        return;
      }
      const piece = chess.get(sq);
      if (piece && piece.color === seat.color) {
        setSelected(sq === selected ? null : sq);
        return;
      }
      setSelected(null);
    },
    [myTurn, seat, selected, targets, chess, makeMove],
  );

  // Resigning ends the game for both; the resigning player goes straight to the lobby.
  async function resign() {
    if (!seat) return;
    try {
      await resignGame(seat);
      leave();
    } catch (e) {
      Toast.show((e as Error).message);
    }
  }

  // Up from the action rail returns to the board.
  function onDockKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      boardRef.current?.focus({preventScroll: true});
    }
  }

  const status = statusText(state, seat, error, opponentGone);
  const colorName = seat ? (seat.color === 'w' ? 'White' : 'Black') : undefined;
  const playing = Boolean(state?.opponentJoined && !state.result);

  return (
    <Page headerText={`Room ${code}`} headerMetadata={colorName} enableSystemBarInset={false}>
      <div className="action-page-shell game-shell">
        <div className="game-body">
          <div className="board-wrap">
            <Board
              ref={boardRef}
              chess={chess}
              orientation={seat?.color ?? 'w'}
              cursor={cursor}
              selected={selected}
              targets={targets}
              lastMove={state?.lastMove ?? null}
              onCursorChange={setCursor}
              onActivate={activate}
              label={`Chess board, ${status}${state?.result ? ` by ${state.result.reason}` : ''}`}
            />
          </div>
          <div className="game-side" aria-live="polite">
            <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
              {showLeftNotice ? 'They left' : status}
            </TextView>
            {showLeftNotice && (
              <TextView as="p" textStyle={TextStyle.META1} textColor={TextColor.SECONDARY}>
                Wait, or go back to the lobby.
              </TextView>
            )}
            {state?.result && (
              <TextView as="p" textStyle={TextStyle.META1} textColor={TextColor.SECONDARY}>
                {`by ${state.result.reason}`}
              </TextView>
            )}
            {state && !state.opponentJoined && !state.result && (
              <>
                <TextView as="p" textStyle={TextStyle.META1} textColor={TextColor.SECONDARY}>
                  ROOM CODE
                </TextView>
                <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
                  {code}
                </TextView>
              </>
            )}
            {selected && (
              <TextView as="p" textStyle={TextStyle.META1} textColor={TextColor.SECONDARY}>
                {`${selected.toUpperCase()} selected`}
              </TextView>
            )}
          </div>
        </div>
        <div className="action-dock" ref={dockRef} onKeyDown={onDockKeyDown}>
          {showLeftNotice ? (
            <ButtonRail key="left">
              <Button title="Wait" onClick={() => setWaiting(true)} />
              <Button title="Lobby" onClick={leave} />
            </ButtonRail>
          ) : (
            <ButtonRail key="main">
              <Button title={playing ? 'Resign' : 'Back to lobby'} onClick={playing ? resign : leave} />
            </ButtonRail>
          )}
        </div>
      </div>
    </Page>
  );
}
