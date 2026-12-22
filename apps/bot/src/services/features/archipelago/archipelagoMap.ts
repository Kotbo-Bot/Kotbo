/**
 * La mer de L'Archipel : une carte hexagonale entièrement déduite d'une graine.
 *
 * Seule la graine et la taille se conservent ; la carte se recalcule. Les îles sont posées
 * assez loin les unes des autres pour qu'un chenal passe toujours entre elles : la mer est
 * navigable de bout en bout par construction. Ce module ne sait rien des joueurs.
 */

import type { ArchipelagoSeaSize } from '@kotbo/shared';
import { SeededRng } from '../../../utils/seededRng.js';

export type SeaSize = ArchipelagoSeaSize;
export type IslandType = 'VILLAGE' | 'LIGHTHOUSE' | 'FOREST' | 'RUINS' | 'VOLCANO' | 'TREASURE';
export type SeaCellKind = 'CALM' | 'CURRENT' | 'STORM' | 'WRECK';

export type Island = {
  id: number;
  type: IslandType;
  name: string;
  center: string;
  cells: string[];
};

/** `islandId` : l'île dont c'est la terre, `null` en mer. Une terre est toujours `CALM`. */
export type SeaCell = { islandId: number | null; kind: SeaCellKind };

export type Sea = {
  seed: number;
  size: SeaSize;
  name: string;
  start: string;
  cells: Map<string, SeaCell>;
  islands: Island[];
  /** Repaires des krakens : le centre des sept cases que chacun barre. */
  lairs: string[];
};

/**
 * Rayon de la mer, en cases. Calibré par `archipelagoSim` pour deux à trois semaines avec
 * environ 5, 12 et 25 joueurs présents six jours sur dix.
 */
export const SEA_RADIUS: Record<SeaSize, number> = { SMALL: 17, MEDIUM: 26, LARGE: 38 };

/** Distance minimale entre deux centres : deux îles de rayon 1 laissent deux cases de mer. */
const ISLAND_SPACING = 5;
/** Cases de mer par île visée : l'archipel garde la même densité à toutes les tailles. */
const CELLS_PER_ISLAND = 34;
const ISLAND_TRIES = 4000;
const OPEN_TRIES = 100;
/** Le premier village se pose à cette distance du départ, et aucune île plus près : visible en un ou deux coups. */
const HOME_DISTANCE = 4;
const TYPE_SHARE: Record<IslandType, number> = { VILLAGE: 0.2, LIGHTHOUSE: 0.12, TREASURE: 0.1, VOLCANO: 0.1, RUINS: 0.2, FOREST: 0.28 };
/** Types à répartir sur toute la carte plutôt qu'au hasard : personne ne doit en être loin. */
const SPREAD_TYPES: readonly IslandType[] = ['VILLAGE', 'LIGHTHOUSE'];
const CELLS_PER_STORM = 55;
const STORM_LENGTH = { min: 2, max: 5 };
const CELLS_PER_CURRENT = 60;
const CURRENT_LENGTH = { min: 2, max: 4 };
const CELLS_PER_WRECK = 45;
/** Cases barrées autour du repaire. L'anneau suivant reste en eau : la zone se contourne toujours. */
const LAIR_RADIUS = 1;
/** Part du rayon de la mer à parcourir avant de pouvoir croiser le kraken. */
const LAIR_DEPTH = 0.5;
/** Krakens d'une mer. */
const LAIR_COUNT: Record<SeaSize, number> = { SMALL: 1, MEDIUM: 2, LARGE: 3 };
/** Écart entre deux krakens, pour que deux équipages ne se marchent pas dessus. */
const LAIR_SPACING = 12;
const LAIR_SALT = 0x6b72616b;

const DIRECTIONS = [[0, -1], [1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0]] as const;
export const DIRECTION_COUNT = DIRECTIONS.length;

