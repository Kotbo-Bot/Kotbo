import { isSettled, resolveLayout, type PhaseInput, type PhaseOutcome } from './context.js';
import { serpentine } from './seeding.js';
import type { TournamentEntrant, TournamentMatch, TournamentPhase, TournamentTableRow } from './types.js';

export const POINTS_STAGE_ID = 'P';

type Score = { played: number; firsts: number; points: number };

/** Salons fixes pour toute la phase, plusieurs manches chacun ; les points de chaque place s'additionnent. */
export function pointsStage({ ctx, index, phase, entrants }: PhaseInput<Extract<TournamentPhase, { kind: 'POINTS' }>>): PhaseOutcome {
  const manual = resolveLayout(phase.layout, entrants, 'rooms');
  const lobbies = (manual.rooms as TournamentEntrant[][] | null) ?? serpentine(entrants, Math.ceil(entrants.length / phase.lobbySize));

  const rounds: TournamentMatch[][] = Array.from({ length: phase.games }, (_, g) =>
    lobbies.map((members, l) => ctx.heat(index, POINTS_STAGE_ID, g + 1, l, members)),
  );

  const scores = new Map<string, Score>(entrants.map((e) => [e.id, { played: 0, firsts: 0, points: 0 }]));
  for (const heat of rounds.flat()) {
    if (heat.status !== 'done' || !heat.scores) continue;
    heat.scores.forEach((place, i) => {
      const score = scores.get(heat.slots[i]!.id)!;
      score.played++;
      score.points += phase.points[place - 1] ?? 0;
      if (place === 1) score.firsts++;
    });
  }

  const of = (e: TournamentEntrant) => scores.get(e.id)!;
  const order = [...entrants].sort((a, b) => of(b).points - of(a).points || of(b).firsts - of(a).firsts || a.seed - b.seed);
  const table: TournamentTableRow[] = order.map((entrant, i) => ({
    entrant,
    rank: i + 1,
    played: of(entrant).played,
    wins: of(entrant).firsts,
    losses: 0,
    setsWon: 0,
    setsLost: 0,
    points: of(entrant).points,
    buchholz: 0,
  }));

  const complete = rounds.flat().every(isSettled);
  return {
    stages: [{ id: POINTS_STAGE_ID, kind: 'points', rounds, table }],
    keys: new Map(complete ? order.map((e, i) => [e.id, -i]) : []),
    order: complete ? order : null,
    layout: manual.status,
  };
}
