/**
 * Règles de L'Archipel : ce que coûte et rapporte chaque geste. Aucun accès base.
 *
 * L'état est coupé en deux. Le marin (`Sailor`) n'appartient qu'à un membre. L'avancée
 * (`SeaProgress`) est commune : plusieurs marins peuvent agir au même instant. Une action ne
 * modifie donc rien : elle rend le nouveau marin et la liste de ce qu'elle apporte à la mer,
 * que l'appelant enregistre à sa façon.
 */

import type { SeededRng } from '../../../utils/seededRng.js';
import { coursesFrom, type Course } from './archipelagoCourse.js';
import { bestiaryGain, type BeastKind, type Bestiary } from './archipelagoBestiary.js';
import { THEME_FOE, foeSeen, foesOf, type Foe, type FoeKind } from './archipelagoFoes.js';
import { DIRECTION_COUNT, SEA_RULES, cellsWithin, hexDistance, lairCells, momentRng, neighbors, townOf, whaleCell, type Island, type Sea, type SeaSize } from './archipelagoMap.js';
import { DECOR_PRICES, LEVEL_GAIN, NEW_SHIP, PET_PRICES, SUPPLIES_MAX, aimBonus, cargoMax, decorSlot, nextLevelPrice, nextSail, suppliesMax, type Decor, type Pet, type Ship, type ShipPart } from './archipelagoShip.js';

export type CargoItem = 'FRUIT' | 'SPICE' | 'PEARL' | 'RELIC' | 'GEM';

export const ENCOUNTER_KINDS = ['BOTTLE', 'MERCHANT', 'CASTAWAY', 'WHALE', 'PIRATES'] as const;
export type Encounter = (typeof ENCOUNTER_KINDS)[number];

/** Primes du tableau de la ville : toucher le kraken, vaincre des corsaires, vaincre le monstre de la mer. */
export const CONTRACT_KINDS = ['KRAKEN', 'CORSAIR', 'MONSTER'] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];
export type Contract = { kind: ContractKind; target: number; reward: number };
/** Ce qu'un marin a fait pour les primes du jour `day`, et celles déjà payées. */
export type ContractLog = { day: string; counts: Partial<Record<ContractKind, number>>; paid: ContractKind[] };

export type Sailor = {
  position: string;
  supplies: number;
  /** Instant à partir duquel court le prochain vivre, en millisecondes. */
  suppliesAt: number;
  cargo: CargoItem[];
  fragments: number;
  renown: number;
  /** Monnaie du jeu : gagnée en mer, dépensée pour le bateau. */
  doubloons: number;
  /** Jour de la dernière action sur chaque île, par identifiant d'île. */
  visits: Record<number, string>;
  ship: Ship;
  /** Rencontre en cours : le marin y répond avant toute autre action. */
  encounter: Encounter | null;
  /** Dernier appel à l'aide, en millisecondes. */
  sosAt: number | null;
  /** L'appel attend encore une réponse. */
  sosOpen: boolean;
  /** Jour de sa dernière photo de la baleine blanche. */
  photoDay: string | null;
  /** Jour de sa dernière victoire sur chaque rôdeur, par identifiant de rôdeur. */
  hunts: Record<string, string>;
  contracts: ContractLog;
  /** Ce que le membre a vaincu, toutes mers confondues : comme les doublons, il le garde de mer en mer. */
  bestiary: Bestiary;
};

/** Un coup porté à un kraken. `by` est vide pour ceux portés avant qu'on les attribue. */
export type KrakenHit = { kraken: number; by: string; at: number };
/** Un assaillant repoussé pendant le siège du jour `day`. */
export type RaidHit = { day: string; by: string };

export type SeaProgress = {
  discovered: Set<string>;
  /** Découvreur de chaque île, par identifiant d'île. */
  founders: Map<number, string>;
  lit: Set<number>;
  looted: Set<string>;
  /** Un coup par point de vie entamé, tout le serveur confondu, du plus ancien au plus récent. */
  krakenHits: KrakenHit[];
  /** Marins qui appellent à l'aide, celui qui joue excepté, et leur case. */
  castaways: ReadonlyMap<string, string>;
  /** Qui a trouvé le trésor englouti, `null` s'il attend toujours. */
  riddleBy: string | null;
  /** Marchandises données à la ville. */
  townGifts: number;
  /** Dernier jour où quelqu'un a photographié la baleine blanche. */
  whalePhotoDay: string | null;
  raidHits: RaidHit[];
  /** Jour où la ville, pillée la veille, ne paie pas son bonus. */
  pillagedOn: string | null;
};

export type ArchipelagoAction =
  | { kind: 'MOVE'; direction: number }
  /** Rallie une île connue, case après case. `island` est son identifiant. */
  | { kind: 'COURSE'; island: number }
  | { kind: 'LOOT' }
  | { kind: 'FIGHT' }
  | { kind: 'SELL' }
  | { kind: 'GIVE' }
  | { kind: 'PHOTO' }
  | { kind: 'LIGHT' }
  | { kind: 'GATHER' }
  | { kind: 'SEARCH'; daring: boolean }
  | { kind: 'CLIMB' }
  | { kind: 'DIG' }
  | { kind: 'MEET'; choice: 0 | 1 }
  | { kind: 'UPGRADE'; part: ShipPart }
  | { kind: 'SAIL' }
  | { kind: 'PET'; pet: Pet }
  | { kind: 'DECOR'; decor: Decor }
  | { kind: 'SOS' }
  | { kind: 'RESCUE' }
  | { kind: 'DIVE' }
  | { kind: 'HUNT' }
  | { kind: 'DEFEND' };

export type ArchipelagoContext = {
  now: number;
  /** Jour du serveur, « 2026-12-22 » : une île se visite une fois par jour. */
  dayKey: string;
  rng: SeededRng;
  /** Le membre qui joue. */
  sailorId: string;
};

export type ArchipelagoOutcome = {
  /** Négatif pour un achat. */
  doubloons: number;
  gained: CargoItem[];
  lost: CargoItem[];
  fragments: number;
  supplies: number;
  renown: number;
  revealed: string[];
  foundIslands: number[];
  litIsland: number | null;
  lootedCell: string | null;
  meeting: { encounter: Encounter; choice: 0 | 1; won: boolean } | null;
  sightedKraken: boolean;
  /** `broadside` : le coup suit de près celui d'un autre marin et compte double. */
  strike: { kraken: number; hit: boolean; broadside: boolean; beaten: boolean } | null;
  /** Coups que ce tir ajoute à la vie commune. */
  krakenHits: KrakenHit[];
  /** Kraken ou siège repoussé : la part de prime de chaque marin qui y a pris part. Celle du joueur est déjà dans `doubloons`. */
  bounty: ReadonlyMap<string, number> | null;
  /** Assaillants que ce geste repousse. */
  raidHits: RaidHit[];
  /** `repelled` : le dernier assaillant est repoussé, le siège est levé. */
  raid: { hit: boolean; repelled: boolean } | null;
  /** Pages du bestiaire ouvertes par ce geste, et s'il le complète. */
  bestiary: { pages: BeastKind[]; completed: boolean } | null;
  /** `burned` : vivres brûlés en plus par un tir manqué. */
  hunt: { foe: FoeKind; won: boolean; burned: number } | null;
  /** Primes du jour remplies par ce geste. */
  contracts: ContractKind[];
  /** Marin secouru : l'appelant lui remet ses vivres avec `supplyCastaway`. */
  rescued: string | null;
  dive: 'FOUND' | 'WARM' | 'COLD' | null;
  /** Marchandises données à la ville. */
  gifts: number;
  /** Étape que ce don fait atteindre à la ville. */
  townStage: number | null;
  /** `first` : personne ne l'avait encore photographiée ce jour-là. */
  photo: { day: string; first: boolean } | null;
  /** `cells` : cases parcourues vers l'île, `arrived` : elle est atteinte. */
  course: { island: number; cells: number; arrived: boolean } | null;
};

