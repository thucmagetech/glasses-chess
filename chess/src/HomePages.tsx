import {useEffect, useRef, useState} from 'react';
import backspaceFilled from '@wearables-ui-toolkit/icons/svg/backspace__filled.svg';
import {useNavigate} from 'react-router-dom';
import {
  Button,
  ButtonGroup,
  ButtonRail,
  Page,
  Panel,
  ScrollView,
  TextStyle,
  TextView,
  Toast,
} from '@wearables-ui-toolkit/mrbd';
import {createGame, joinGame, loadSeat, normalizeCode, saveSeat} from './api';

export function HomePage() {
  const navigate = useNavigate();
  const creating = useRef(false);

  async function onNewGame() {
    if (creating.current) return;
    creating.current = true;
    try {
      const r = await createGame();
      saveSeat({code: r.state.code, playerId: r.playerId, color: r.color});
      navigate(`/game/${r.state.code}`);
    } catch (e) {
      Toast.show((e as Error).message);
    } finally {
      creating.current = false;
    }
  }

  return (
    <Page headerText="Chess" enableSystemBarInset={false}>
      <div className="action-page-shell">
        <ScrollView insetForHeader ariaLabel="About" tabIndex={0}>
          <Panel width="100%">
            <div className="content-inset">
              <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
                Play a friend live
              </TextView>
              <TextView as="p" textStyle={TextStyle.BODY2}>
                Start a game and share its 4-digit room code, or enter a friend's code to join.
              </TextView>
            </div>
          </Panel>
        </ScrollView>
        <div className="action-dock">
          <ButtonRail>
            <Button title="New game" onClick={onNewGame} />
            <Button title="Join game" onClick={() => navigate('/join')} />
          </ButtonRail>
        </div>
      </div>
    </Page>
  );
}

const KEY_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
];

export function JoinPage() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const joining = useRef(false);

  async function submit(full: string) {
    if (joining.current) return;
    joining.current = true;
    try {
      // A player returning to a room they left gets their own seat back.
      const r = await joinGame(full, loadSeat(full)?.playerId);
      saveSeat({code: full, playerId: r.playerId, color: r.color});
      navigate(`/game/${full}`, {replace: true});
    } catch (e) {
      Toast.show((e as Error).message);
      setCode('');
    } finally {
      joining.current = false;
    }
  }

  function press(digit: string) {
    if (joining.current || code.length >= 4) return;
    const next = normalizeCode(code + digit);
    setCode(next);
    if (next.length === 4) void submit(next);
  }

  function erase() {
    if (!joining.current) setCode(code.slice(0, -1));
  }

  function clear() {
    if (!joining.current) setCode('');
  }

  // A PC player can also type the digits.
  const latest = useRef({press, erase});
  latest.current = {press, erase};
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) latest.current.press(e.key);
      else if (e.key === 'Backspace') latest.current.erase();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const slots = [0, 1, 2, 3].map(i => code[i] ?? '');

  return (
    <Page headerText="Join game" enableSystemBarInset={false}>
      <div className="join-shell">
        <div className="code-slots" aria-live="polite" aria-label={`Room code ${code || 'empty'}`}>
          {slots.map((d, i) => (
            <div key={i} className={i === code.length ? 'code-slot code-slot-next' : 'code-slot'}>
              <TextView as="span" textStyle={TextStyle.BODY2_EMPHASIZED}>
                {d}
              </TextView>
            </div>
          ))}
        </div>
        <div className="keypad">
          {KEY_ROWS.map(row => (
            <ButtonGroup key={row.join('')} alignment="center">
              {row.map(d => (
                <Button key={d} title={d} alwaysShowText onClick={() => press(d)} />
              ))}
            </ButtonGroup>
          ))}
          <ButtonGroup alignment="center">
            <Button title="Clear" alwaysShowText onClick={clear} />
            <Button title="0" alwaysShowText onClick={() => press('0')} />
            <Button title="Delete" icon={backspaceFilled} onClick={erase} />
          </ButtonGroup>
        </div>
      </div>
    </Page>
  );
}
