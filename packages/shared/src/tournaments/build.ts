/**
 * Moteur des tournois, sans base ni Discord : à partir des phases, des
 * participants et des résultats saisis par le staff, il recalcule tout le
 * tableau (qui joue quel match, qui passe à la phase suivante) et le classement.
 */
import { MatchContext, placeFromKeys, type PhaseInput, type PhaseOutcome } from './context.js';
import { tournamentFlow, type TournamentFlowNode } from './flow.js';
import { doubleElimination, singleElimination } from './elimination.js';
import { groupStage } from './groups.js';
import { heatsStage } from './heats.js';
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
    case 'HEATS': return heatsStage({ ...input, phase });
  }
}

/** Places réservées aux futurs qualifiés, numérotées comme leurs têtes de série. */
const placeholders = (phase: number, count: number): TournamentEntrant[] =>
  Array.from({ length: count }, (_, i) => ({ id: `?${phase}-${i + 1}`, name: '', seed: i + 1, placeholder: true }));

const bySeed = (a: TournamentEntrant, b: TournamentEntrant) => a.seed - b.seed;

const allMatches = (views: TournamentPhaseView[]) => views.flatMap((v) => v.stages.flatMap((s) => s.rounds.flat()));

/** Une phase de moins de deux joueurs ne se joue pas : son classement est connu d'emblée. */
const idle = (entrants: TournamentEntrant[]): PhaseOutcome => ({
  stages: [],
  keys: new Map(entrants.map((e) => [e.id, -e.seed])),
  order: [...entrants],
  layout: 'auto',
});

/** Recalcule tout le tournoi. `entrants` : les inscrits retenus, avec leur tête de série. */
export function buildTournament(phases: TournamentPhase[], entrants: TournamentEntrant[], results: StoredTournamentResult[]): TournamentBoard {
  const ctx = new MatchContext(results);
  const flow = tournamentFlow(phases, entrants.length);
  const registered = [...entrants].sort(bySeed);
  const views: TournamentPhaseView[] = [];
  const outcomes: PhaseOutcome[] = [];

  phases.forEach((phase, index) => {
    const { phase: from, first } = phase.source;
    const count = flow.phases[index].plays;
    const order = from === null ? registered : outcomes[from].order;
    const current = order
      ? order.slice(first - 1, first - 1 + count).map((e, i) => ({ ...e, seed: i + 1 }))
      : placeholders(index, count);
    const known = current.every((e) => !e.placeholder);
    const outcome: PhaseOutcome = current.length >= 2
      ? runPhase({ ctx, index, phase, entrants: current })
      : known ? idle(current) : { stages: [], keys: new Map(), order: null, layout: 'auto' };
    if (current.length < 2 && phase.layout) outcome.layout = 'ignored';
    outcomes.push(outcome);
    views.push({
      index,
      kind: phase.kind,
      name: phase.name,
      entrants: current,
      known,
      complete: outcome.order !== null,
      layout: outcome.layout,
      stages: outcome.stages,
      flow: flow.phases[index],
    });
  });

  /**
   * Place finale : celle de la dernière phase jouée, décalée de la base de cette phase.
   * Ceux qui partent dans une autre tranche finissent devant ceux qui restent, d'où le
   * saut après la tranche en cas d'égalité à son seuil. Tant qu'une phase tourne, une
   * place qui pourrait encore partir ailleurs reste inconnue.
   */
  const placeIn = (node: TournamentFlowNode, ids: string[], outcome: Pick<PhaseOutcome, 'keys' | 'order'>, id: string): number | null => {
    if (outcome.order) {
      const rank = outcome.order.findIndex((e) => e.id === id) + 1;
      const route = node.routes.find((r) => rank >= r.first && rank <= r.last);
      if (route) return placeInPhase(route.to, id);
      let place = placeFromKeys(ids, outcome.keys, id) ?? rank;
      for (const r of [...node.routes].sort((a, b) => a.first - b.first)) if (place >= r.first && place <= r.last) place = r.last + 1;
      return node.base + place;
    }
    const place = placeFromKeys(ids, outcome.keys, id);
    if (place === null) return null;
    const tied = ids.filter((other) => outcome.keys.get(other) === outcome.keys.get(id)).length;
    const open = node.routes.some((r) => r.first <= place + tied - 1 && r.last >= place);
    return open ? null : node.base + place;
  };
  const placeInPhase = (index: number, id: string): number | null =>
    placeIn(flow.phases[index], views[index].entrants.map((e) => e.id), outcomes[index], id);
  const registeredIds = registered.map((e) => e.id);
  const placement = (id: string) => placeIn(flow.entrants, registeredIds, { keys: new Map(), order: registered }, id);

  const totals = tallyDuels(allMatches(views));
  const points = tallyPoints(views);
  const standings: TournamentStandingRow[] = entrants
    .map((entrant) => {
      const { wins, losses, setsWon, setsLost } = tallyOf(totals, entrant.id);
      return { entrant, placement: placement(entrant.id), wins, losses, setsWon, setsLost, points: points.get(entrant.id) ?? 0 };
    })
    .sort((a, b) => (a.placement ?? 0) - (b.placement ?? 0) || compareByRecord(totals)(a.entrant, b.entrant));

  const complete = views.every((view) => view.complete);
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