export type RefusalCode =
  | 'NO_SUPPLIES' | 'LAND' | 'EDGE' | 'NOTHING_HERE' | 'EMPTY_CARGO' | 'CARGO_FULL'
  | 'ALREADY_VISITED' | 'ALREADY_LIT' | 'MISSING_FRAGMENTS'
  | 'ENCOUNTER' | 'KRAKEN' | 'TOO_POOR' | 'MAXED' | 'NO_SOS' | 'ALREADY_PHOTO' | 'ALREADY_HUNTED' | 'BESIEGED';

export class ArchipelagoRefused extends Error {
  constructor(public readonly code: RefusalCode) {
    super(code);
    this.name = 'ArchipelagoRefused';
  }
}

export const SUPPLY_INTERVAL_MS = 2 * 60 * 60 * 1000;
export const CARGO_VALUE: Record<CargoItem, number> = { FRUIT: 16, SPICE: 28, PEARL: 44, RELIC: 62, GEM: 84 };
export const FRAGMENTS_FOR_TREASURE = 3;
export const MILESTONES = [50, 100] as const;
/** Bonus commun de chaque palier d'exploration. */
export const MILESTONE_DOUBLOONS: Record<(typeof MILESTONES)[number], number> = { 50: 150, 100: 400 };

/** Coups à porter à chaque kraken : plus que n'en tire un marin seul dans sa journée. */
export const KRAKEN_LIVES: Record<SeaSize, number> = { SMALL: 15, MEDIUM: 18, LARGE: 24 };
export const KRAKEN_DOUBLOONS = 20;
/** Prime d'un kraken repoussé, partagée selon les coups portés. */
export const KRAKEN_BOUNTY: Record<SeaSize, number> = { SMALL: 300, MEDIUM: 360, LARGE: 480 };
/** En plus de sa part, pour le coup de grâce. */
export const KRAKEN_SLAYER_DOUBLOONS = 100;
/** Délai pendant lequel un coup au but en suit un autre en bordée, et compte double. */
export const BROADSIDE_MS = 60 * 60 * 1000;
const BROADSIDE_DAMAGE = 2;
/** Portée de tir : juste au bord de la zone barrée. */
const KRAKEN_REACH = 2;
const KRAKEN_HIT_CHANCE = 0.65;

/**
 * Ce que coûte et rapporte chaque rôdeur. `chance` : de le vaincre, canons non comptés.
 * `supplies` : vivres d'une attaque. `burns` : vivres brûlés en plus quand on le manque.
 */
export const FOE_RULES: Record<FoeKind, { chance: number; supplies: number; doubloons: number; loot: 'serpent' | 'crab' | null; fragment: boolean; burns: number }> = {
  CORSAIR: { chance: 0.5, supplies: 1, doubloons: 40, loot: null, fragment: false, burns: 0 },
  GHOST_SHIP: { chance: 0.5, supplies: 1, doubloons: 25, loot: null, fragment: true, burns: 0 },
  LAVA_SERPENT: { chance: 0.55, supplies: 1, doubloons: 30, loot: 'serpent', fragment: false, burns: 1 },
  ICE_GIANT: { chance: 1, supplies: 2, doubloons: 60, loot: null, fragment: false, burns: 0 },
  GIANT_CRAB: { chance: 0.6, supplies: 1, doubloons: 25, loot: 'crab', fragment: false, burns: 0 },
};
const FOE_REACH = 1;

/** Ce que demande et rapporte chaque prime du tableau. */
export const CONTRACTS: Record<ContractKind, Omit<Contract, 'kind'>> = {
  KRAKEN: { target: 3, reward: 90 },
  CORSAIR: { target: 2, reward: 80 },
  MONSTER: { target: 1, reward: 70 },
};
const CONTRACT_SALT = 0x7072696d;

/** Chance qu'un jour donné, des corsaires assiègent une ville qui a grandi. */
const RAID_CHANCE = 0.2;
/** Assaillants à repousser dans la journée : plus que n'en repousse un marin seul. */
export const RAID_LIVES: Record<SeaSize, number> = { SMALL: 10, MEDIUM: 16, LARGE: 26 };
export const RAID_DOUBLOONS = 10;
/** Prime d'un siège levé, partagée selon les assaillants repoussés. */
export const RAID_BOUNTY: Record<SeaSize, number> = { SMALL: 200, MEDIUM: 300, LARGE: 450 };
const RAID_HIT_CHANCE = 0.6;
const RAID_SALT = 0x72616964;

/** Vivres que reçoit un marin secouru, pour un seul donné. */
export const SOS_SUPPLIES = 3;
/** Un appel par jour. Passé ce délai, un appel resté sans réponse s'éteint aussi. */
export const SOS_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const RESCUE_REACH = 1;

export const RIDDLE_DOUBLOONS = 600;
/** Exploration à laquelle se dévoile chaque indice du trésor englouti. */
export const CLUE_PERCENTS = [0, 25, 50] as const;
/** Distance à laquelle un plongeur sent qu'il brûle. */
const WARM_REACH = 2;

/** Marchandises à donner pour atteindre chaque étape de la ville, du campement au grand port. */
export const TOWN_STEPS: Record<SeaSize, readonly [number, number, number]> = { SMALL: [4, 10, 20], MEDIUM: [10, 25, 50], LARGE: [20, 50, 100] };
/** Ce que chaque étape ajoute au prix de vente en ville. */
export const TOWN_BONUS = 0.05;
const PHOTO_REACH = 1;

const START_RADIUS = 2;
const SIGHT_RADIUS = 1;
const TREASURE_DOUBLOONS = 350;
const RENOWN = { cell: 1, island: 10, lighthouse: 15, treasure: 10, rescue: 20, victory: 10, strike: 5, riddle: 30, gift: 4, photo: 10, slayer: 25, contract: 15, defense: 5, page: 10 } as const;

