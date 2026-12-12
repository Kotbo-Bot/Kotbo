import { EMPTY, PENDING, filled, isSettled, orderFromKeys, resolveLayout, type MatchContext, type PhaseInput, type PhaseOutcome, type Slot } from './context.js';
import { nextPowerOfTwo, seedOrder } from './seeding.js';
import type { TournamentEntrant, TournamentMatch, TournamentPhase, TournamentStage } from './types.js';

type Bracket = { rounds: TournamentMatch[][]; champion: Slot; losers: Slot[][] };

/** Arbre à élimination directe sur des places déjà rangées (longueur en puissance de 2). */
function playBracket(ctx: MatchContext, phase: number, stage: string, slots: Slot[], bestOf: number, finalBestOf: number | null): Bracket {
  const rounds: TournamentMatch[][] = [];
  const losers: Slot[][] = [];
  const total = Math.log2(slots.length);
  let current = slots;
  for (let round = 1; round <= total; round++) {
    const matches: TournamentMatch[] = [];
    const next: Slot[] = [];
    const roundLosers: Slot[] = [];
    const roundBestOf = round === total && finalBestOf ? finalBestOf : bestOf;
    for (let p = 0; p < current.length / 2; p++) {
      const result = ctx.duel(phase, stage, round, p, current[2 * p], current[2 * p + 1], roundBestOf);
      matches.push(result.match);
      next.push(result.winner);
      roundLosers.push(result.loser);
    }
    rounds.push(matches);
    losers.push(roundLosers);
    current = next;
  }
  return { rounds, champion: current[0], losers };
}

/** Places du premier tour : affiches du staff, sinon têtes de série dans l'ordre classique. */
function firstRoundSlots(entrants: TournamentEntrant[], phase: TournamentPhase): { slots: Slot[]; layout: PhaseOutcome['layout'] } {
  const { rooms, status } = resolveLayout(phase.layout, entrants, 'pairs');
  if (rooms) {
    const slots = rooms.flat().map((entrant) => (entrant ? filled(entrant) : EMPTY));
    const size = nextPowerOfTwo(slots.length);
    return { slots: [...slots, ...Array.from({ length: size - slots.length }, () => EMPTY)], layout: status };
  }
  const bySeed = new Map(entrants.map((e) => [e.seed, e]));
  const size = nextPowerOfTwo(Math.max(...entrants.map((e) => e.seed)));
  const slots = seedOrder(size).map((seed) => {
    const entrant = bySeed.get(seed);
    return entrant ? filled(entrant) : EMPTY;
  });
  return { slots, layout: status };
}

const eliminate = (keys: Map<string, number>, slot: Slot, key: number) => {
  if (slot.entrant && slot.known) keys.set(slot.entrant.id, key);
};

function outcome(stages: TournamentStage[], keys: Map<string, number>, entrants: TournamentEntrant[], layout: PhaseOutcome['layout']): PhaseOutcome {
  const complete = stages.every((s) => s.rounds.flat().every(isSettled));
  return { stages, keys, order: complete ? orderFromKeys(entrants, keys) : null, layout };
}

export function singleElimination({ ctx, index, phase, entrants }: PhaseInput<Extract<TournamentPhase, { kind: 'SINGLE' }>>): PhaseOutcome {
  const keys = new Map<string, number>();
  const first = firstRoundSlots(entrants, phase);
  const main = playBracket(ctx, index, 'W', first.slots, phase.bestOf, phase.finalBestOf);
  const total = main.rounds.length;
  main.losers.forEach((roundLosers, i) => roundLosers.forEach((slot) => eliminate(keys, slot, i + 1)));
  eliminate(keys, main.champion, total + 1);
  const stages: TournamentStage[] = [{ id: 'W', kind: 'bracket', rounds: main.rounds }];

  if (phase.thirdPlace && total >= 2) {
    const [a, b] = main.losers[total - 2];
    const third = ctx.duel(index, 'P3', 1, 0, a, b, phase.bestOf);
    // Le vainqueur passe juste au-dessus du perdant, qui garde sa clé de demi-finaliste.
    eliminate(keys, third.winner, total - 0.5);
    stages.push({ id: 'P3', kind: 'bracket', rounds: [[third.match]] });
  }
  return outcome(stages, keys, entrants, first.layout);
}

export function doubleElimination({ ctx, index, phase, entrants }: PhaseInput<Extract<TournamentPhase, { kind: 'DOUBLE' }>>): PhaseOutcome {
  const keys = new Map<string, number>();
  const first = firstRoundSlots(entrants, phase);
  const winners = playBracket(ctx, index, 'W', first.slots, phase.bestOf, null);
  const k = winners.losers.length;
  const rounds: TournamentMatch[][] = [];
  let current: Slot[] = winners.losers[0];

  // Arbre des perdants : un tour entre rescapés, puis un tour où arrivent les
  // perdants du tour suivant de l'arbre principal, croisés pour éviter les revanches.
  const playRound = (pairs: [Slot, Slot][]) => {
    const round = rounds.length + 1;
    const matches: TournamentMatch[] = [];
    current = pairs.map(([a, b], p) => {
      const result = ctx.duel(index, 'L', round, p, a, b, phase.bestOf);
      matches.push(result.match);
      eliminate(keys, result.loser, round);
      return result.winner;
    });
    rounds.push(matches);
  };
  const pairUp = () => playRound(Array.from({ length: current.length / 2 }, (_, p) => [current[2 * p], current[2 * p + 1]]));

  if (k >= 2) {
    pairUp();
    for (let j = 2; j <= k; j++) {
      const drops = [...winners.losers[j - 1]].reverse();
      playRound(current.map((slot, p) => [slot, drops[p]]));
      if (j < k) pairUp();
    }
  }

  const finalBestOf = phase.finalBestOf ?? phase.bestOf;
  const lowerChampion = current[0] ?? PENDING;
  let final = ctx.duel(index, 'GF', 1, 0, winners.champion, lowerChampion, finalBestOf);
  const finals = [[final.match]];
  // Revanche : le joueur du haut n'a encore jamais perdu, sa première défaite ne l'élimine pas.
  if (phase.grandFinalReset && final.match.status === 'done' && final.match.winner === 1) {
    final = ctx.duel(index, 'GF', 2, 0, winners.champion, lowerChampion, finalBestOf);
    finals.push([final.match]);
  }
  eliminate(keys, final.loser, rounds.length + 1);
  eliminate(keys, final.winner, rounds.length + 2);
  return outcome(
    [
      { id: 'W', kind: 'bracket', rounds: winners.rounds },
      { id: 'L', kind: 'bracket', rounds },
      { id: 'GF', kind: 'bracket', rounds: finals },
    ],
    keys,
    entrants,
    first.layout,
  );
}
