/** Couleurs et petits décors de chaque ambiance de mer. Aucune règle : elles sont dans `archipelagoMap`. */

import { charredTree, iceFloe, lavaRock, reef, snowyPine, type Sprite, type TwoTone } from '@kotbo/shared/archipelago/sprites';
import type { SeaTheme } from './archipelagoMap.js';

type Rgb = readonly [number, number, number];
const hex = (value: string): Rgb => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)) as unknown as Rgb;

type LandBand = 'mid' | 'shallow' | 'lagoon' | 'foam' | 'sand' | 'sandShade' | 'cliff' | 'grass' | 'meadow' | 'hillside' | 'hill';
export type LandColors = Record<LandBand, Rgb>;
const land = (colors: Record<LandBand, string>): LandColors =>
  Object.fromEntries(Object.entries(colors).map(([band, color]) => [band, hex(color)])) as LandColors;

export type SeaPalette = {
  sea: string;
  land: LandColors;
  /** Du dessous au dessus de la nappe, puis le trait des volutes. */
  clouds: { shade: string; body: string; top: string; line: string };
  /** Remplace les arbres de toutes les îles. */
  trees?: readonly [Sprite, Sprite];
  /** Flancs du volcan, verts sinon. */
  volcanoSlope?: TwoTone;
  /** Posé çà et là sur l'eau calme. */
  ornament?: Sprite;
  /** Voile translucide sur la mer découverte. */
  haze?: string;
};

export const SEA_PALETTES: Record<SeaTheme, SeaPalette> = {
  SUNNY: {
    sea: '#1c9fc9',
    land: land({ mid: '#35b8d8', shallow: '#66d3e0', lagoon: '#a0e9e4', foam: '#ffffff', sand: '#fbe3ab', sandShade: '#e3bd7c', cliff: '#c98f5c', grass: '#8fd16a', meadow: '#74c05a', hillside: '#5fa84c', hill: '#a5dd78' }),
    clouds: { shade: '#c9e3ef', body: '#e6f3f9', top: '#f8fcff', line: '#d5e8f2' },
  },
  ICE: {
    sea: '#4f9fc8',
    land: land({ mid: '#6cb6d8', shallow: '#93cfe5', lagoon: '#c3e8f2', foam: '#ffffff', sand: '#dfeaf0', sandShade: '#b7cddb', cliff: '#86a3b9', grass: '#f4f9fc', meadow: '#e1edf4', hillside: '#aec7d7', hill: '#ffffff' }),
    clouds: { shade: '#bcd3e4', body: '#dbe9f3', top: '#eef6fb', line: '#c8dcea' },
    trees: [snowyPine, snowyPine],
    volcanoSlope: ['#eef5f9', '#c9dbe6'],
    ornament: iceFloe,
  },
  MIST: {
    sea: '#5a929f',
    land: land({ mid: '#6da5ae', shallow: '#8dbdc2', lagoon: '#b3d5d4', foam: '#eef5f4', sand: '#dcd8c0', sandShade: '#b9b394', cliff: '#93866f', grass: '#93b78a', meadow: '#7ba577', hillside: '#668f66', hill: '#a6c59a' }),
    clouds: { shade: '#adc0c6', body: '#cddadd', top: '#e2eaeb', line: '#b9cacf' },
    haze: 'rgba(235, 243, 243, 0.3)',
  },
  CORAL: {
    sea: '#12a5a8',
    land: land({ mid: '#2fbdb8', shallow: '#63d6c8', lagoon: '#a5efdb', foam: '#ffffff', sand: '#ffd9c2', sandShade: '#eeb096', cliff: '#d98a72', grass: '#9fdc7a', meadow: '#7fcb69', hillside: '#63b058', hill: '#b6e88a' }),
    clouds: { shade: '#f0cdd4', body: '#fae5e8', top: '#fff7f6', line: '#f2d5da' },
    ornament: reef,
  },
  FIRE: {
    sea: '#41618c',
    land: land({ mid: '#53749b', shallow: '#7690ab', lagoon: '#a7b3b9', foam: '#f6dcc4', sand: '#8a7480', sandShade: '#6d5a68', cliff: '#54434f', grass: '#cf9558', meadow: '#ba7d49', hillside: '#8f5c3c', hill: '#e0ad6e' }),
    clouds: { shade: '#dcab9a', body: '#f2cdb8', top: '#fde6d4', line: '#ecc3ab' },
    trees: [charredTree, charredTree],
    volcanoSlope: ['#a2543f', '#86402f'],
    ornament: lavaRock,
  },
};
