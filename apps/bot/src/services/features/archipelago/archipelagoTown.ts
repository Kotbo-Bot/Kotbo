/**
 * Où se posent les bâtiments d'un village et ses décors de fête. Chaque étape de la ville a son
 * plan, avec ses propres emplacements de fête : le sapin, les citrouilles et les lampions suivent
 * la ville qui grandit. Les couleurs et la neige viennent de l'ambiance de la mer.
 */

import { AMBER, CORAL, boat, house, type Sprite } from '@kotbo/shared/archipelago/sprites';
import { townStage, type SeaProgress } from './archipelagoEngine.js';
import type { Sea } from './archipelagoMap.js';
import { feastOn, type Feast, type TownLook } from './archipelagoPalette.js';
import { bats, christmasTree, garland, gift, hut, igloo, jetty, mill, pumpkin, stall, townHall } from './archipelagoTownSprites.js';

/** Ce qui change l'aspect d'une même mer au fil du temps. */
export type SeaScene = { /** Étape de la ville. */ stage: number; feast: Feast | null };

export const sceneOf = (sea: Sea, progress: SeaProgress, dayKey: string): SeaScene => ({ stage: townStage(sea, progress), feast: feastOn(dayKey) });

/** `clear` : rayon sans arbre autour du dessin. */
export type Landmark = { x: number; y: number; sprite: Sprite; scale: number; clear: number };

type BuildingKind = 'HUT' | 'HOUSE' | 'MILL' | 'STALL' | 'HALL';
type Spot = readonly [x: number, y: number];
type TownPlan = {
  /** `roof` : rang de la couleur de toit dans l'ambiance. */
  buildings: readonly { kind: BuildingKind; at: Spot; roof: number; scale?: number }[];
  /** Où se dresse la pièce maîtresse d'une fête. */
  square: Spot;
  /** Milieu du pied de chaque guirlande, et sa largeur. */
  garlands: readonly { at: Spot; width: number }[];
  harbor: 'NONE' | 'JETTY' | 'PORT';
};

/** Un village qui ne grandit pas. */
const HAMLET: TownPlan = {
  buildings: [
    { kind: 'HOUSE', at: [-40, -8], roof: 0 },
    { kind: 'HOUSE', at: [2, 8], roof: 1 },
    { kind: 'HOUSE', at: [38, -12], roof: 2 },
    { kind: 'HOUSE', at: [-4, -24], roof: 0, scale: 0.9 },
  ],
  square: [-22, 28],
  garlands: [{ at: [2, 40], width: 64 }],
  harbor: 'NONE',
};

/** Du campement au grand port. */
const TOWN: readonly TownPlan[] = [
  {
    buildings: [
      { kind: 'HUT', at: [-34, -6], roof: 0 },
      { kind: 'HUT', at: [4, -18], roof: 0 },
      { kind: 'HUT', at: [38, -6], roof: 0 },
    ],
    square: [2, 16],
    garlands: [{ at: [2, 30], width: 56 }],
    harbor: 'NONE',
  },
  {
    buildings: [
      { kind: 'HOUSE', at: [-42, -10], roof: 0 },
      { kind: 'HOUSE', at: [-6, -24], roof: 2 },
      { kind: 'HOUSE', at: [38, -12], roof: 1 },
      { kind: 'HUT', at: [-32, 15], roof: 0 },
    ],
    square: [6, 18],
    garlands: [{ at: [10, 34], width: 64 }],
    harbor: 'JETTY',
  },
  {
    buildings: [
      { kind: 'MILL', at: [-54, -6], roof: 2, scale: 1.05 },
      { kind: 'HOUSE', at: [-20, -20], roof: 0 },
      { kind: 'HOUSE', at: [14, -26], roof: 2 },
      { kind: 'HOUSE', at: [48, -10], roof: 1 },
      { kind: 'HOUSE', at: [-34, 13], roof: 2 },
      { kind: 'STALL', at: [32, 14], roof: 0, scale: 0.95 },
    ],
    square: [0, 20],
    garlands: [{ at: [-10, 38], width: 62 }],
    harbor: 'JETTY',
  },
  {
    buildings: [
      { kind: 'MILL', at: [-60, -4], roof: 2, scale: 1.05 },
      { kind: 'HOUSE', at: [-28, -28], roof: 2 },
      { kind: 'HOUSE', at: [44, -22], roof: 0 },
      { kind: 'HALL', at: [2, -8], roof: 0, scale: 1.1 },
      { kind: 'HOUSE', at: [62, -2], roof: 1 },
      { kind: 'HOUSE', at: [-38, 14], roof: 1 },
      { kind: 'STALL', at: [28, 18], roof: 0, scale: 0.9 },
      { kind: 'STALL', at: [56, 22], roof: 2, scale: 0.9 },
    ],
    square: [-6, 28],
    garlands: [{ at: [-26, 42], width: 60 }, { at: [36, 44], width: 60 }],
    harbor: 'PORT',
  },
];

