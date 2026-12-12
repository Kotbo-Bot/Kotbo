import { EMPTY, PENDING, filled, isSettled, resolveLayout, type PhaseInput, type PhaseOutcome, type Slot } from './context.js';
import { tallyDuels, tallyOf, type Tally } from './tally.js';
import type { TournamentEntrant, TournamentMatch, TournamentPhase, TournamentTableRow } from './types.js';

export const SWISS_STAGE_ID = 'S';
/** Au-delà, on renonce à éviter les revanches plutôt que de chercher longtemps. */
const PAIRING_BUDGET = 20_000;

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Autant de rondes qu'il en faut pour qu'un seul joueur reste invaincu, sans dépasser n - 1. */
export function swissRoundCount(rounds: number, entrantCount: number) {
  const max = Math.max(1, entrantCount - 1);
  return Math.min(max, rounds > 0 ? rounds : Math.ceil(Math.log2(Math.max(2, entrantCount))));
}

/** Première ronde : moitié haute contre moitié basse (1 contre n/2 + 1…), la dernière tête de série exemptée si impair. */
function firstRound(entrants: TournamentEntrant[]): [Slot, Slot][] {
  const playing = entrants.length % 2 ? entrants.slice(0, -1) : entrants;
  const half = playing.length / 2;
  const pairs: [Slot, Slot][] = Array.from({ length: half }, (_, i) => [filled(playing[i]), filled(playing[i + half])]);
  if (playing.length < entrants.length) pairs.push([filled(entrants[entrants.length - 1]), EMPTY]);
  return pairs;
}

/** Appariement dans l'ordre du classement, sans revanche si possible (retour arrière borné). */
function pairWithoutRematch(order: TournamentEntrant[], played: Set<string>): [TournamentEntrant, TournamentEntrant][] | null {
  let budget = PAIRING_BUDGET;
  const used = order.map(() => false);
  const pairs: [TournamentEntrant, TournamentEntrant][] = [];
  const solve = (): boolean => {
    const i = used.indexOf(false);
    if (i === -1) return true;
    used[i] = true;
    for (let j = i + 1; j < order.length && budget > 0; j++) {
      if (used[j] || played.has(pairKey(order[i].id, order[j].id))) continue;
      budget--;
      used[j] = true;
      pairs.push([order[i], order[j]]);
      if (solve()) return true;
      used[j] = false;
      pairs.pop();
    }
    used[i] = false;
    return false;
  };
  return solve() ? pairs : null;
}

function nextRound(entrants: TournamentEntrant[], wins: (id: string) => number, played: Set<string>, byes: Set<string>): [Slot, Slot][] {
  const order = [...entrants].sort((a, b) => wins(b.id) - wins(a.id) || a.seed - b.seed);
  const pairs: [Slot, Slot][] = [];
  if (order.length % 2) {
    // L'exemption va au moins bien classé qui n'en a pas encore eu.
    let i = order.length - 1;
    while (i > 0 && byes.has(order[i].id)) i--;
    pairs.push([filled(order[i]), EMPTY]);
    order.splice(i, 1);
  }
  const fair = pairWithoutRematch(order, played)
    ?? Array.from({ length: order.length / 2 }, (_, p): [TournamentEntrant, TournamentEntrant] => [order[2 * p], order[2 * p + 1]]);
  return [...fair.map(([a, b]): [Slot, Slot] => [filled(a), filled(b)]), ...pairs];
}

/** Bilan suisse : une exemption vaut une victoire. */
function swissTotals(matches: TournamentMatch[]) {
  const totals = tallyDuels(matches);
  const byes = new Set<string>();
  for (const m of matches) {
    if (m.status !== 'bye' || m.winner === null) continue;
    const id = m.slots[m.winner]!.id;
    byes.add(id);
    totals.set(id, { ...tallyOf(totals, id), wins: tallyOf(totals, id).wins + 1 });
  }
  return { totals, byes };
}

function buchholz(matches: TournamentMatch[], totals: Map<string, Tally>) {
  const scores = new Map<string, number>();
  for (const m of matches) {
    if (m.status !== 'done') continue;
    const [a, b] = m.slots as TournamentEntrant[];
    scores.set(a.id, (scores.get(a.id) ?? 0) + tallyOf(totals, b.id).wins);
    scores.set(b.id, (scores.get(b.id) ?? 0) + tallyOf(totals, a.id).wins);
  }
  return scores;
}

/** Plusieurs rondes sans élimination ; chaque ronde oppose des joueurs au bilan proche. */
export function swissStage({ ctx, index, phase, entrants }: PhaseInput<Extract<TournamentPhase, { kind: 'SWISS' }>>): PhaseOutcome {
  const known = entrants.every((e) => !e.placeholder);
  const manual = resolveLayout(phase.layout, entrants, 'pairs');
  const roundCount = swissRoundCount(phase.rounds, entrants.length);
  const rounds: TournamentMatch[][] = [];
  let previousSettled = true;

  for (let round = 1; round <= roundCount; round++) {
    const earlier = rounds.flat();
    let pairs: [Slot, Slot][];
    if (round === 1) {
      pairs = manual.rooms ? manual.rooms.map(([a, b]): [Slot, Slot] => [a ? filled(a) : EMPTY, b ? filled(b) : EMPTY]) : firstRound(entrants);
    } else if (known && previousSettled) {
      const { totals, byes } = swissTotals(earlier);
      const played = new Set(earlier.filter((m) => m.status === 'done').map((m) => pairKey(m.slots[0]!.id, m.slots[1]!.id)));
      pairs = nextRound(entrants, (id) => tallyOf(totals, id).wins, played, byes);
    } else {
      pairs = Array.from({ length: Math.ceil(entrants.length / 2) }, (): [Slot, Slot] => [PENDING, PENDING]);
    }
    const roundMatches = pairs.map(([a, b], p) => ctx.duel(index, SWISS_STAGE_ID, round, p, a, b, phase.bestOf).match);
    previousSettled &&= roundMatches.every(isSettled);
    rounds.push(roundMatches);
  }

  const matches = rounds.flat();
  const { totals } = swissTotals(matches);
  const tiebreak = buchholz(matches, totals);
  const record = (e: TournamentEntrant) => tallyOf(totals, e.id);
  const order = [...entrants].sort((a, b) =>
    record(b).wins - record(a).wins
    || (tiebreak.get(b.id) ?? 0) - (tiebreak.get(a.id) ?? 0)
    || (record(b).setsWon - record(b).setsLost) - (record(a).setsWon - record(a).setsLost)
    || record(b).setsWon - record(a).setsWon
    || a.seed - b.seed,
  );
  const table: TournamentTableRow[] = order.map((entrant, i) => ({
    entrant, rank: i + 1, ...record(entrant), points: 0, buchholz: tiebreak.get(entrant.id) ?? 0,
  }));

  const complete = known && matches.every(isSettled);
  const keys = new Map<string, number>(complete ? order.map((e, i) => [e.id, -i]) : []);
  return {
    stages: [{ id: SWISS_STAGE_ID, kind: 'swiss', rounds, table }],
    keys,
    order: complete ? order : null,
    layout: manual.status,
  };
}