const ENCOUNTER_CHANCE = 0.12;
const STORM_HIT_CHANCE = 0.5;
const DARING_CHANCE = 0.6;
const CLIMB_CHANCE = 0.5;
/** Part de la cale perdue, arrondie au-dessus. */
const STORM_LOSS = 1 / 3;
const FAILURE_LOSS = 1 / 2;
const FRAGMENT_CHANCE = { wreck: 0.5, forest: 0.1, ruins: 0.25 } as const;

type Loot = Partial<Record<CargoItem, number>>;
const LOOT = {
  wreck: { SPICE: 40, PEARL: 40, RELIC: 20 },
  forest: { FRUIT: 75, SPICE: 25 },
  ruins: { SPICE: 60, PEARL: 25, RELIC: 15 },
  daring: { PEARL: 45, RELIC: 55 },
  volcano: { GEM: 100 },
  crate: { FRUIT: 35, PEARL: 35, GEM: 30 },
  dive: { PEARL: 100 },
  pirates: { PEARL: 50, RELIC: 50 },
  serpent: { GEM: 100 },
  crab: { PEARL: 100 },
} as const satisfies Record<string, Loot>;
const LOOT_COUNT = { wreck: 2, forest: 2, ruins: 1, daring: 2, volcano: 2, crate: 1, dive: 2, pirates: 2, serpent: 1, crab: 2 } as const satisfies Record<keyof typeof LOOT, number>;

export function createSailor(sea: Sea, now: number): Sailor {
  return {
    position: sea.start, supplies: SUPPLIES_MAX, suppliesAt: now, cargo: [], fragments: 0, renown: 0, doubloons: 0, visits: {}, ship: { ...NEW_SHIP },
    encounter: null, sosAt: null, sosOpen: false, photoDay: null, hunts: {}, contracts: { day: '', counts: {}, paid: [] }, bestiary: {},
  };
}

export function createProgress(sea: Sea): SeaProgress {
  return { discovered: new Set(cellsWithin(sea.start, START_RADIUS)), founders: new Map(), lit: new Set(), looted: new Set(), krakenHits: [], castaways: new Map(), riddleBy: null, townGifts: 0, whalePhotoDay: null, raidHits: [], pillagedOn: null };
}

export function refillSupplies(sailor: Sailor, now: number): Sailor {
  const max = suppliesMax(sailor.ship);
  if (sailor.supplies >= max) return { ...sailor, suppliesAt: now };
  const regained = Math.max(0, Math.floor((now - sailor.suppliesAt) / SUPPLY_INTERVAL_MS));
  return {
    ...sailor,
    supplies: Math.min(max, sailor.supplies + regained),
    suppliesAt: sailor.suppliesAt + regained * SUPPLY_INTERVAL_MS,
  };
}

export const canCallForHelp = ({ supplies, sosAt }: Sailor, now: number): boolean =>
  supplies < 1 && (sosAt === null || now - sosAt >= SOS_COOLDOWN_MS);

/** Remet ses vivres au marin secouru et éteint son appel. */
export function supplyCastaway(sailor: Sailor, now: number): Sailor {
  const rested = refillSupplies(sailor, now);
  return { ...rested, supplies: rested.supplies + SOS_SUPPLIES, sosOpen: false };
}

/** Le marin en détresse à portée de bateau. */
export function castawayInReach({ castaways }: Pick<SeaProgress, 'castaways'>, position: string): string | null {
  for (const [userId, cell] of castaways) if (hexDistance(position, cell) <= RESCUE_REACH) return userId;
  return null;
}

/** Combien d'indices du trésor englouti sont dévoilés. */
export const knownClues = (percent: number): number => CLUE_PERCENTS.filter((from) => percent >= from).length;

/** Étape de la ville : 0 pour le campement, 3 pour le grand port. */
export const townStage = (sea: Sea, { townGifts }: Pick<SeaProgress, 'townGifts'>): number => TOWN_STEPS[sea.size].filter((step) => townGifts >= step).length;

/** Marchandises à réunir pour l'étape suivante, `null` au grand port. */
export const nextTownStep = (sea: Sea, { townGifts }: Pick<SeaProgress, 'townGifts'>): number | null => TOWN_STEPS[sea.size].find((step) => townGifts < step) ?? null;

export const isTown = (sea: Sea, island: Island): boolean => island.id === townOf(sea).id;
const townGrows = (sea: Sea, progress: SeaProgress, island: Island): boolean => isTown(sea, island) && nextTownStep(sea, progress) !== null;

/** Ce qu'un village paie de cette cale. La ville paie mieux à mesure qu'elle grandit, sauf le lendemain d'un pillage. */
export function cargoWorth(sea: Sea, progress: SeaProgress, village: Island, cargo: readonly CargoItem[], dayKey: string): number {
  const bonus = isTown(sea, village) && progress.pillagedOn !== dayKey ? townStage(sea, progress) * TOWN_BONUS : 0;
  return Math.round(cargo.reduce((sum, item) => sum + CARGO_VALUE[item], 0) * (1 + bonus));
}

/** Des corsaires assiègent la ville ce jour-là. Un campement n'a rien qui les attire. */
export function raidOn(sea: Sea, progress: Pick<SeaProgress, 'townGifts'>, dayKey: string): boolean {
  return townStage(sea, progress) > 0 && momentRng(sea, RAID_SALT, dayKey).next() < RAID_CHANCE;
}

const repelledOn = ({ raidHits }: Pick<SeaProgress, 'raidHits'>, dayKey: string): number => raidHits.filter((hit) => hit.day === dayKey).length;

/** Le siège en cours et les assaillants qu'il reste, `null` sans siège ou une fois levé. */
export function siegeOf(sea: Sea, progress: Pick<SeaProgress, 'townGifts' | 'raidHits'>, dayKey: string): { left: number; total: number } | null {
  if (!raidOn(sea, progress, dayKey)) return null;
  const total = RAID_LIVES[sea.size];
  const left = total - repelledOn(progress, dayKey);
  return left > 0 ? { left, total } : null;
}

/** Le siège de ce jour-là n'a pas été levé : la ville est pillée. */
export function raidLost(sea: Sea, progress: Pick<SeaProgress, 'townGifts' | 'raidHits'>, dayKey: string): boolean {
  return raidOn(sea, progress, dayKey) && repelledOn(progress, dayKey) < RAID_LIVES[sea.size];
}

/** Le rôdeur qu'on peut attaquer d'ici : de préférence un qu'on n'a pas encore vaincu aujourd'hui. */
export function foeInReach(sea: Sea, { discovered }: Pick<SeaProgress, 'discovered'>, sailor: Pick<Sailor, 'position' | 'hunts'>, { dayKey, now }: Pick<ArchipelagoContext, 'dayKey' | 'now'>): Foe | null {
  const near = foesOf(sea, dayKey, now).filter((foe) => foeSeen(foe, discovered, sailor.position) && hexDistance(sailor.position, foe.cell) <= FOE_REACH);
  return near.find((foe) => sailor.hunts[foe.id] !== dayKey) ?? near[0] ?? null;
}