const CLEAR: Record<BuildingKind, number> = { HUT: 26, HOUSE: 26, MILL: 26, STALL: 24, HALL: 40 };

function raise(kind: BuildingKind, roof: number, { roofs, finish, icy }: TownLook): Sprite {
  switch (kind) {
    case 'HUT': return icy ? igloo : hut(finish);
    case 'HOUSE': return house(roofs[roof], finish);
    case 'MILL': return mill(roofs[roof], finish);
    case 'STALL': return stall(roofs[roof], finish);
    case 'HALL': return townHall(roofs[roof], roofs[2], finish);
  }
}

/** La fête s'agrandit avec la ville. */
const FEASTS: Record<Feast, (plan: TownPlan, size: number) => Landmark[]> = {
  SUMMER: ({ garlands }) => garlands.map(({ at: [x, y], width }) => ({ x, y, sprite: garland(width), scale: 1, clear: width * 0.55 })),
  HALLOWEEN: ({ square: [x, y] }, size) => [
    { x, y: y - 16, sprite: bats, scale: 1, clear: 0 },
    { x, y, sprite: pumpkin, scale: 0.9 * size, clear: 16 },
    { x: x + 17, y: y + 7, sprite: pumpkin, scale: 0.65 * size, clear: 12 },
    { x: x - 16, y: y + 8, sprite: pumpkin, scale: 0.6 * size, clear: 12 },
  ],
  CHRISTMAS: ({ square: [x, y] }, size) => [
    { x, y, sprite: christmasTree, scale: 0.8 * size, clear: 26 },
    { x: x - 17, y: y + 5, sprite: gift, scale: 0.55, clear: 8 },
    { x: x + 16, y: y + 6, sprite: gift, scale: 0.48, clear: 8 },
  ],
};

/** Le bas de l'île en `x` : le dernier `y` où l'on marche encore, puis celui où commence l'eau. */
export type Shoreline = (x: number) => { grass: number; water: number };

const JETTY_SPOTS = [14, 6, 22, -2, 30, -10] as const;
/** Ce qu'un ponton avance dans l'eau. */
const JETTY_REACH = 14;

/** Le ponton part d'où la plage est la plus étroite, quelle que soit la forme de l'île. */
function harborLandmarks(harbor: TownPlan['harbor'], shore: Shoreline): Landmark[] {
  if (harbor === 'NONE') return [];
  const beach = (x: number) => shore(x).water - shore(x).grass;
  const x = JETTY_SPOTS.reduce<number>((best, spot) => (beach(spot) < beach(best) ? spot : best), JETTY_SPOTS[0]);
  const { grass, water } = shore(x);
  const wide = harbor === 'PORT';
  // Le ponton passe derrière les bateaux : son pied, en haut, est ce qui le range parmi les dessins.
  const pier = { x, y: grass, sprite: jetty(water - grass + JETTY_REACH, wide), scale: 1, clear: 18 };
  const moored = (side: number, colors: typeof CORAL): Landmark => {
    const berth = x + side * (wide ? 46 : 28);
    return { x: berth, y: Math.max(water, shore(berth).water) + JETTY_REACH, sprite: boat(colors), scale: 0.72, clear: 0 };
  };
  return [pier, moored(1, AMBER), ...(wide ? [moored(-1, CORAL)] : [])];
}

/** `stage` : l'étape de la ville, `null` pour un village qui ne grandit pas. */
export function villageLandmarks(stage: number | null, feast: Feast | null, look: TownLook, shore: Shoreline): Landmark[] {
  const plan = stage === null ? HAMLET : TOWN[Math.min(stage, TOWN.length - 1)];
  return [
    ...plan.buildings.map(({ kind, at: [x, y], roof, scale = 1 }) => ({ x, y, sprite: raise(kind, roof, look), scale, clear: CLEAR[kind] })),
    ...harborLandmarks(plan.harbor, shore),
    ...(feast ? FEASTS[feast](plan, 1 + (stage ?? 1) * 0.1) : []),
  ];
}
