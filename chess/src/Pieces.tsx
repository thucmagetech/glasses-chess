// Simple vector chess pieces (45x45 viewBox).
// White pieces are filled; black pieces are outlined in the accent colour,
// because black renders as transparent on the additive glasses display.
import type {Color} from './api';

const BASE = 'M11 33h23v4H11z';

const PATHS: Record<string, string> = {
  p: 'M22.5 9a5 5 0 0 0-3.2 8.8C16.6 19.4 15 22.6 15 26h4.5c-.5 3-2.5 5.3-5.5 7h17c-3-1.7-5-4-5.5-7H30c0-3.4-1.6-6.6-4.3-8.2A5 5 0 0 0 22.5 9z' + BASE,
  r: 'M12 9h4v3h4V9h5v3h4V9h4v6H12zM14.5 16h16l-1.5 16h-13z' + BASE,
  n: 'M14 33c0-3 1-5.3 2-6.5 2.5-2.5 4.5-5.5 5-8.5-1 1.5-2.5 2.5-4 2.5l-4 3c-1.5.5-3-.5-3-2 0-3.5 3-7.5 6.5-10L16 8l3 1 1-3c4 1 7 4 9 7 3 5 4 11 4 17v3z' + BASE,
  b: 'M25 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0zM22.5 11c-4.5 3.5-7 7.5-7 11.5 0 3 1.8 5 3.5 6h7c1.7-1 3.5-3 3.5-6 0-4-2.5-8-7-11.5zM17 30h11l1.5 3h-14z' + BASE,
  q: 'M9 14l4.5 15h18L36 14l-7 8-2.5-12-4 11-4-11L16 22zM13 30h19l1 3H12z' + BASE,
  k: 'M21 6h3v3h3v3h-3v4h-3v-4h-3V9h3zM12 31c-2-6 1-12 6-14l4.5 3 4.5-3c5 2 8 8 6 14z' + BASE,
};

export function Piece({type, color}: {type: string; color: Color}) {
  return (
    <svg className={`piece piece-${color}`} viewBox="0 0 45 45" aria-hidden="true">
      <path d={PATHS[type]} />
    </svg>
  );
}
