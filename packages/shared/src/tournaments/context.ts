import { winsNeeded } from './seeding.js';
import type {
  StoredTournamentResult,
  TournamentEntrant,
  TournamentLayout,
  TournamentMatch,
  TournamentPhase,
  TournamentPhaseView,
  TournamentStage,
} from './types.js';

/** Une place du tableau : un participant connu, une place vide (exemption) ou un vainqueur encore inconnu. */
export type Slot = { entrant: TournamentEntrant | null; known: boolean };
export const EMPTY: Slot = { entrant: null, known: true };
export const PENDING: Slot = { entrant: null, known: false };
/** Une place réservée à un futur qualifié s'affiche, mais ne se joue pas encore. */
export const filled = (entrant: TournamentEntrant): Slot => ({ entrant, known: !entrant.placeholder });

export type DuelOutcome = { match: TournamentMatch; winner: Slot; loser: Slot };

const resultKey = (phase: number, stage: string, round: number, position: number) => `${phase}:${stage}:${round}:${position}`;

const sameIds = (stored: StoredTournamentResult, ids: string[]) =>
  stored.entrantIds.length === ids.length && stored.entrantIds.every((id, i) => id === ids[i]);

/** Places 1..n, chacune une seule fois. */
export const isPlacePermutation = (places: number[], size: number) =>
  places.length === size && places.every((p) => Number.isInteger(p) && p >= 1 && p <= size) && new Set(places).size === size;

/** Joue les matchs du tournoi un à un, en relisant les résultats saisis. */
export class MatchContext {
  private number = 0;
  private readonly results: Map<string, StoredTournamentResult>;

  constructor(results: StoredTournamentResult[]) {
    this.results = new Map(results.map((r) => [resultKey(r.phase, r.stage, r.round, r.position), r]));
  }

  private open(phase: number, stage: string, round: number, position: number, kind: TournamentMatch['kind'], bestOf: number, slots: (TournamentEntrant | null)[]): TournamentMatch {
    return { phase, stage, round, position, number: ++this.number, kind, bestOf, slots, scores: null, winner: null, status: 'waiting' };
  }

  private stored(match: TournamentMatch, ids: string[]) {
    const stored = this.results.get(resultKey(match.phase, match.stage, match.round, match.position));
    return stored && sameIds(stored, ids) ? stored : null;
  }

  duel(phase: number, stage: string, round: number, position: number, a: Slot, b: Slot, bestOf: number): DuelOutcome {
    const match = this.open(phase, stage, round, position, 'duel', bestOf, [a.entrant, b.entrant]);
    if (!a.known || !b.known) return { match, winner: PENDING, loser: PENDING };
    if (!a.entrant || !b.entrant) {
      match.status = 'bye';
      match.winner = a.entrant ? 0 : b.entrant ? 1 : null;
      return { match, winner: a.entrant ? a : b, loser: EMPTY };
    }

    match.status = 'ready';
    const stored = this.stored(match, [a.entrant.id, b.entrant.id]);
    if (!stored || stored.scores.length !== 2) return { match, winner: PENDING, loser: PENDING };
    const [score1, score2] = stored.scores;
    const need = winsNeeded(bestOf);
    const winner = score1 >= need && score1 > score2 ? 0 : score2 >= need && score2 > score1 ? 1 : null;
    if (winner === null) return { match, winner: PENDING, loser: PENDING };

    match.scores = [score1, score2];
    match.winner = winner;
    match.status = 'done';
    return winner === 0 ? { match, winner: a, loser: b } : { match, winner: b, loser: a };
  }

  /** Manche à points : le staff saisit la place de chacun. */
  heat(phase: number, stage: string, round: number, position: number, members: TournamentEntrant[]): TournamentMatch {
    const match = this.open(phase, stage, round, position, 'heat', 1, members);
    if (members.some((m) => m.placeholder)) return match;
    match.status = 'ready';
    const stored = this.stored(match, members.map((m) => m.id));
    if (!stored || !isPlacePermutation(stored.scores, members.length)) return match;
    match.scores = [...stored.scores];
    match.winner = stored.scores.indexOf(1);
    match.status = 'done';
    return match;
  }
}

export const isSettled = (match: TournamentMatch) => match.status === 'done' || match.status === 'bye';

/** Ce que chaque format rend au moteur. */
export type PhaseOutcome = {
  stages: TournamentStage[];
  /** Plus la clé est haute, mieux le participant a fini ; absente = encore en lice. */
  keys: Map<string, number>;
  /** Classement complet de la phase une fois terminée, du premier au dernier. */
  order: TournamentEntrant[] | null;
  layout: TournamentPhaseView['layout'];
};

export type PhaseInput<P extends TournamentPhase = TournamentPhase> = {
  ctx: MatchContext;
  index: number;
  phase: P;
  /** Triés par tête de série. */
  entrants: TournamentEntrant[];
};

/** Place = 1 + participants qui ont fini devant, en comptant ceux encore en lice : ils finiront devant. */
export function placeFromKeys(ids: string[], keys: Map<string, number>, id: string): number | null {
  const key = keys.get(id);
  if (key === undefined) return null;
  return 1 + ids.filter((other) => {
    const otherKey = keys.get(other);
    return otherKey === undefined || otherKey > key;
  }).length;
}

/** Classement complet à partir des clés (tête de série en dernier recours), ou null si quelqu'un est encore en lice. */
export function orderFromKeys(entrants: TournamentEntrant[], keys: Map<string, number>): TournamentEntrant[] | null {
  if (entrants.some((e) => !keys.has(e.id))) return null;
  return [...entrants].sort((a, b) => keys.get(b.id)! - keys.get(a.id)! || a.seed - b.seed);
}

/**
 * Affiches du staff, si elles couvrent exactement les participants de la
 * phase (chacun une fois). pairs : salles de deux places, une vide au plus.
 */
export function resolveLayout(
  layout: TournamentLayout | null,
  entrants: TournamentEntrant[],
  shape: 'pairs' | 'rooms',
  minRoomSize = 1,
): { rooms: (TournamentEntrant | null)[][] | null; status: PhaseOutcome['layout'] } {
  if (!layout) return { rooms: null, status: 'auto' };
  const byId = new Map(entrants.map((e) => [e.id, e]));
  const seen = new Set<string>();
  const rooms: (TournamentEntrant | null)[][] = [];
  for (const room of layout) {
    if (shape === 'pairs' ? room.length !== 2 || room.every((id) => id === null) : room.length < minRoomSize || room.includes(null)) {
      return { rooms: null, status: 'ignored' };
    }
    const resolved: (TournamentEntrant | null)[] = [];
    for (const id of room) {
      if (id === null) { resolved.push(null); continue; }
      const entrant = byId.get(id);
      if (!entrant || entrant.placeholder || seen.has(id)) return { rooms: null, status: 'ignored' };
      seen.add(id);
      resolved.push(entrant);
    }
    rooms.push(resolved);
  }
  return seen.size === entrants.length ? { rooms, status: 'manual' } : { rooms: null, status: 'ignored' };
}