/** Les primes du jour : une par étape de la ville, tirées parmi celles qu'on peut remplir. */
export function dailyContracts(sea: Sea, progress: SeaProgress, dayKey: string): Contract[] {
  const open = CONTRACT_KINDS.filter((kind) => {
    if (kind === 'KRAKEN') return krakens(sea, progress).some(({ lair, left }) => left > 0 && progress.discovered.has(lair));
    if (kind === 'MONSTER') return THEME_FOE[sea.theme] !== null;
    return true;
  });
  const rng = momentRng(sea, CONTRACT_SALT, dayKey);
  const drawn: ContractKind[] = [];
  while (open.length > 0) drawn.push(...open.splice(rng.int(open.length), 1));
  return drawn.slice(0, townStage(sea, progress)).map((kind) => ({ kind, ...CONTRACTS[kind] }));
}

/** Avancée du marin dans les primes de ce jour-là. */
export function contractCounts({ contracts }: Pick<Sailor, 'contracts'>, dayKey: string): Omit<ContractLog, 'day'> {
  return contracts.day === dayKey ? { counts: contracts.counts, paid: contracts.paid } : { counts: {}, paid: [] };
}

/** La baleine blanche nage à portée de photo, et on la voit. */
export function whaleInReach(sea: Sea, { discovered }: Pick<SeaProgress, 'discovered'>, position: string, dayKey: string): boolean {
  const cell = whaleCell(sea, dayKey);
  return discovered.has(cell) && hexDistance(position, cell) <= PHOTO_REACH;
}

/** L'île que borde le bateau. Deux îles sont trop éloignées pour qu'il y en ait deux. */
export function islandAt(sea: Sea, position: string): Island | null {
  for (const key of neighbors(position)) {
    const id = sea.cells.get(key)?.islandId;
    if (id != null) return sea.islands[id];
  }
  return null;
}

export function explorationPercent(sea: Sea, progress: SeaProgress): number {
  const percent = Math.floor((progress.discovered.size / sea.cells.size) * 100);
  // Les krakens gardent la fin de la mer, même quand un phare a tout dévoilé.
  return krakens(sea, progress).some(({ left }) => left > 0) ? Math.min(99, percent) : percent;
}

/** Un kraken et ce qu'il lui reste de vie, zéro s'il est repoussé. `id` est son rang dans `sea.lairs`. */
export type Kraken = { id: number; lair: string; left: number; total: number };

export function krakens(sea: Sea, { krakenHits }: Pick<SeaProgress, 'krakenHits'>): Kraken[] {
  const total = KRAKEN_LIVES[sea.size];
  return sea.lairs.map((lair, id) => ({ id, lair, total, left: Math.max(0, total - krakenHits.filter((hit) => hit.kraken === id).length) }));
}

/** Qui a porté le coup de grâce à chaque kraken repoussé, quand on le sait. */
export function krakenSlayers(sea: Sea, { krakenHits }: Pick<SeaProgress, 'krakenHits'>): Map<number, string> {
  const slayers = new Map<number, string>();
  sea.lairs.forEach((_, id) => {
    const by = krakenHits.filter((hit) => hit.kraken === id)[KRAKEN_LIVES[sea.size] - 1]?.by;
    if (by) slayers.set(id, by);
  });
  return slayers;
}

/** Une prime au prorata des coups de chacun, un auteur par coup. Les coups sans auteur connu ne prennent pas de part. */
function bountyShares(authors: readonly string[], pool: number): Map<string, number> {
  const counts = new Map<string, number>();
  for (const by of authors) if (by) counts.set(by, (counts.get(by) ?? 0) + 1);
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  return new Map([...counts].map(([by, count]) => [by, Math.floor((pool * count) / total)]));
}

/** Le kraken à portée de tir : ils sont trop éloignés pour qu'il y en ait deux. */
export function krakenInReach(sea: Sea, progress: SeaProgress, position: string): Kraken | null {
  return krakens(sea, progress).find(({ lair, left }) => left > 0 && hexDistance(position, lair) <= KRAKEN_REACH) ?? null;
}

export function krakenBars(sea: Sea, progress: SeaProgress, key: string): boolean {
  return krakens(sea, progress).some(({ lair, left }) => left > 0 && lairCells(lair).includes(key));
}

export function milestonesCrossed(before: number, after: number): (typeof MILESTONES)[number][] {
  return MILESTONES.filter((milestone) => before < milestone && after >= milestone);
}

/** Inscrit dans la mer commune ce qu'une action lui apporte. Le premier découvreur le reste. */
export function applyOutcome(progress: SeaProgress, sailorId: string, outcome: ArchipelagoOutcome): void {
  for (const key of outcome.revealed) progress.discovered.add(key);
  for (const id of outcome.foundIslands) if (!progress.founders.has(id)) progress.founders.set(id, sailorId);
  if (outcome.litIsland !== null) progress.lit.add(outcome.litIsland);
  if (outcome.lootedCell !== null) progress.looted.add(outcome.lootedCell);
  progress.krakenHits.push(...outcome.krakenHits);
  progress.raidHits.push(...outcome.raidHits);
  if (outcome.dive === 'FOUND') progress.riddleBy = sailorId;
  if (outcome.photo) progress.whalePhotoDay = outcome.photo.day;
  progress.townGifts += outcome.gifts;
}

/** Une action en cours : le marin copié, que les gestes modifient, et ce qu'ils rapportent. */
type Turn = { sea: Sea; progress: SeaProgress; sailor: Sailor; context: ArchipelagoContext; outcome: ArchipelagoOutcome };

function spendSupply(turn: Turn): void {
  if (turn.sailor.supplies < 1) throw new ArchipelagoRefused('NO_SUPPLIES');
  turn.sailor.supplies -= 1;
}

function earnRenown(turn: Turn, amount: number): void {
  turn.sailor.renown += amount;
  turn.outcome.renown += amount;
}

/** Écarte les nuages. Une île aperçue se montre entière, un kraken aussi : une moitié ne se lit pas. */
function reveal(turn: Turn, cells: readonly string[]): void {
  const { sea, progress, outcome } = turn;
  const seen = new Set(cells.filter((key) => sea.cells.has(key)));
  const islands = new Set([...seen].map((key) => sea.cells.get(key)!.islandId).filter((id) => id !== null));
  for (const id of islands) for (const key of sea.islands[id].cells) seen.add(key);

  for (const { lair, left } of krakens(sea, progress)) {
    const cells = lairCells(lair);
    if (!cells.some((key) => seen.has(key))) continue;
    for (const key of cells) seen.add(key);
    if (left > 0 && cells.every((key) => !progress.discovered.has(key))) outcome.sightedKraken = true;
  }

  // Un cap écarte les nuages plusieurs fois dans le même geste : rien ne se compte deux fois.
  const known = new Set(outcome.revealed);
  const revealed = [...seen].filter((key) => !progress.discovered.has(key) && !known.has(key));
  const found = [...islands].filter((id) => !progress.founders.has(id) && !outcome.foundIslands.includes(id));
  outcome.revealed.push(...revealed);
  outcome.foundIslands.push(...found);
  earnRenown(turn, revealed.length * RENOWN.cell + found.length * RENOWN.island);
}