const NAME_STARTS = ['Av', 'Bel', 'Cor', 'Dal', 'El', 'Fa', 'Gal', 'Hel', 'Is', 'Kor', 'Lu', 'Mar', 'Nor', 'Or', 'Pel', 'Sal', 'Ta', 'Ver', 'Ys', 'Zel'];
const NAME_MIDDLES = ['a', 'e', 'i', 'o', 'ara', 'ela', 'ori', 'ani', 'eva', 'ilo'];
const NAME_ENDS = ['lis', 'ra', 'ndor', 'via', 'mar', 'nne', 'ros', 'th', 'zur', 'lia'];

/** Toutes les mers partagent les mêmes coordonnées : le cache reste borné par la plus grande. */
const neighborCache = new Map<string, readonly string[]>();

export function cellKey(q: number, r: number): string {
  return `${q},${r}`;
}

export function parseCell(key: string): { q: number; r: number } {
  const [q, r] = key.split(',').map(Number);
  return { q, r };
}

/** Voisines dans l'ordre des boutons : 1 en haut à gauche, puis dans le sens horaire. */
export function neighbors(key: string): readonly string[] {
  const known = neighborCache.get(key);
  if (known) return known;
  const { q, r } = parseCell(key);
  const around = DIRECTIONS.map(([dq, dr]) => cellKey(q + dq, r + dr));
  neighborCache.set(key, around);
  return around;
}

