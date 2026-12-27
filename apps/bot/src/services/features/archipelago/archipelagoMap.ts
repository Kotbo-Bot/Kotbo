/**
 * La mer de L'Archipel : une carte hexagonale entièrement déduite d'une graine.
 *
 * Seule la graine et la taille se conservent ; la carte se recalcule. Les îles sont posées
 * assez loin les unes des autres pour qu'un chenal passe toujours entre elles : la mer est
 * navigable de bout en bout par construction. Ce module ne sait rien des joueurs.
 */

import { ARCHIPELAGO_SEA_THEMES, type ArchipelagoSeaSize, type ArchipelagoSeaTheme } from '@kotbo/shared';
import { SeededRng } from '../../../utils/seededRng.js';

export type SeaSize = ArchipelagoSeaSize;
export type SeaTheme = ArchipelagoSeaTheme;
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
  theme: SeaTheme;
  name: string;
  start: string;
  cells: Map<string, SeaCell>;
  islands: Island[];
  /** Repaires des krakens : le centre des sept cases que chacun barre. */
  lairs: string[];
  /** Le trésor englouti. `null` si aucune case ne convient. */
  riddle: Riddle | null;
};

/** Indices qui mènent au trésor, du plus vague au plus précis. Les directions sont celles des boutons. */
export type RiddleClues = {
  /** Où chercher, vu du départ. */
  sector: number;
  /** À combien de cases du départ, bornes comprises. */
  range: { from: number; to: number };
  /** Un repère, et le trajet en ligne droite depuis son centre. */
  landmark: { type: IslandType; distance: number; direction: number };
};
export type Riddle = RiddleClues & { cell: string };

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
const CURRENT_LENGTH = { min: 2, max: 4 };
type SeaRules = { typeShare: Record<IslandType, number>; cellsPerCurrent: number; cellsPerWreck: number; /** On ne voit que devant soi. */ foggy: boolean; lighthouseRadius: number };
const SUNNY_RULES: SeaRules = { typeShare: TYPE_SHARE, cellsPerCurrent: 60, cellsPerWreck: 45, foggy: false, lighthouseRadius: 5 };
/** Une ambiance ne change qu'une règle : le reste du jeu se joue pareil. */
export const SEA_RULES: Record<SeaTheme, SeaRules> = {
  SUNNY: SUNNY_RULES,
  ICE: { ...SUNNY_RULES, cellsPerCurrent: 24 },
  MIST: { ...SUNNY_RULES, foggy: true, lighthouseRadius: 11 },
  CORAL: { ...SUNNY_RULES, cellsPerWreck: 20 },
  FIRE: { ...SUNNY_RULES, typeShare: { ...TYPE_SHARE, VOLCANO: 0.25, FOREST: 0.13 } },
};
/** Cases barrées autour du repaire. L'anneau suivant reste en eau : la zone se contourne toujours. */
const LAIR_RADIUS = 1;
/** Part du rayon de la mer à parcourir avant de pouvoir croiser le kraken. */
const LAIR_DEPTH = 0.5;
/** Krakens d'une mer. */
const LAIR_COUNT: Record<SeaSize, number> = { SMALL: 1, MEDIUM: 2, LARGE: 3 };
/** Écart entre deux krakens, pour que deux équipages ne se marchent pas dessus. */
const LAIR_SPACING = 12;
const LAIR_SALT = 0x6b72616b;
const RIDDLE_SALT = 0x74726573;
const WHALE_SALT = 0x7768616c;
/** Part du rayon de la mer sous laquelle le trésor serait trop vite trouvé. */
const RIDDLE_DEPTH = 0.4;
const RIDDLE_DISTANCES = [2, 3, 4] as const;
const RIDDLE_RANGE = 4;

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
function assignTypes(rng: SeededRng, centers: string[], share: Record<IslandType, number>): IslandType[] {
  const types = new Map<string, IslandType>([[centers[0], 'VILLAGE']]);
  const free = () => centers.filter((center) => !types.has(center));
  for (const type of Object.keys(share) as IslandType[]) {
    const quota = Math.max(1, Math.round(centers.length * share[type]));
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

function stepFrom(key: string, direction: number, steps: number): string {
  const { q, r } = parseCell(key);
  const [dq, dr] = DIRECTIONS[direction];
  return cellKey(q + dq * steps, r + dr * steps);
}

/** La direction de bouton la plus proche du cap entre deux cases. */
function headingFrom(from: string, to: string): number {
  const flat = (q: number, r: number) => [Math.sqrt(3) * (q + r / 2), 1.5 * r] as const;
  const [a, b] = [parseCell(from), parseCell(to)];
  const [x, y] = flat(b.q - a.q, b.r - a.r);
  const along = DIRECTIONS.map(([dq, dr]) => {
    const [dx, dy] = flat(dq, dr);
    return x * dx + y * dy;
  });
  return along.indexOf(Math.max(...along));
}

function rangeOf(distance: number): RiddleClues['range'] {
  const from = Math.floor(distance / RIDDLE_RANGE) * RIDDLE_RANGE;
  return { from, to: from + RIDDLE_RANGE - 1 };
}

const isQuietWater = (sea: Sea, key: string): boolean => {
  const cell = sea.cells.get(key);
  return cell?.islandId === null && cell.kind === 'CALM' && !sea.lairs.some((lair) => lairCells(lair).includes(key));
};

/** Toutes les cases que ces indices désignent. */
export function riddleMatches(sea: Sea, { sector, range, landmark }: RiddleClues): string[] {
  return sea.islands
    .filter((island) => island.type === landmark.type)
    .map((island) => stepFrom(island.center, landmark.direction, landmark.distance))
    .filter((key) => {
      const distance = hexDistance(sea.start, key);
      return isQuietWater(sea, key) && headingFrom(sea.start, key) === sector && distance >= range.from && distance <= range.to;
    });
}

/** Tiré à part, comme les krakens. Les villages, où tout le monde passe, ne servent pas de repère. */
function hideTreasure(sea: Sea): Riddle | null {
  const spots = sea.islands.filter((island) => island.type !== 'VILLAGE').flatMap((island) => RIDDLE_DISTANCES.flatMap((distance) => (
    DIRECTIONS.map((_, direction) => ({ cell: stepFrom(island.center, direction, distance), landmark: { type: island.type, distance, direction } }))
  ))).filter(({ cell }) => isQuietWater(sea, cell) && hexDistance(sea.start, cell) >= SEA_RADIUS[sea.size] * RIDDLE_DEPTH);
  if (spots.length === 0) return null;
  const { cell, landmark } = new SeededRng(sea.seed ^ RIDDLE_SALT).pick(spots);
  return { cell, landmark, sector: headingFrom(sea.start, cell), range: rangeOf(hexDistance(sea.start, cell)) };
}

/** Le village voisin du départ, que tout le serveur fait grandir. */
export const townOf = (sea: Sea): Island => sea.islands[0];

/** Chaque mer garde sa liste : la recalculer à chaque bouton coûterait plus que la garder. */
const quietCache = new WeakMap<Sea, readonly string[]>();

/** L'eau calme hors des krakens, où se posent la baleine et ce qui rôde. */
export function quietWaters(sea: Sea): readonly string[] {
  const known = quietCache.get(sea);
  if (known) return known;
  const waters = [...sea.cells.keys()].filter((key) => isQuietWater(sea, key));
  quietCache.set(sea, waters);
  return waters;
}

/** Un hasard propre à cette mer et à ce moment, `when` : le même pour tout le serveur. */
export function momentRng(sea: Sea, salt: number, when: string): SeededRng {
  let seed = sea.seed ^ salt;
  for (const letter of when) seed = Math.imul(seed ^ letter.charCodeAt(0), 0x01000193);
  return new SeededRng(seed);
}

/** Une case tirée parmi `cells` pour ce moment. */
export function roamingCell(sea: Sea, salt: number, when: string, cells: readonly string[]): string {
  return momentRng(sea, salt, when).pick(cells);
}

/** Où nage la baleine blanche ce jour-là : la même case pour tout le serveur. */
export function whaleCell(sea: Sea, dayKey: string): string {
  return roamingCell(sea, WHALE_SALT, dayKey, quietWaters(sea));
}

/** Ambiance de la mer suivante, jamais celle qu'on quitte. La toute première fait découvrir le jeu sans surprise. */
export function nextTheme(previous: SeaTheme | null, rng: SeededRng): SeaTheme {
  return previous === null ? 'SUNNY' : rng.pick(ARCHIPELAGO_SEA_THEMES.filter((theme) => theme !== previous));
}

/** Les cases que barre le kraken de ce repaire. */
export function lairCells(lair: string): string[] {
  return cellsWithin(lair, LAIR_RADIUS);
}

export function generateSea(seed: number, size: SeaSize, theme: SeaTheme = 'SUNNY'): Sea {
  const { typeShare, cellsPerCurrent, cellsPerWreck } = SEA_RULES[theme];
  const rng = new SeededRng(seed);
  const start = cellKey(0, 0);
  const names = new Set<string>();
  const keys = cellsWithin(start, SEA_RADIUS[size]);
  const sea: Sea = {
    seed,
    size,
    theme,
    name: rollName(rng, names),
    start,
    cells: new Map(keys.map((key) => [key, { islandId: null, kind: 'CALM' }])),
    islands: [],
    lairs: [],
    riddle: null,
  };

  const centers = placeCenters(rng, start, SEA_RADIUS[size], keys.length);
  const types = assignTypes(rng, centers, typeShare);
  sea.islands = centers.map((center, id) => ({
    id,
    type: types[id],
    name: rollName(rng, names),
    center,
    cells: cellsWithin(center, types[id] === 'TREASURE' ? 0 : 1),
  }));
  for (const island of sea.islands) for (const key of island.cells) sea.cells.get(key)!.islandId = island.id;

  scatterTrail(rng, sea, 'STORM', Math.round(keys.length / CELLS_PER_STORM), STORM_LENGTH);
  scatterTrail(rng, sea, 'CURRENT', Math.round(keys.length / cellsPerCurrent), CURRENT_LENGTH);
  scatterTrail(rng, sea, 'WRECK', Math.round(keys.length / cellsPerWreck), { min: 1, max: 1 });
  sea.lairs = placeLairs(sea);
  sea.riddle = hideTreasure(sea);
  return sea;
}
