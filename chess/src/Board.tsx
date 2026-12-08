// Chess board grid. Arrow keys move the cursor; Enter or a click activates a square.
import {forwardRef, useRef} from 'react';
import type {KeyboardEvent, MouseEvent} from 'react';
import type {Chess, Square} from 'chess.js';
import type {Color} from './api';
import {Piece} from './Pieces';

const FILES = 'abcdefgh';

export function squareAt(row: number, col: number, orientation: Color): Square {
  // row/col are screen coordinates (0,0 = top-left)
  const file = orientation === 'w' ? col : 7 - col;
  const rank = orientation === 'w' ? 8 - row : row + 1;
  return `${FILES[file]}${rank}` as Square;
}

export function screenPos(sq: string, orientation: Color): [number, number] {
  const file = FILES.indexOf(sq[0]);
  const rank = Number(sq[1]);
  return orientation === 'w' ? [8 - rank, file] : [rank - 1, 7 - file];
}

interface Props {
  chess: Chess;
  orientation: Color;
  cursor: Square;
  selected: Square | null;
  targets: Set<string>;
  lastMove: {from: string; to: string} | null;
  onCursorChange(sq: Square): void;
  onActivate(sq: Square): void;
  label: string;
}

export const Board = forwardRef<HTMLDivElement, Props>(function Board(
  {chess, orientation, cursor, selected, targets, lastMove, onCursorChange, onActivate, label},
  ref,
) {
  const lastKeyActivation = useRef(0);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const [r, c] = screenPos(cursor, orientation);
    const delta: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const d = delta[e.key];
    if (d) {
      const nr = r + d[0];
      const nc = c + d[1];
      // Leaving the bottom edge hands focus back to the page (action rail).
      if (nr > 7) return;
      e.preventDefault();
      e.stopPropagation();
      if (nr < 0 || nc < 0 || nc > 7) return;
      onCursorChange(squareAt(nr, nc, orientation));
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      lastKeyActivation.current = performance.now();
      onActivate(cursor);
    }
  }

  function onBoardClick(e: MouseEvent<HTMLDivElement>) {
    // Activation without a square target (e.g. a select gesture) uses the cursor square.
    if (performance.now() - lastKeyActivation.current < 300) return;
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-square]');
    const sq = (target?.dataset.square as Square | undefined) ?? cursor;
    onCursorChange(sq);
    onActivate(sq);
  }

  const cells = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = squareAt(row, col, orientation);
      const piece = chess.get(sq);
      const dark = (row + col) % 2 === 1;
      const classes = ['sq', dark ? 'sq-dark' : 'sq-light'];
      if (lastMove && (lastMove.from === sq || lastMove.to === sq)) classes.push('sq-last');
      if (selected === sq) classes.push('sq-selected');
      if (targets.has(sq)) classes.push(piece ? 'sq-capture' : 'sq-target');
      if (cursor === sq) classes.push('sq-cursor');
      if (piece?.type === 'k' && piece.color === chess.turn() && chess.inCheck()) classes.push('sq-check');
      cells.push(
        <div key={sq} className={classes.join(' ')} data-square={sq} role="gridcell" aria-label={sq}>
          {piece && <Piece type={piece.type} color={piece.color} />}
        </div>,
      );
    }
  }

  return (
    <div
      ref={ref}
      className="board"
      role="grid"
      tabIndex={0}
      aria-label={label}
      aria-activedescendant={undefined}
      onKeyDown={onKeyDown}
      onClick={onBoardClick}>
      {cells}
    </div>
  );
});