/** Ce qu'on voit en arrivant. Dans la brume, seulement devant soi, mais jamais sans voir ce qu'on frôle. */
function sight({ sea, progress }: Turn, position: string, direction: number): string[] {
  if (!SEA_RULES[sea.theme].foggy) return cellsWithin(position, SIGHT_RADIUS);
  const obstacle = (key: string) => sea.cells.get(key)?.islandId != null || krakenBars(sea, progress, key);
  return [position, ...neighbors(position).filter((key, index) => index === direction || obstacle(key))];
}

const holdFull = ({ sailor }: Turn): boolean => sailor.cargo.length >= cargoMax(sailor.ship);

function requireRoom(turn: Turn): void {
  if (holdFull(turn)) throw new ArchipelagoRefused('CARGO_FULL');
}

function takeLoot({ sailor, outcome, context }: Turn, source: keyof typeof LOOT): void {
  const count = Math.min(LOOT_COUNT[source], cargoMax(sailor.ship) - sailor.cargo.length);
  const items = Array.from({ length: count }, () => context.rng.weighted<CargoItem>(LOOT[source] as Record<CargoItem, number>));
  outcome.gained.push(...items);
  sailor.cargo.push(...items);
}

function loseCargo({ sailor, outcome, context }: Turn, share: number): void {
  const count = Math.ceil(sailor.cargo.length * share);
  for (let index = 0; index < count; index++) {
    outcome.lost.push(...sailor.cargo.splice(context.rng.int(sailor.cargo.length), 1));
  }
}

function rollFragment({ sailor, outcome, context }: Turn, chance: number): void {
  if (context.rng.next() >= chance) return;
  sailor.fragments += 1;
  outcome.fragments += 1;
}

function earnDoubloons({ sailor, outcome }: Turn, amount: number): void {
  sailor.doubloons += amount;
  outcome.doubloons += amount;
}

function markVisit({ sailor, context }: Turn, island: Island): void {
  if (sailor.visits[island.id] === context.dayKey) throw new ArchipelagoRefused('ALREADY_VISITED');
  sailor.visits[island.id] = context.dayKey;
}

function move(turn: Turn, direction: number): void {
  const { sea, sailor, context } = turn;
  const target = neighbors(sailor.position)[direction];
  const cell = target === undefined ? undefined : sea.cells.get(target);
  if (!cell) throw new ArchipelagoRefused('EDGE');
  if (cell.islandId !== null) throw new ArchipelagoRefused('LAND');
  if (krakenBars(sea, turn.progress, target)) throw new ArchipelagoRefused('KRAKEN');
  if (cell.kind !== 'CURRENT') spendSupply(turn);
  sailor.position = target;
  sailor.sosOpen = false;
  if (cell.kind === 'STORM' && context.rng.next() < STORM_HIT_CHANCE - hullBonus(sailor)) loseCargo(turn, STORM_LOSS);
  reveal(turn, sight(turn, target, direction));
  if (cell.kind === 'CALM' && context.rng.next() < ENCOUNTER_CHANCE) sailor.encounter = rollEncounter(turn);
}

/** Les îles connues que le marin peut rallier, de la plus proche à la plus lointaine. */
export function coursesOf(sea: Sea, progress: SeaProgress, position: string): Course[] {
  const barred = krakens(sea, progress).flatMap(({ lair, left }) => (left > 0 ? lairCells(lair) : []));
  return coursesFrom(sea, progress.discovered, new Set(barred), position);
}

/** Avance vers l'île comme au bouton, case par case, et s'arrête dès qu'il se passe quelque chose ou que les vivres manquent. */
function sailTo(turn: Turn, islandId: number): void {
  const { sea, progress, sailor, outcome } = turn;
  const course = coursesOf(sea, progress, sailor.position).find(({ island }) => island.id === islandId);
  if (!course) throw new ArchipelagoRefused('EDGE');
  let cells = 0;
  for (const direction of course.directions) {
    const stopped = sailor.encounter !== null || outcome.lost.length > 0 || outcome.foundIslands.length > 0 || outcome.sightedKraken;
    const stranded = sailor.supplies < 1 && sea.cells.get(neighbors(sailor.position)[direction])?.kind !== 'CURRENT';
    // La première case suit la règle du bouton : sans vivres, le départ se refuse.
    if (cells > 0 && (stopped || stranded)) break;
    move(turn, direction);
    cells += 1;
  }
  outcome.course = { island: islandId, cells, arrived: cells === course.directions.length };
}

type EncounterChoice = {
  /** Absente, le choix réussit toujours. */
  chance?: (sailor: Sailor) => number;
  win: (turn: Turn) => void;
  lose?: (turn: Turn) => void;
};

const WHALE_SIGHT = 3;
const hullBonus = ({ ship }: Sailor): number => ship.hull * LEVEL_GAIN.hull;

function gainSupplies({ sailor, outcome }: Turn, count: number): void {
  sailor.supplies += count;
  outcome.supplies += count;
}

function giveCheapest({ sailor, outcome }: Turn): void {
  const cheapest = sailor.cargo.reduce((best, item, index) => (CARGO_VALUE[item] < CARGO_VALUE[sailor.cargo[best]] ? index : best), 0);
  outcome.lost.push(...sailor.cargo.splice(cheapest, 1));
}

/** Les deux réponses possibles. Une au moins ne se refuse jamais : une rencontre ne bloque personne. */
const ENCOUNTERS: Record<Encounter, { needsCargo: boolean; choices: readonly [EncounterChoice, EncounterChoice] }> = {
  BOTTLE: {
    needsCargo: false,
    choices: [{ chance: () => 0.5, win: (turn) => rollFragment(turn, 1) }, { win: (turn) => gainSupplies(turn, 2) }],
  },
  MERCHANT: {
    needsCargo: true,
    choices: [
      { win: (turn) => { giveCheapest(turn); takeLoot(turn, 'crate'); } },
      { win: (turn) => { giveCheapest(turn); gainSupplies(turn, 3); } },
    ],
  },
  CASTAWAY: {
    needsCargo: false,
    choices: [{ win: (turn) => { requireRoom(turn); takeLoot(turn, 'wreck'); } }, { win: (turn) => earnRenown(turn, RENOWN.rescue) }],
  },
  WHALE: {
    needsCargo: false,
    choices: [
      { win: (turn) => reveal(turn, cellsWithin(turn.sailor.position, WHALE_SIGHT)) },
      { chance: () => 0.6, win: (turn) => { requireRoom(turn); takeLoot(turn, 'dive'); }, lose: requireRoom },
    ],
  },
  PIRATES: {
    needsCargo: true,
    choices: [
      {
        chance: (sailor) => 0.5 + hullBonus(sailor),
        win: (turn) => { takeLoot(turn, 'pirates'); earnRenown(turn, RENOWN.victory); },
        lose: (turn) => loseCargo(turn, FAILURE_LOSS),
      },
      { win: giveCheapest },
    ],
  },
};

