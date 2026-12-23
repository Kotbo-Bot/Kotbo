/** Couleurs et petits décors de chaque ambiance de mer et de chaque fête. Aucune règle : elles sont dans `archipelagoMap`. */

import { AMBER, AZURE, CORAL, PLAIN_FINISH, charredTree, iceFloe, lavaRock, reef, snowyPine, type BuildingFinish, type Sprite, type TwoTone } from '@kotbo/shared/archipelago/sprites';
import type { SeaTheme } from './archipelagoMap.js';
import { autumnTree, deadTree, floatingLantern, gift, pumpkin } from './archipelagoTownSprites.js';

type Rgb = readonly [number, number, number];
const hex = (value: string): Rgb => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)) as unknown as Rgb;

type LandBand = 'mid' | 'shallow' | 'lagoon' | 'foam' | 'sand' | 'sandShade' | 'cliff' | 'grass' | 'meadow' | 'hillside' | 'hill';
export type LandColors = Record<LandBand, Rgb>;
const land = (colors: Record<LandBand, string>): LandColors =>
  Object.fromEntries(Object.entries(colors).map(([band, color]) => [band, hex(color)])) as LandColors;

/** Aspect des villages, à toutes leurs étapes. */
export type TownLook = { roofs: readonly [TwoTone, TwoTone, TwoTone]; finish: BuildingFinish; /** Les cabanes y sont des igloos. */ icy?: boolean };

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
  town: TownLook;
  /** Il neige sur l'image. */
  snowfall?: boolean;
};

export const SEA_PALETTES: Record<SeaTheme, SeaPalette> = {
  SUNNY: {
    sea: '#1c9fc9',
    land: land({ mid: '#35b8d8', shallow: '#66d3e0', lagoon: '#a0e9e4', foam: '#ffffff', sand: '#fbe3ab', sandShade: '#e3bd7c', cliff: '#c98f5c', grass: '#8fd16a', meadow: '#74c05a', hillside: '#5fa84c', hill: '#a5dd78' }),
    clouds: { shade: '#c9e3ef', body: '#e6f3f9', top: '#f8fcff', line: '#d5e8f2' },
    town: { roofs: [CORAL, AMBER, AZURE], finish: PLAIN_FINISH },
  },
  ICE: {
    sea: '#4f9fc8',
    land: land({ mid: '#6cb6d8', shallow: '#93cfe5', lagoon: '#c3e8f2', foam: '#ffffff', sand: '#dfeaf0', sandShade: '#b7cddb', cliff: '#86a3b9', grass: '#f4f9fc', meadow: '#e1edf4', hillside: '#aec7d7', hill: '#ffffff' }),
    clouds: { shade: '#bcd3e4', body: '#dbe9f3', top: '#eef6fb', line: '#c8dcea' },
    trees: [snowyPine, snowyPine],
    volcanoSlope: ['#eef5f9', '#c9dbe6'],
    ornament: iceFloe,
    town: { roofs: [AZURE, ['#6fa8c9', '#558bac'], ['#8f9fd0', '#7383b5']], finish: { walls: ['#f3f8fb', '#cfdfea'], snow: true }, icy: true },
  },
  MIST: {
    sea: '#5a929f',
    land: land({ mid: '#6da5ae', shallow: '#8dbdc2', lagoon: '#b3d5d4', foam: '#eef5f4', sand: '#dcd8c0', sandShade: '#b9b394', cliff: '#93866f', grass: '#93b78a', meadow: '#7ba577', hillside: '#668f66', hill: '#a6c59a' }),
    clouds: { shade: '#adc0c6', body: '#cddadd', top: '#e2eaeb', line: '#b9cacf' },
    haze: 'rgba(235, 243, 243, 0.3)',
    town: { roofs: [['#8a7f96', '#71667c'], ['#6f8a94', '#587079'], ['#7d9a86', '#65806e']], finish: { walls: ['#f0eee4', '#d3d0c2'], glow: true } },
  },
  CORAL: {
    sea: '#12a5a8',
    land: land({ mid: '#2fbdb8', shallow: '#63d6c8', lagoon: '#a5efdb', foam: '#ffffff', sand: '#ffd9c2', sandShade: '#eeb096', cliff: '#d98a72', grass: '#9fdc7a', meadow: '#7fcb69', hillside: '#63b058', hill: '#b6e88a' }),
    clouds: { shade: '#f0cdd4', body: '#fae5e8', top: '#fff7f6', line: '#f2d5da' },
    ornament: reef,
    town: { roofs: [['#ff8fa3', '#e2728a'], ['#ffb45e', '#e0964a'], ['#3fc0b4', '#2c9f96']], finish: { walls: ['#fff3ec', '#f0dacd'] } },
  },
  FIRE: {
    sea: '#41618c',
    land: land({ mid: '#53749b', shallow: '#7690ab', lagoon: '#a7b3b9', foam: '#f6dcc4', sand: '#8a7480', sandShade: '#6d5a68', cliff: '#54434f', grass: '#cf9558', meadow: '#ba7d49', hillside: '#8f5c3c', hill: '#e0ad6e' }),
    clouds: { shade: '#dcab9a', body: '#f2cdb8', top: '#fde6d4', line: '#ecc3ab' },
    trees: [charredTree, charredTree],
    volcanoSlope: ['#a2543f', '#86402f'],
    ornament: lavaRock,
    town: { roofs: [['#e0653a', '#b84a28'], ['#c98a3a', '#a56d2b'], ['#5b4a58', '#463845']], finish: { walls: ['#cbb8b3', '#a38f90'], glow: true } },
  },
};

export type Feast = 'SUMMER' | 'HALLOWEEN' | 'CHRISTMAS';
/** Premier et dernier jour de chaque fête, mois et jour. */
const FEAST_DAYS: Record<Feast, readonly [string, string]> = { SUMMER: ['06-21', '08-31'], HALLOWEEN: ['10-24', '11-02'], CHRISTMAS: ['12-15', '01-05'] };

/** La fête du jour, « 2026-12-24 », chez tout le monde à la même date. */
export function feastOn(dayKey: string): Feast | null {
  const day = dayKey.slice(5);
  const lasts = ([first, last]: readonly [string, string]) => (first <= last ? day >= first && day <= last : day >= first || day <= last);
  return (Object.keys(FEAST_DAYS) as Feast[]).find((feast) => lasts(FEAST_DAYS[feast])) ?? null;
}

const { grass, meadow, hill, hillside } = SEA_PALETTES.ICE.land;
/** Ce qu'une fête pose sur une ambiance, dont les couleurs restent. À Noël, la neige couvre toutes les îles. */
const FEAST_DRESSES: Record<Feast, (palette: SeaPalette) => SeaPalette> = {
  SUMMER: (palette) => ({ ...palette, ornament: floatingLantern }),
  HALLOWEEN: (palette) => ({ ...palette, ornament: pumpkin, trees: [autumnTree, deadTree], town: { ...palette.town, finish: { ...palette.town.finish, glow: true } } }),
  CHRISTMAS: (palette) => ({
    ...palette,
    ornament: gift,
    trees: [snowyPine, snowyPine],
    volcanoSlope: SEA_PALETTES.ICE.volcanoSlope,
    land: { ...palette.land, grass, meadow, hill, hillside },
    town: { ...palette.town, finish: { ...palette.town.finish, snow: true, glow: true } },
    snowfall: true,
  }),
};

export const paletteOf = (theme: SeaTheme, feast: Feast | null): SeaPalette => (feast ? FEAST_DRESSES[feast](SEA_PALETTES[theme]) : SEA_PALETTES[theme]);
