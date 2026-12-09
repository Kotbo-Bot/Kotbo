import { filled, isSettled, resolveLayout, type PhaseInput, type PhaseOutcome } from './context.js';
import { roundRobin, serpentine } from './seeding.js';
import { compareByRecord, tallyDuels, tallyOf } from './tally.js';
import type { TournamentEntrant, TournamentPhase, TournamentStage } from './types.js';

export const groupStageId = (group: number) => `G${group}`;

/** Chacun affronte tous les membres de sa poule ; les places se partagent entre poules à rang égal. */
export function groupStage({ ctx, index, phase, entrants }: PhaseInput<Extract<TournamentPhase, { kind: 'GROUPS' }>>): PhaseOutcome {
  const manual = resolveLayout(phase.layout, entrants, 'rooms', 2);
  const groupCount = Math.min(phase.groupCount, Math.max(1, Math.floor(entrants.length / 2)));
  const groups = (manual.rooms as TournamentEntrant[][] | null) ?? serpentine(entrants, groupCount);

  const stages: TournamentStage[] = [];
  const ranked: TournamentEntrant[][] = [];
  let complete = true;
  groups.forEach((members, g) => {
    const stage = groupStageId(g);
    // Aller, puis retour sur les mêmes journées, places inversées.
    const firstLeg = roundRobin(members);
    const days = phase.legs === 2 ? [...firstLeg, ...firstLeg.map((pairs) => pairs.map(([a, b]): [TournamentEntrant, TournamentEntrant] => [b, a]))] : firstLeg;
    const rounds = days.map((pairs, day) =>
      pairs.map(([a, b], p) => ctx.duel(index, stage, day + 1, p, filled(a), filled(b), phase.bestOf).match),
    );
    const matches = rounds.flat();
    const totals = tallyDuels(matches);
    const order = [...members].sort(compareByRecord(totals));
    complete &&= matches.every(isSettled);
    ranked.push(order);
    stages.push({
      id: stage,
      kind: 'group',
      rounds,
      table: order.map((entrant, i) => ({ entrant, rank: i + 1, ...tallyOf(totals, entrant.id), points: 0, buchholz: 0 })),
    });
  });

  const keys = new Map<string, number>();
  if (!complete) return { stages, keys, order: null, layout: manual.status };

  // Tous les premiers de poule, puis tous les deuxièmes… départagés entre poules par leur bilan.
  const totals = tallyDuels(stages.flatMap((s) => s.rounds.flat()));
  const depth = Math.max(...ranked.map((order) => order.length));
  const order: TournamentEntrant[] = [];
  for (let rank = 0; rank < depth; rank++) {
    const sameRank = ranked.flatMap((group) => (group[rank] ? [group[rank]] : []));
    sameRank.forEach((entrant) => keys.set(entrant.id, -rank));
    order.push(...sameRank.sort(compareByRecord(totals)));
  }
  return { stages, keys, order, layout: manual.status };
}
