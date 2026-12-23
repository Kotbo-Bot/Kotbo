import type { SKRSContext2D } from '@napi-rs/canvas';

/**
 * Barre d'XP « Sucre d'orge » de la carte de rang, en pixel art comme le bonnet
 * de Noël : bâton rayé, tas de neige posés dessus et brin de houx au bout de la
 * progression. Toutes les positions sont en cases, pas en pixels.
 */

export type CandyBarGeometry = { x: number; y: number; width: number; height: number; progress: number };

type PaintCell = (column: number, row: number, color: string) => void;

const ROWS = 11;
/** Retrait de chaque rangée aux deux bouts : l'arrondi de la capsule. */
const ROW_INSETS = [4, 2, 1, 1, 0, 0, 0, 1, 1, 2, 4];

const OUTLINE = '#1a0505';
const TRACK = { edge: '#30363d', shade: '#12161c', fill: '#1a1f27' };

// Une teinte par rangée intérieure, du reflet à l'ombre : le volume du bâton.
const WHITES = ['#ffffff', '#ffffff', '#ffffff', '#fbeff0', '#f6e3e5', '#f0d5d9', '#e3bdc4', '#cf9fa9', '#b98490'];
const REDS = ['#f87171', '#fca5a5', '#ef4444', '#e02d2d', '#d92323', '#c81e1e', '#b01818', '#941414', '#7a1010'];
/** Décalage des rayures par rangée intérieure : plus fort aux bords, elles semblent s'enrouler. */
const TWIST = [0, 2, 3, 4, 5, 6, 7, 8, 10];
const STRIPE_PERIOD = 26;

const SNOW = { top: '#ffffff', soft: '#dbe9f8', shade: '#a9c4e4' };
/** Hauteur de neige au-dessus et en dessous du bord haut, colonne par colonne. */
const SNOW_ABOVE = [0, 1, 2, 2, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 3, 3, 3, 2, 2, 1, 0];
const SNOW_BELOW = [1, 2, 2, 3, 4, 4, 3, 2, 2, 2, 2, 3, 5, 5, 4, 2, 2, 2, 2, 2, 1];
/** Écarts entre deux tas, en boucle : irréguliers pour ne pas faire motif. */
const SNOW_STEPS = [47, 38, 56];
const SNOW_MARGIN = 4;

const HOLLY = [
  '....oo.oo.......oo.oo....',
  '..ooGGoGGoo...ooGGoGGoo..',
  '.oGGGGGGGGGo.oGGGGGGGGGo.',
  'oGGLGGGGGGGGoGGGGGGGGLGGo',
  '.oGGLLGGGooooooGGGGLLGGo.',
  'oGGGGGLLorRRorRRoLLGGGGGo',
  '.oGGGGGGoRRRoRRRoGGGGGGo.',
  '..oGGoGGooRorRRooGGoGGo..',
  '...oo.oooooRRRRoooo.oo...',
  '..........oRRRRo.........',
  '...........oooo..........',
];
const HOLLY_PALETTE: Record<string, string> = { o: '#06220f', G: '#15803d', L: '#4ade80', r: '#fca5a5', R: '#dc2626' };
const HOLLY_WIDTH = HOLLY[0].length;

function paintCapsule(paint: PaintCell, columns: number, colorAt: (column: number, row: number, edge: boolean) => string): void {
  for (let row = 0; row < ROWS; row++) {
    const first = ROW_INSETS[row];
    const last = columns - 1 - first;
    // Les cases que la rangée voisine, plus courte, laisse à découvert.
    const outer = Math.max(first + 1, ROW_INSETS[row < ROWS / 2 ? row - 1 : row + 1] ?? columns);
    for (let column = first; column <= last; column++) {
      const edge = column < outer || column > columns - 1 - outer;
      paint(column, row, colorAt(column, row, edge));
    }
  }
}

function candyColor(column: number, row: number, edge: boolean): string {
  if (edge) return OUTLINE;
  const shade = row - 1;
  const stripe = (column + TWIST[shade]) % STRIPE_PERIOD;
  // Une large rayure rouge, puis un filet fin.
  const isRed = stripe < 11 || stripe === 16 || stripe === 17;
  return (isRed ? REDS : WHITES)[shade];
}

function paintSnow(paint: PaintCell, filledColumns: number): void {
  const pileWidth = SNOW_ABOVE.length;
  for (let start = SNOW_MARGIN, pile = 0; start + pileWidth < filledColumns - SNOW_MARGIN; pile++) {
    SNOW_ABOVE.forEach((above, index) => {
      const below = SNOW_BELOW[index];
      paint(start + index, -above - 1, OUTLINE);
      for (let row = -above; row < below; row++) {
        const fromBottom = below - 1 - row;
        const color = fromBottom === 0 ? SNOW.shade : fromBottom === 1 && below > 2 ? SNOW.soft : SNOW.top;
        paint(start + index, row, color);
      }
    });
    start += SNOW_STEPS[pile % SNOW_STEPS.length];
  }
}

function paintHolly(paint: PaintCell, columns: number, filledColumns: number): void {
  // Centré sur le bout de la progression, sans jamais sortir de la barre.
  const start = Math.max(0, Math.min(columns - HOLLY_WIDTH, filledColumns - Math.ceil(HOLLY_WIDTH / 2)));
  HOLLY.forEach((cells, row) => {
    [...cells].forEach((cell, index) => {
      const color = HOLLY_PALETTE[cell];
      if (color) paint(start + index, row, color);
    });
  });
}

export function drawCandyCaneBar(ctx: SKRSContext2D, bar: CandyBarGeometry): void {
  const cellSize = bar.height / ROWS;
  const columns = Math.floor(bar.width / cellSize);
  // Calé sur le pixel : une position à virgule rendrait les cases floues.
  const left = Math.ceil(bar.x);
  const paint: PaintCell = (column, row, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(left + column * cellSize, bar.y + row * cellSize, cellSize, cellSize);
  };

  paintCapsule(paint, columns, (_column, row, edge) => (edge ? TRACK.edge : row < 3 ? TRACK.shade : TRACK.fill));
  if (bar.progress <= 0) return;

  const filledColumns = Math.max(ROWS, Math.round(columns * bar.progress));
  paintCapsule(paint, filledColumns, candyColor);
  paintSnow(paint, filledColumns);
  paintHolly(paint, columns, filledColumns);
}
