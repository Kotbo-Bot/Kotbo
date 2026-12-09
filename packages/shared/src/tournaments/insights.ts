/**
 * Ce que le studio dit d'un format en clair : combien de matchs, combien de tours
 * au plus pour un joueur, et les réglages qui tombent mal avec une correction prête.
 */
import type { TournamentFlow } from './flow.js';
import { nextPowerOfTwo } from './seeding.js';
import type { TournamentBoard, TournamentPhase, TournamentPhaseView } from './types.js';

export type TournamentSummary = { matches: number; rounds: number };

/** Tours d'une phase pour celui qui va au bout ; en double élimination, l'arbre des perdants puis la finale. */
function phaseRounds(view: TournamentPhaseView): number {
  const length = (id: string) => view.stages.find((stage) => stage.id === id)?.rounds.length ?? 0;
  if (view.kind === 'DOUBLE') return Math.max(length('W'), length('L')) + length('GF');
  return Math.max(0, ...view.stages.map((stage) => stage.rounds.length));
}

/** Matchs à jouer (les exemptions n'en sont pas) et tours du plus long chemin d'un joueur. */
export function tournamentSummary(board: TournamentBoard): TournamentSummary {
  const matches = board.phases.flatMap((view) => view.stages.flatMap((stage) => stage.rounds.flat())).filter((match) => match.status !== 'bye').length;
  const depth: number[] = [];
  board.phases.forEach((view, index) => {
    const from = sourceOf(board, index);
    depth.push(phaseRounds(view) + (from === null ? 0 : depth[from]));
  });
  return { matches, rounds: Math.max(0, ...depth) };
}

/** La phase qui envoie ses places à celle-ci, ou null pour les inscrits. */
function sourceOf(board: TournamentBoard, index: number): number | null {
  const parent = board.phases.findIndex((view) => view.flow.routes.some((route) => route.to === index));
  return parent === -1 ? null : parent;
}

export type TournamentSuggestion =
  | { kind: 'empty'; phase: number }
  | { kind: 'uneven_groups'; phase: number; count: number; groups: number; last: number }
  | { kind: 'bracket_byes'; phase: number; count: number; byes: number; last: number };

/**
 * Réglages qui tombent mal, une correction au plus par phase : une brique sans
 * joueur, des qualifiés qui ne se répartissent pas à rang égal entre les poules, un
 * arbre qui commence par des exemptions. Les inscrits sont ce qu'ils sont : on ne
 * corrige que les tranches prises dans une autre phase.
 */
export function tournamentSuggestions(phases: TournamentPhase[], flow: TournamentFlow): TournamentSuggestion[] {
  const suggestions: TournamentSuggestion[] = [];
  phases.forEach((phase, index) => {
    const count = flow.phases[index].plays;
    if (count < 2) {
      suggestions.push({ kind: 'empty', phase: index });
      return;
    }
    const from = phase.source.phase;
    if (from === null) return;
    const { first } = phase.source;
    const available = flow.phases[from].plays;
    const parent = phases[from];
    if (parent.kind === 'GROUPS' && first === 1) {
      const groups = Math.min(parent.groupCount, Math.max(1, Math.floor(available / 2)));
      if (count % groups !== 0) {
        const up = Math.ceil(count / groups) * groups;
        suggestions.push({ kind: 'uneven_groups', phase: index, count, groups, last: up <= available ? up : Math.floor(count / groups) * groups });
        return;
      }
    }
    if ((phase.kind === 'SINGLE' || phase.kind === 'DOUBLE') && count > 2 && nextPowerOfTwo(count) !== count) {
      const up = nextPowerOfTwo(count);
      const size = first - 1 + up <= available ? up : up / 2;
      suggestions.push({ kind: 'bracket_byes', phase: index, count, byes: up - count, last: first - 1 + size });
    }
  });
  return suggestions;
}