function rollEncounter({ sailor, context }: Turn): Encounter {
  return context.rng.pick(ENCOUNTER_KINDS.filter((kind) => sailor.cargo.length > 0 || !ENCOUNTERS[kind].needsCargo));
}

function meet(turn: Turn, choice: 0 | 1): void {
  const { sailor, context, outcome } = turn;
  const { encounter } = sailor;
  if (!encounter) throw new ArchipelagoRefused('NOTHING_HERE');
  const { chance, win, lose } = ENCOUNTERS[encounter].choices[choice];
  const won = !chance || context.rng.next() < chance(sailor);
  if (won) win(turn);
  else lose?.(turn);
  sailor.encounter = null;
  outcome.meeting = { encounter, choice, won };
}

function pay(turn: Turn, price: number): void {
  if (turn.sailor.doubloons < price) throw new ArchipelagoRefused('TOO_POOR');
  earnDoubloons(turn, -price);
}

function upgrade(turn: Turn, part: ShipPart): void {
  const price = nextLevelPrice(turn.sailor.ship, part);
  if (price === null) throw new ArchipelagoRefused('MAXED');
  pay(turn, price);
  turn.sailor.ship[part] += 1;
}

/** Ce que possède le marin après avoir payé `item`, s'il ne l'avait pas déjà. */
function own<T>(turn: Turn, owned: readonly T[], item: T, price: number): readonly T[] {
  if (owned.includes(item)) return owned;
  pay(turn, price);
  return [...owned, item];
}

/** Adopte le compagnon, qui monte à bord. Déjà adopté, il embarque ou reste au port. */
function callPet(turn: Turn, pet: Pet): void {
  const { ship } = turn.sailor;
  ship.pet = ship.pet === pet ? null : pet;
  ship.pets = own(turn, ship.pets, pet, PET_PRICES[pet]);
}

/** Achète la décoration et la pose. Déjà achetée, elle se pose ou se retire. */
function decorate(turn: Turn, decor: Decor): void {
  const { ship } = turn.sailor;
  const slot = decorSlot(decor);
  ship.decor = { ...ship.decor, [slot]: ship.decor[slot] === decor ? undefined : decor };
  ship.decors = own(turn, ship.decors, decor, DECOR_PRICES[decor]);
}

function callForHelp({ sailor, context }: Turn): void {
  if (!canCallForHelp(sailor, context.now)) throw new ArchipelagoRefused('NO_SOS');
  sailor.sosAt = context.now;
  sailor.sosOpen = true;
}

function rescue(turn: Turn): void {
  const castaway = castawayInReach(turn.progress, turn.sailor.position);
  if (castaway === null) throw new ArchipelagoRefused('NOTHING_HERE');
  spendSupply(turn);
  earnRenown(turn, RENOWN.rescue);
  turn.outcome.rescued = castaway;
}

function dive(turn: Turn): void {
  const { sea, progress, sailor, outcome } = turn;
  if (!sea.riddle || progress.riddleBy !== null) throw new ArchipelagoRefused('NOTHING_HERE');
  spendSupply(turn);
  const distance = hexDistance(sailor.position, sea.riddle.cell);
  outcome.dive = distance === 0 ? 'FOUND' : distance <= WARM_REACH ? 'WARM' : 'COLD';
  if (outcome.dive !== 'FOUND') return;
  earnDoubloons(turn, RIDDLE_DOUBLOONS);
  earnRenown(turn, RENOWN.riddle);
}

function loot(turn: Turn): void {
  const { sea, progress, sailor, outcome } = turn;
  if (sea.cells.get(sailor.position)?.kind !== 'WRECK' || progress.looted.has(sailor.position)) throw new ArchipelagoRefused('NOTHING_HERE');
  requireRoom(turn);
  spendSupply(turn);
  takeLoot(turn, 'wreck');
  rollFragment(turn, FRAGMENT_CHANCE.wreck);
  outcome.lootedCell = sailor.position;
}

/**
 * Un tir contre le kraken à portée. Raté, un tentacule n'attrape une marchandise que dans une
 * cale pleine. Juste après le coup d'un autre marin, il part en bordée et compte double. Le
 * coup de grâce partage la prime entre tous ceux qui l'ont touché.
 */
function fight(turn: Turn): void {
  const { sea, progress, sailor, context, outcome } = turn;
  const target = krakenInReach(sea, progress, sailor.position);
  if (!target) throw new ArchipelagoRefused('NOTHING_HERE');
  spendSupply(turn);
  if (context.rng.next() >= KRAKEN_HIT_CHANCE + aimBonus(sailor.ship)) {
    outcome.strike = { kraken: target.id, hit: false, broadside: false, beaten: false };
    if (holdFull(turn)) giveCheapest(turn);
    return;
  }
  const broadside = progress.krakenHits.some(({ kraken, by, at }) => kraken === target.id && by !== context.sailorId && context.now - at < BROADSIDE_MS);
  const damage = Math.min(target.left, broadside ? BROADSIDE_DAMAGE : 1);
  outcome.krakenHits = Array.from({ length: damage }, () => ({ kraken: target.id, by: context.sailorId, at: context.now }));
  const beaten = damage === target.left;
  outcome.strike = { kraken: target.id, hit: true, broadside, beaten };
  earnDoubloons(turn, KRAKEN_DOUBLOONS);
  earnRenown(turn, RENOWN.strike);
  if (!beaten) return;
  const authors = [...progress.krakenHits, ...outcome.krakenHits].filter(({ kraken }) => kraken === target.id).map(({ by }) => by);
  outcome.bounty = bountyShares(authors, KRAKEN_BOUNTY[sea.size]);
  earnDoubloons(turn, (outcome.bounty.get(context.sailorId) ?? 0) + KRAKEN_SLAYER_DOUBLOONS);
  earnRenown(turn, RENOWN.slayer);
}

