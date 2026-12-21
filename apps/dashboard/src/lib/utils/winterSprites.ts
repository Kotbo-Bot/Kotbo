import type { PixelLayer } from './pixelArt';

/** Petits sprites de l'habillage d'hiver, en pixel art (voir pixelRuns). */
export interface SpriteData {
  width: number;
  height: number;
  layers: readonly PixelLayer[];
  frames?: readonly (readonly PixelLayer[])[];
}

/** Paquet cadeau qui tombe du traîneau : X le papier, Y le ruban. */
export const GIFT = {
  width: 7,
  height: 7,
  layers: [
    {
      x: 0,
      y: 0,
      rows: ['..Y.Y..', '...Y...', 'XXXYXXX', 'XXXYXXX', 'YYYYYYY', 'XXXYXXX', 'XXXYXXX'],
    },
  ],
} as const satisfies SpriteData;

export const GIFT_PALETTES = [
  { X: '#2e7d32', Y: '#e0b030' },
  { X: '#1565c0', Y: '#f5f5f5' },
  { X: '#c62828', Y: '#e0b030' },
  { X: '#6a1b9a', Y: '#e0b030' },
] as const;

/**
 * Longue traînée d'étoiles de Noël, posée juste derrière le traîneau et à la
 * même hauteur que lui (16 lignes). Couleurs de SANTA_SLEIGH_PALETTE.
 */
export const STAR_TRAIL = {
  width: 24,
  height: 16,
  layers: [],
  frames: [
    [
      {
        x: 0,
        y: 8,
        rows: [
          '......A.........G.......',
          '..G.........W......A....',
          '.........A.......G....W.',
          '....W..........A........',
          '..........G.........A...',
          '.A.....W.........W......',
          '...........A........G...',
        ],
      },
    ],
    [
      {
        x: 0,
        y: 8,
        rows: [
          '...G.........A.......W..',
          '.......A..........G.....',
          '.W..........G.........A.',
          '.........G.......W......',
          '...A..............G....W',
          '..........A....G........',
          '.....G..........A.......',
        ],
      },
    ],
  ],
} as const satisfies SpriteData;

/** Gerbe de feu d'artifice : C la couleur de la gerbe, W son cœur. */
export const FIREWORK = {
  width: 15,
  height: 15,
  layers: [
    {
      x: 0,
      y: 0,
      rows: [
        '.......C.......',
        '..C....C....C..',
        '...C.......C...',
        '....C..C..C....',
        '.......W.......',
        '..C..W...W..C..',
        '...............',
        'CC.CW..W..WC.CC',
        '...............',
        '..C..W...W..C..',
        '.......W.......',
        '....C..C..C....',
        '...C.......C...',
        '..C....C....C..',
        '.......C.......',
      ],
    },
  ],
} as const satisfies SpriteData;

export const FIREWORK_PALETTES = ['#ff5252', '#ffd740', '#69f0ae', '#40c4ff', '#e040fb'].map((C) => ({ C, W: '#fff8e1' }));

/**
 * Renne perdu de la page introuvable, en hiver : le renne (collier, clochette,
 * nez rouge), le tas de neige sous ses sabots et le point d'interrogation
 * au-dessus de sa tête, animés séparément.
 */
export const LOST_REINDEER_PALETTE = {
  B: '#8b5a2b',
  L: '#c79a6b',
  A: '#d7b27a',
  K: '#212121',
  N: '#ff1744',
  R: '#c62828',
  G: '#e0b030',
  W: '#ffffff',
  S: '#b9cddb',
} as const;

export const LOST_REINDEER = {
  width: 22,
  height: 16,
  layers: [
    {
      x: 0,
      y: 0,
      rows: [
        '..............A...A...',
        '..............AA.AA...',
        '...............AAA....',
        '...............BBB....',
        '..............BBBBB...',
        '..............BBKBBBN.',
        '..............BBBBBB..',
        '..............RRRR....',
        '.BBBBBBBBBBBBBBBGB....',
        'BBBBBBBBBBBBBBBBBB....',
        'BBBBBBLLLLLLLBBBBB....',
        '.BBBBBLLLLLLLBBBB.....',
        '..BB..........BB......',
        '..BB..........BB......',
        '..BB..........BB......',
        '..KK..........KK......',
      ],
    },
  ],
} as const satisfies SpriteData;

export const SNOW_MOUND = {
  width: 30,
  height: 3,
  layers: [
    {
      x: 0,
      y: 0,
      rows: ['....SSSSSSSSSSSSSSSSSSSSSS....', '..SSWWWWWWWWWWWWWWWWWWWWWWSS..', 'SSWWWWWWWWWWWWWWWWWWWWWWWWWWSS'],
    },
  ],
} as const satisfies SpriteData;

export const QUESTION_MARK = {
  width: 5,
  height: 7,
  layers: [{ x: 0, y: 0, rows: ['.RRR.', 'R...R', '....R', '...R.', '..R..', '.....', '..R..'] }],
} as const satisfies SpriteData;