export function hexDistance(from: string, to: string): number {
  const a = parseCell(from);
  const b = parseCell(to);
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

export function cellsWithin(center: string, radius: number): string[] {
  const { q, r } = parseCell(center);
  const cells: string[] = [];
  for (let dq = -radius; dq <= radius; dq++) {
    for (let dr = Math.max(-radius, -dq - radius); dr <= Math.min(radius, -dq + radius); dr++) {
      cells.push(cellKey(q + dq, r + dr));
    }
  }
  return cells;
}

function rollName(rng: SeededRng, taken: Set<string>): string {
  for (;;) {
    const name = rng.pick(NAME_STARTS) + rng.pick(NAME_MIDDLES) + rng.pick(NAME_ENDS);
    if (taken.has(name)) continue;
    taken.add(name);
    return name;
  }
}

function placeCenters(rng: SeededRng, start: string, radius: number, total: number): string[] {
  const home = rng.pick(cellsWithin(start, HOME_DISTANCE).filter((key) => hexDistance(start, key) === HOME_DISTANCE));
  const centers = [home];
  const candidates = cellsWithin(start, radius - 2);
  const target = Math.round(total / CELLS_PER_ISLAND);
  for (let tries = 0; tries < ISLAND_TRIES && centers.length < target; tries++) {
    const center = rng.pick(candidates);
    if (hexDistance(start, center) < HOME_DISTANCE) continue;
    if (centers.every((other) => hexDistance(other, center) >= ISLAND_SPACING)) centers.push(center);
  }
  return centers;
}

/** Donne un type à chaque centre. Le premier, voisin du départ, est toujours un village. */
function assignTypes(rng: SeededRng, centers: string[]): IslandType[] {
  const types = new Map<string, IslandType>([[centers[0], 'VILLAGE']]);
  const free = () => centers.filter((center) => !types.has(center));
  for (const type of Object.keys(TYPE_SHARE) as IslandType[]) {
    const quota = Math.max(1, Math.round(centers.length * TYPE_SHARE[type]));
    for (let placed = type === 'VILLAGE' ? 1 : 0; placed < quota && free().length > 0; placed++) {
      const same = centers.filter((center) => types.get(center) === type);
      const spread = SPREAD_TYPES.includes(type) && same.length > 0;
      const gap = (center: string) => Math.min(...same.map((other) => hexDistance(other, center)));
      const center = spread ? free().reduce((best, key) => (gap(key) > gap(best) ? key : best)) : rng.pick(free());
      types.set(center, type);
    }
  }
  return centers.map((center) => types.get(center) ?? 'FOREST');
}

/** Tire une case qui convient. La mer est presque vide : quelques essais suffisent. */
function pickOpen(rng: SeededRng, keys: string[], open: (key: string) => boolean): string | undefined {
  for (let tries = 0; tries < OPEN_TRIES; tries++) {
    const key = rng.pick(keys);
    if (open(key)) return key;
  }
  return undefined;
}

/** Traîne un événement de mer sur quelques cases voisines, sans jamais mordre sur une terre. */
function scatterTrail(rng: SeededRng, sea: Sea, kind: SeaCellKind, count: number, length: { min: number; max: number }): void {
  const keys = [...sea.cells.keys()];
  const open = (key: string) => {
    const cell = sea.cells.get(key);
    return cell?.islandId === null && cell.kind === 'CALM' && hexDistance(sea.start, key) > 1;
  };
  for (let placed = 0; placed < count; placed++) {
    let key: string | undefined = pickOpen(rng, keys, open);
    const steps = length.min + rng.int(length.max - length.min + 1);
    for (let step = 0; step < steps && key; step++) {
      sea.cells.get(key)!.kind = kind;
      const next = neighbors(key).filter(open);
      key = next.length > 0 ? rng.pick(next) : undefined;
    }
  }
}

/** Tirés à part, pour ne changer la carte d'aucune graine. Leur zone redevient calme : rien ne s'y perd. */
function placeLairs(sea: Sea): string[] {
  const isWater = (key: string) => sea.cells.get(key)?.islandId === null;
  let spots = [...sea.cells.keys()].filter((key) => (
    hexDistance(sea.start, key) >= SEA_RADIUS[sea.size] * LAIR_DEPTH && cellsWithin(key, LAIR_RADIUS + 1).every(isWater)
  ));
  const rng = new SeededRng(sea.seed ^ LAIR_SALT);
  const lairs: string[] = [];
  while (lairs.length < LAIR_COUNT[sea.size] && spots.length > 0) {
    const lair = rng.pick(spots);
    lairs.push(lair);
    for (const key of lairCells(lair)) sea.cells.get(key)!.kind = 'CALM';
    spots = spots.filter((key) => hexDistance(key, lair) >= LAIR_SPACING);
  }
  return lairs;
}

/** Les cases que barre le kraken de ce repaire. */
export function lairCells(lair: string): string[] {
  return cellsWithin(lair, LAIR_RADIUS);
}

export function generateSea(seed: number, size: SeaSize): Sea {
  const rng = new SeededRng(seed);
  const start = cellKey(0, 0);
  const names = new Set<string>();
  const keys = cellsWithin(start, SEA_RADIUS[size]);
  const sea: Sea = {
    seed,
    size,
    name: rollName(rng, names),
    start,
    cells: new Map(keys.map((key) => [key, { islandId: null, kind: 'CALM' }])),
    islands: [],
    lairs: [],
  };

  const centers = placeCenters(rng, start, SEA_RADIUS[size], keys.length);
  const types = assignTypes(rng, centers);
  sea.islands = centers.map((center, id) => ({
    id,
    type: types[id],
    name: rollName(rng, names),
    center,
    cells: cellsWithin(center, types[id] === 'TREASURE' ? 0 : 1),
  }));
  for (const island of sea.islands) for (const key of island.cells) sea.cells.get(key)!.islandId = island.id;

  scatterTrail(rng, sea, 'STORM', Math.round(keys.length / CELLS_PER_STORM), STORM_LENGTH);
  scatterTrail(rng, sea, 'CURRENT', Math.round(keys.length / CELLS_PER_CURRENT), CURRENT_LENGTH);
  scatterTrail(rng, sea, 'WRECK', Math.round(keys.length / CELLS_PER_WRECK), { min: 1, max: 1 });
  sea.lairs = placeLairs(sea);
  return sea;
}