/** Une attaque contre le rôdeur à portée, une victoire par jour sur chacun. Chacun a sa règle : voir `FOE_RULES`. */
function hunt(turn: Turn): void {
  const { sea, progress, sailor, context, outcome } = turn;
  const foe = foeInReach(sea, progress, sailor, context);
  if (!foe) throw new ArchipelagoRefused('NOTHING_HERE');
  if (sailor.hunts[foe.id] === context.dayKey) throw new ArchipelagoRefused('ALREADY_HUNTED');
  const rules = FOE_RULES[foe.kind];
  if (sailor.supplies < rules.supplies) throw new ArchipelagoRefused('NO_SUPPLIES');
  sailor.supplies -= rules.supplies;
  const won = context.rng.next() < rules.chance + aimBonus(sailor.ship);
  const burned = won ? 0 : Math.min(rules.burns, sailor.supplies);
  sailor.supplies -= burned;
  outcome.hunt = { foe: foe.kind, won, burned };
  if (!won) {
    if (rules.burns === 0 && holdFull(turn)) giveCheapest(turn);
    return;
  }
  sailor.hunts[foe.id] = context.dayKey;
  earnDoubloons(turn, rules.doubloons);
  earnRenown(turn, RENOWN.victory);
  if (rules.loot) takeLoot(turn, rules.loot);
  if (rules.fragment) rollFragment(turn, 1);
}

/** Repousser un assaillant de la ville assiégée. Le dernier lève le siège et partage la prime entre les défenseurs. */
function defend(turn: Turn, village: Island): void {
  const { sea, progress, sailor, context, outcome } = turn;
  const siege = isTown(sea, village) ? siegeOf(sea, progress, context.dayKey) : null;
  if (!siege) throw new ArchipelagoRefused('NOTHING_HERE');
  spendSupply(turn);
  const hit = context.rng.next() < RAID_HIT_CHANCE + aimBonus(sailor.ship);
  outcome.raid = { hit, repelled: hit && siege.left === 1 };
  if (!hit) {
    if (holdFull(turn)) giveCheapest(turn);
    return;
  }
  outcome.raidHits = [{ day: context.dayKey, by: context.sailorId }];
  earnDoubloons(turn, RAID_DOUBLOONS);
  earnRenown(turn, RENOWN.defense);
  if (!outcome.raid.repelled) return;
  const authors = [...progress.raidHits, ...outcome.raidHits].filter(({ day }) => day === context.dayKey).map(({ by }) => by);
  outcome.bounty = bountyShares(authors, RAID_BOUNTY[sea.size]);
  earnDoubloons(turn, outcome.bounty.get(context.sailorId) ?? 0);
}

/** La ville assiégée ne commerce plus. */
function requireTrade({ sea, progress, context }: Turn, village: Island): void {
  if (isTown(sea, village) && siegeOf(sea, progress, context.dayKey)) throw new ArchipelagoRefused('BESIEGED');
}

/** Ce que le geste a vaincu, pour le bestiaire. */
export const beastsOf = ({ strike, hunt }: Pick<ArchipelagoOutcome, 'strike' | 'hunt'>): BeastKind[] => [
  ...(strike?.beaten ? ['KRAKEN' as const] : []),
  ...(hunt?.won ? [hunt.foe] : []),
];

/** Inscrit au bestiaire ce que le geste a vaincu. */
function record(turn: Turn): void {
  const { sailor, outcome } = turn;
  const beasts = beastsOf(outcome);
  if (beasts.length === 0) return;
  const gain = bestiaryGain(sailor.bestiary, beasts);
  sailor.bestiary = gain.after;
  if (gain.pages.length === 0) return;
  outcome.bestiary = { pages: gain.pages, completed: gain.completed };
  earnDoubloons(turn, gain.doubloons);
  earnRenown(turn, gain.pages.length * RENOWN.page);
}

/** Compte ce que le geste apporte aux primes du jour, et paie celles qu'il remplit. */
function fulfil(turn: Turn): void {
  const { sea, progress, sailor, context, outcome } = turn;
  const gains: Partial<Record<ContractKind, number>> = {};
  if (outcome.strike?.hit) gains.KRAKEN = 1;
  if (outcome.hunt?.won) gains[outcome.hunt.foe === 'CORSAIR' ? 'CORSAIR' : 'MONSTER'] = 1;
  // Repousser un assaillant, c'est vaincre un corsaire.
  if (outcome.raid?.hit) gains.CORSAIR = (gains.CORSAIR ?? 0) + 1;
  if (Object.keys(gains).length === 0) return;
  const { counts, paid } = contractCounts(sailor, context.dayKey);
  const log: ContractLog = { day: context.dayKey, counts: { ...counts }, paid: [...paid] };
  for (const [kind, gain] of Object.entries(gains) as [ContractKind, number][]) log.counts[kind] = (log.counts[kind] ?? 0) + gain;
  for (const { kind, target, reward } of dailyContracts(sea, progress, context.dayKey)) {
    if ((log.counts[kind] ?? 0) < target || log.paid.includes(kind)) continue;
    log.paid.push(kind);
    outcome.contracts.push(kind);
    earnDoubloons(turn, reward);
    earnRenown(turn, RENOWN.contract);
  }
  sailor.contracts = log;
}

function unload({ sailor }: Turn): CargoItem[] {
  if (sailor.cargo.length === 0) throw new ArchipelagoRefused('EMPTY_CARGO');
  return sailor.cargo.splice(0);
}

function sell(turn: Turn, village: Island): void {
  requireTrade(turn, village);
  earnDoubloons(turn, cargoWorth(turn.sea, turn.progress, village, unload(turn), turn.context.dayKey));
}

function give(turn: Turn, village: Island): void {
  const { sea, progress, outcome } = turn;
  if (!townGrows(sea, progress, village)) throw new ArchipelagoRefused('NOTHING_HERE');
  requireTrade(turn, village);
  outcome.gifts = unload(turn).length;
  earnRenown(turn, outcome.gifts * RENOWN.gift);
  const reached = townStage(sea, { townGifts: progress.townGifts + outcome.gifts });
  if (reached > townStage(sea, progress)) outcome.townStage = reached;
}

/** Une photo de la baleine blanche, gratuite, une fois par jour. */
function photograph(turn: Turn): void {
  const { sea, progress, sailor, context, outcome } = turn;
  if (!whaleInReach(sea, progress, sailor.position, context.dayKey)) throw new ArchipelagoRefused('NOTHING_HERE');
  if (sailor.photoDay === context.dayKey) throw new ArchipelagoRefused('ALREADY_PHOTO');
  sailor.photoDay = context.dayKey;
  outcome.photo = { day: context.dayKey, first: progress.whalePhotoDay !== context.dayKey };
  earnRenown(turn, RENOWN.photo);
}

function light(turn: Turn, island: Island): void {
  if (turn.progress.lit.has(island.id)) throw new ArchipelagoRefused('ALREADY_LIT');
  spendSupply(turn);
  reveal(turn, cellsWithin(island.center, SEA_RULES[turn.sea.theme].lighthouseRadius));
  earnRenown(turn, RENOWN.lighthouse);
  turn.outcome.litIsland = island.id;
}

function harvest(turn: Turn, island: Island, source: 'forest' | 'ruins'): void {
  requireRoom(turn);
  markVisit(turn, island);
  spendSupply(turn);
  takeLoot(turn, source);
  rollFragment(turn, FRAGMENT_CHANCE[source]);
}

