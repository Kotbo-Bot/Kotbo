import type { PixelLayer } from './pixelArt';

/**
 * Père Noël en traîneau tiré par deux rennes, en pixel art (53 x 16).
 * SANTA_SLEIGH est la partie fixe ; SANTA_SLEIGH_FRAMES les deux images qui
 * alternent (pattes des rennes au galop, étincelles derrière le traîneau).
 */
export const SANTA_SLEIGH_PALETTE = {
  R: '#d32f2f',
  D: '#8e1b1b',
  W: '#f5f5f5',
  S: '#f2c9a0',
  K: '#212121',
  H: '#8d6e63',
  G: '#e0b030',
  B: '#8b5a2b',
  A: '#d7b27a',
  N: '#ff1744',
} as const;

export const SANTA_SLEIGH_SIZE = { width: 53, height: 16 } as const;

const SLEIGH = [
  '...........RRRW.....',
  '..........RRRR......',
  '..........WWWW......',
  '..........SKSS......',
  '..HHH.....WWWW......',
  '.HHHHH...RWWWR......',
  '.HHHHH..RRRRRRR...DD',
  'DDDDDDDDDDDDDDDDDDD.',
  'RRRRRRRRRRRRRRRRRRR.',
  'RGGGGGGGGGGGGGGGGGR.',
  '.RRRRRRRRRRRRRRRRR..',
  '..G...........G....G',
  '.GGGGGGGGGGGGGGGGGG.',
];

const LEAD_REINDEER = [
  '.........A.A',
  '.........AA.',
  '........BBB.',
  '........BKBN',
  '........BB..',
  '.BBBBBBBBB..',
  'BBBBBBBBBB..',
  '.BBBBBBBB...',
];

const REINDEER = LEAD_REINDEER.map((row) => row.replace('N', 'B'));

const REINDEER_X = [29, 41] as const;
const LEGS_Y = 12;

export const SANTA_SLEIGH: readonly PixelLayer[] = [
  { x: 6, y: 3, rows: SLEIGH },
  { x: 21, y: 9, rows: ['GGG..GGGG'] },
  { x: 39, y: 9, rows: ['GGG'] },
  { x: REINDEER_X[0], y: 4, rows: REINDEER },
  { x: REINDEER_X[1], y: 4, rows: LEAD_REINDEER },
];

function frame(legs: readonly string[], sparkles: readonly string[]): PixelLayer[] {
  return [...REINDEER_X.map((x) => ({ x, y: LEGS_Y, rows: legs })), { x: 0, y: 9, rows: sparkles }];
}

export const SANTA_SLEIGH_FRAMES: readonly (readonly PixelLayer[])[] = [
  frame(['.B..B..B..B.', 'B....B..B..B'], ['..A...', '......', 'A...G.', '......', '.G....']),
  frame(['..B.B..B.B..', '..B.B..B.B..'], ['......', '.G..A.', '......', '..A...', '......']),
];
