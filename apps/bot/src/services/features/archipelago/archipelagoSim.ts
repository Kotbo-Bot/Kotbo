/**
 * Simulateur d'équilibrage : des marins automatiques explorent une mer avec le vrai moteur,
 * pour estimer combien de jours elle dure et ce qu'une journée rapporte.
 *
 * Le marin file vers les nuages les plus proches, s'arrête aux îles qu'il longe et rentre
 * vendre quand sa cale se remplit. Un vrai joueur flânera davantage : l'ordre de grandeur
 * compte, pas la décimale.
 */

import { SeededRng } from '../../../utils/seededRng.js';
import {
  applyOutcome,
  availableActions,
  createProgress,
  createSailor,
  explorationPercent,
  krakenBars,
  krakenInReach,
  nextTownStep,
  resolveAction,
  townStage,
  type ArchipelagoAction,
  type ArchipelagoContext,
  type Sailor,
  type SeaProgress,
} from './archipelagoEngine.js';
import { generateSea, neighbors, townOf, type IslandType, type Sea, type SeaSize, type SeaTheme } from './archipelagoMap.js';
import { NEW_SHIP, cargoMax, type Ship } from './archipelagoShip.js';

export type ArchipelagoSimInput = {
  size: SeaSize;
  /** Ensoleillée par défaut. */
  theme?: SeaTheme;
  sailors: number;
  seed: number;
  /** Chance qu'un marin joue un jour donné ; il y dépense alors tous ses vivres. */
  attendance: number;
  /** L'explorateur chasse les nuages, le récolteur fait le tour des îles qui rapportent. */
  style: 'EXPLORER' | 'HARVESTER';
  /** Bateau de chaque marin, neuf par défaut. */
  ship?: Ship;
};

/** `doubloonsPerDay` : doublons gagnés par marin et par jour où il joue vraiment. `town` : étape de la ville, `gifts` : ce qu'elle a reçu. */
export type ArchipelagoSimReport = { days: number; percent: number; doubloonsPerDay: number; town: number; gifts: number };

const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS_MAX = 120;
/** Un courant est gratuit : ce plafond évite de tourner sans fin dans une boucle de courants. */
const STEPS_MAX = 40;
const HARVEST_TYPES: readonly IslandType[] = ['FOREST', 'RUINS', 'VOLCANO'];
/** Places libres sous lesquelles le marin rentre vendre. */
const HOME_MARGIN = 2;
/** Un marin sur trois rapporte ses cales à la ville au lieu de les vendre au plus près. */
const DONOR_EVERY = 3;

/** Première direction du plus court chemin en mer vers une case qui convient. */
function directionTo(sea: Sea, progress: SeaProgress, from: string, reached: (key: string) => boolean, rng: SeededRng): number | null {
  const first = new Map<string, number>();
  const queue: string[] = [];
  const offset = rng.int(6);
  const visit = (key: string, direction: number) => {
    if (key === from || first.has(key) || sea.cells.get(key)?.islandId !== null || krakenBars(sea, progress, key)) return;
    first.set(key, direction);
    queue.push(key);
  };
  const start = neighbors(from);
  for (let index = 0; index < start.length; index++) visit(start[(index + offset) % 6], (index + offset) % 6);
  for (let index = 0; index < queue.length; index++) {
    const key = queue[index];
    if (reached(key)) return first.get(key)!;
    for (const next of neighbors(key)) visit(next, first.get(key)!);
  }
  return null;
}

function chooseAction(sea: Sea, progress: SeaProgress, sailor: Sailor, offered: ArchipelagoAction[], context: ArchipelagoContext, style: ArchipelagoSimInput['style'], donor: boolean): ArchipelagoAction | null {
  const { rng, dayKey } = context;
  const gives = donor && nextTownStep(sea, progress) !== null;
  const here = offered.filter(({ kind }) => kind !== 'MOVE' && kind !== (gives ? 'SELL' : 'GIVE'));
  if (here.length > 0) return rng.pick(here);

  const borders = (key: string, match: (next: string) => boolean) => neighbors(key).some(match);
  const isKnown = (key: string, types: readonly IslandType[]) => {
    const id = sea.cells.get(key)?.islandId;
    return id != null && progress.discovered.has(key) && types.includes(sea.islands[id].type) && sailor.visits[id] !== dayKey;
  };
  const isHidden = (key: string) => sea.cells.has(key) && !progress.discovered.has(key);
  const toward = (types: readonly IslandType[]) => directionTo(sea, progress, sailor.position, (key) => borders(key, (next) => isKnown(next, types)), rng);
  const home = sailor.cargo.length >= cargoMax(sailor.ship) - HOME_MARGIN
    ? gives ? directionTo(sea, progress, sailor.position, (key) => borders(key, (next) => townOf(sea).cells.includes(next)), rng) : toward(['VILLAGE'])
    : null;
  const harvest = style === 'HARVESTER' ? toward(HARVEST_TYPES) : null;
  const direction = home ?? harvest
    ?? directionTo(sea, progress, sailor.position, (key) => borders(key, isHidden), rng)
    ?? directionTo(sea, progress, sailor.position, (key) => krakenInReach(sea, progress, key) !== null, rng);
  return offered.find((action) => action.kind === 'MOVE' && action.direction === direction) ?? null;
}

export function simulateArchipelago(input: ArchipelagoSimInput): ArchipelagoSimReport {
  const sea = generateSea(input.seed, input.size, input.theme);
  const progress = createProgress(sea);
  const rng = new SeededRng(input.seed ^ 0x5bd1e995);
  const crew = Array.from({ length: input.sailors }, () => ({ ...createSailor(sea, 0), ship: input.ship ?? NEW_SHIP }));
  let doubloons = 0;
  let played = 0;
  let day = 0;

  for (; day < DAYS_MAX && explorationPercent(sea, progress) < 100; day++) {
    for (let index = 0; index < crew.length; index++) {
      if (rng.next() >= input.attendance) continue;
      played++;
      const context: ArchipelagoContext = { now: day * DAY_MS, dayKey: String(day), rng, sailorId: String(index) };
      for (let step = 0; step < STEPS_MAX; step++) {
        const offered = availableActions(sea, progress, crew[index], context);
        const action = chooseAction(sea, progress, crew[index], offered, context, input.style, index % DONOR_EVERY === 0);
        if (!action) break;
        const result = resolveAction(sea, progress, crew[index], action, context);
        applyOutcome(progress, String(index), result.outcome);
        crew[index] = result.sailor;
        doubloons += result.outcome.doubloons;
        for (const [sailorId, share] of result.outcome.bounty ?? []) if (sailorId !== context.sailorId) doubloons += share;
      }
    }
  }

  return { days: day, percent: explorationPercent(sea, progress), doubloonsPerDay: doubloons / Math.max(1, played), town: townStage(sea, progress), gifts: progress.townGifts };
}