function gamble(turn: Turn, island: Island, source: 'daring' | 'volcano', chance: number): void {
  requireRoom(turn);
  markVisit(turn, island);
  spendSupply(turn);
  if (turn.context.rng.next() < chance) takeLoot(turn, source);
  else loseCargo(turn, FAILURE_LOSS);
}

function dig(turn: Turn, island: Island): void {
  if (turn.sailor.fragments < FRAGMENTS_FOR_TREASURE) throw new ArchipelagoRefused('MISSING_FRAGMENTS');
  markVisit(turn, island);
  spendSupply(turn);
  turn.sailor.fragments -= FRAGMENTS_FOR_TREASURE;
  earnDoubloons(turn, TREASURE_DOUBLOONS);
  earnRenown(turn, RENOWN.treasure);
}

type IslandActionKind = Exclude<ArchipelagoAction['kind'], 'MOVE' | 'COURSE' | 'LOOT' | 'FIGHT' | 'HUNT' | 'MEET' | 'UPGRADE' | 'SAIL' | 'PET' | 'DECOR' | 'SOS' | 'RESCUE' | 'DIVE' | 'PHOTO'>;
const ISLAND_ACTION: Record<IslandActionKind, Island['type']> = {
  SELL: 'VILLAGE',
  GIVE: 'VILLAGE',
  DEFEND: 'VILLAGE',
  LIGHT: 'LIGHTHOUSE',
  GATHER: 'FOREST',
  SEARCH: 'RUINS',
  CLIMB: 'VOLCANO',
  DIG: 'TREASURE',
};

function perform(turn: Turn, action: ArchipelagoAction): void {
  if (action.kind === 'MEET') return meet(turn, action.choice);
  if (turn.sailor.encounter) throw new ArchipelagoRefused('ENCOUNTER');
  if (action.kind === 'MOVE') return move(turn, action.direction);
  if (action.kind === 'COURSE') return sailTo(turn, action.island);
  if (action.kind === 'LOOT') return loot(turn);
  if (action.kind === 'FIGHT') return fight(turn);
  if (action.kind === 'HUNT') return hunt(turn);
  if (action.kind === 'UPGRADE') return upgrade(turn, action.part);
  if (action.kind === 'SAIL') {
    turn.sailor.ship.sail = nextSail(turn.sailor.ship);
    return;
  }
  if (action.kind === 'PET') return callPet(turn, action.pet);
  if (action.kind === 'DECOR') return decorate(turn, action.decor);
  if (action.kind === 'SOS') return callForHelp(turn);
  if (action.kind === 'RESCUE') return rescue(turn);
  if (action.kind === 'DIVE') return dive(turn);
  if (action.kind === 'PHOTO') return photograph(turn);
  const island = islandAt(turn.sea, turn.sailor.position);
  if (island?.type !== ISLAND_ACTION[action.kind]) throw new ArchipelagoRefused('NOTHING_HERE');
  switch (action.kind) {
    case 'SELL': return sell(turn, island);
    case 'GIVE': return give(turn, island);
    case 'DEFEND': return defend(turn, island);
    case 'LIGHT': return light(turn, island);
    case 'GATHER': return harvest(turn, island, 'forest');
    case 'SEARCH': return action.daring ? gamble(turn, island, 'daring', DARING_CHANCE) : harvest(turn, island, 'ruins');
    case 'CLIMB': return gamble(turn, island, 'volcano', CLIMB_CHANCE);
    case 'DIG': return dig(turn, island);
  }
}

export function resolveAction(
  sea: Sea,
  progress: SeaProgress,
  sailor: Sailor,
  action: ArchipelagoAction,
  context: ArchipelagoContext,
): { sailor: Sailor; outcome: ArchipelagoOutcome } {
  const rested = refillSupplies(sailor, context.now);
  const turn: Turn = {
    sea,
    progress,
    context,
    sailor: { ...rested, cargo: [...rested.cargo], visits: { ...rested.visits }, ship: { ...rested.ship }, hunts: { ...rested.hunts } },
    outcome: {
      doubloons: 0, gained: [], lost: [], fragments: 0, supplies: 0, renown: 0, revealed: [], foundIslands: [], litIsland: null, lootedCell: null, meeting: null,
      sightedKraken: false, strike: null, krakenHits: [], bounty: null, raidHits: [], raid: null, hunt: null, contracts: [], bestiary: null,
      rescued: null, dive: null, gifts: 0, townStage: null, photo: null, course: null,
    },
  };
  perform(turn, action);
  fulfil(turn);
  record(turn);
  return { sailor: turn.sailor, outcome: turn.outcome };
}

/** Ce que propose la carte. Les achats du bateau et la plongée ont leur écran. */
const ALL_ACTIONS: readonly ArchipelagoAction[] = [
  ...Array.from({ length: DIRECTION_COUNT }, (_, direction) => ({ kind: 'MOVE' as const, direction })),
  { kind: 'LOOT' },
  { kind: 'FIGHT' },
  { kind: 'HUNT' },
  { kind: 'PHOTO' },
  { kind: 'RESCUE' },
  { kind: 'SOS' },
  { kind: 'SELL' },
  { kind: 'GIVE' },
  { kind: 'DEFEND' },
  { kind: 'LIGHT' },
  { kind: 'GATHER' },
  { kind: 'SEARCH', daring: false },
  { kind: 'SEARCH', daring: true },
  { kind: 'CLIMB' },
  { kind: 'DIG' },
  { kind: 'MEET', choice: 0 },
  { kind: 'MEET', choice: 1 },
];

/**
 * Ce qui empêche une action, ou `null` si elle est possible. Elle est essayée pour de vrai sur
 * une copie du hasard : les boutons ne peuvent pas diverger des règles.
 */
export function actionRefusal(sea: Sea, progress: SeaProgress, sailor: Sailor, action: ArchipelagoAction, context: ArchipelagoContext): RefusalCode | null {
  try {
    resolveAction(sea, progress, sailor, action, { ...context, rng: context.rng.fork() });
    return null;
  } catch (error) {
    if (error instanceof ArchipelagoRefused) return error.code;
    throw error;
  }
}

export function availableActions(sea: Sea, progress: SeaProgress, sailor: Sailor, context: ArchipelagoContext): ArchipelagoAction[] {
  return ALL_ACTIONS.filter((action) => actionRefusal(sea, progress, sailor, action, context) === null);
}

/** Ce qu'offre une île, possible ou non : l'écran dit alors pourquoi. La défense ne s'offre qu'en ville assiégée. */
export function islandActions(sea: Sea, progress: SeaProgress, island: Island, dayKey: string): ArchipelagoAction[] {
  return ALL_ACTIONS.filter((action) => (
    action.kind in ISLAND_ACTION && ISLAND_ACTION[action.kind as IslandActionKind] === island.type
    && (action.kind !== 'GIVE' || townGrows(sea, progress, island))
    && (action.kind !== 'DEFEND' || (isTown(sea, island) && siegeOf(sea, progress, dayKey) !== null))
  ));
}
