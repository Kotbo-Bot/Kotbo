/**
 * Moteur des tournois, sans base ni Discord : à partir des phases, des
 * participants et des résultats saisis par le staff, il recalcule tout le
 * tableau (qui joue quel match, qui passe à la phase suivante) et le classement.
 */
import { MatchContext, placeFromKeys, type PhaseInput, type PhaseOutcome } from './context.js';
import { doubleElimination, singleElimination } from './elimination.js';
import { groupStage } from './groups.js';
import { pointsStage } from './points.js';
import { swissStage } from './swiss.js';
import { compareByRecord, tallyDuels, tallyOf } from './tally.js';
import type {
  StoredTournamentResult,
  TournamentBoard,
  TournamentEntrant,
  TournamentMatch,
  TournamentPhase,
  TournamentPhaseView,
  TournamentStandingRow,
} from './types.js';

function runPhase(input: PhaseInput): PhaseOutcome {
  const { phase } = input;
  switch (phase.kind) {
    case 'SINGLE': return singleElimination({ ...input, phase });
    case 'DOUBLE': return doubleElimination({ ...input, phase });
    case 'GROUPS': return groupStage({ ...input, phase });
    case 'SWISS': return swissStage({ ...input, phase });
    case 'POINTS': return pointsStage({ ...input, phase });
  }
}

/** Places réservées aux futurs qualifiés, numérotées comme leurs têtes de série. */
const placeholders = (phase: number, count: number): TournamentEntrant[] =>
  Array.from({ length: count }, (_, i) => ({ id: `?${phase}-${i + 1}`, name: '', seed: i + 1, placeholder: true }));

const bySeed = (a: TournamentEntrant, b: TournamentEntrant) => a.seed - b.seed;

const allMatches = (views: TournamentPhaseView[]) => views.flatMap((v) => v.stages.flatMap((s) => s.rounds.flat()));

/** Recalcule tout le tournoi. `entrants` : les inscrits retenus, avec leur tête de série. */
export function buildTournament(phases: TournamentPhase[], entrants: TournamentEntrant[], results: StoredTournamentResult[]): TournamentBoard {
  const ctx = new MatchContext(results);
  const views: TournamentPhaseView[] = [];
  const outcomes: PhaseOutcome[] = [];

  phases.forEach((phase, index) => {
    let current = [...entrants].sort(bySeed);
    if (index > 0) {
      const previous = outcomes[index - 1];
      const count = Math.min(phases[index - 1].advance, views[index - 1].entrants.length);
      current = previous.order
        ? previous.order.slice(0, count).map((e, i) => ({ ...e, seed: i + 1 }))
        : placeholders(index, count);
    }
    const outcome: PhaseOutcome = current.length >= 2
      ? runPhase({ ctx, index, phase, entrants: current })
      : { stages: [], keys: new Map(), order: null, layout: phase.layout ? 'ignored' : 'auto' };
    outcomes.push(outcome);
    views.push({
      index,
      kind: phase.kind,
      name: phase.name,
      entrants: current,
      known: current.every((e) => !e.placeholder),
      complete: outcome.order !== null,
      layout: outcome.layout,
      stages: outcome.stages,
    });
  });

  // Place finale : celle de la phase où l'on s'arrête. Ceux qui passent finissent tous
  // devant ceux qui restent, d'où le plancher à advance + 1 en cas d'égalité au seuil.
  const placement = (id: string): number | null => {
    for (let k = 0; k < phases.length; k++) {
      const ids = views[k].entrants.map((e) => e.id);
      const place = placeFromKeys(ids, outcomes[k].keys, id);
      const advance = phases[k].advance;
      if (k === phases.length - 1) return place;
      if (outcomes[k].order === null) return place !== null && place > advance ? place : null;
      if (!views[k + 1].entrants.some((e) => e.id === id)) return place === null ? null : Math.max(place, advance + 1);
    }
    return null;
  };

  const totals = tallyDuels(allMatches(views));
  const points = tallyPoints(views);
  const standings: TournamentStandingRow[] = entrants
    .map((entrant) => {
      const { wins, losses, setsWon, setsLost } = tallyOf(totals, entrant.id);
      return { entrant, placement: placement(entrant.id), wins, losses, setsWon, setsLost, points: points.get(entrant.id) ?? 0 };
    })
    .sort((a, b) => (a.placement ?? 0) - (b.placement ?? 0) || compareByRecord(totals)(a.entrant, b.entrant));

  const last = views[views.length - 1];
  const complete = Boolean(last?.complete);
  const leaders = standings.filter((row) => row.placement === 1);
  return { phases: views, standings, champion: complete && leaders.length === 1 ? leaders[0].entrant : null, complete };
}

/** Points cumulés sur toutes les phases aux points. */
function tallyPoints(views: TournamentPhaseView[]) {
  const points = new Map<string, number>();
  for (const stage of views.flatMap((v) => v.stages)) {
    if (stage.kind !== 'points') continue;
    for (const row of stage.table ?? []) points.set(row.entrant.id, (points.get(row.entrant.id) ?? 0) + row.points);
  }
  return points;
}

export function findTournamentMatch(board: TournamentBoard, phase: number, stage: string, round: number, position: number): TournamentMatch | null {
  return board.phases[phase]?.stages.find((s) => s.id === stage)?.rounds[round - 1]?.find((m) => m.position === position) ?? null;
}

/** Matchs dont les participants sont connus et qui attendent leur résultat, par numéro. */
export function tournamentMatchesToPlay(board: TournamentBoard): TournamentMatch[] {
  return allMatches(board.phases)
    .filter((match) => match.status === 'ready')
    .sort((a, b) => a.number - b.number);
}
