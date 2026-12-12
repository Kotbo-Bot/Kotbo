/**
 * Entonnoir du tournoi : combien jouent chaque phase, quelles places partent vers
 * quelle phase, et lesquelles s'arrêtent là. Ne dépend que des réglages et du
 * nombre d'inscrits : l'éditeur l'affiche, le moteur s'en sert pour les places finales.
 */
import type { TournamentPhase } from './types.js';

/** Places first à last (comprises) d'un classement. */
export type TournamentPlaceRange = { first: number; last: number };

export type TournamentFlowNode = {
  /** Participants qui jouent la phase (ou inscrits). */
  plays: number;
  /** Places finales déjà prises devant la phase : sa 1re place est la base + 1. */
  base: number;
  /** Places du classement de la phase (locales) qui partent jouer une autre phase (to : son index). */
  routes: Array<TournamentPlaceRange & { to: number }>;
  /** Places finales (globales) de ceux qui s'arrêtent dans la phase. */
  stops: TournamentPlaceRange[];
};

export type TournamentFlow = { entrants: TournamentFlowNode; phases: TournamentFlowNode[] };

/** Les plages de 1..plays que ne couvre aucune route. */
function uncovered(plays: number, routes: TournamentPlaceRange[]): TournamentPlaceRange[] {
  const gaps: TournamentPlaceRange[] = [];
  let next = 1;
  for (const route of [...routes].sort((a, b) => a.first - b.first)) {
    if (route.first > next) gaps.push({ first: next, last: route.first - 1 });
    next = Math.max(next, route.last + 1);
  }
  if (next <= plays) gaps.push({ first: next, last: plays });
  return gaps;
}

export function tournamentFlow(phases: TournamentPhase[], entrantCount: number): TournamentFlow {
  const entrants: TournamentFlowNode = { plays: Math.max(0, entrantCount), base: 0, routes: [], stops: [] };
  const nodes: TournamentFlowNode[] = [];
  phases.forEach((phase, index) => {
    const { first, last } = phase.source;
    const from = phase.source.phase === null ? entrants : nodes[phase.source.phase];
    const top = Math.min(last, from.plays);
    const plays = Math.max(0, top - first + 1);
    if (plays > 0) from.routes.push({ to: index, first, last: top });
    nodes.push({ plays, base: from.base + first - 1, routes: [], stops: [] });
  });
  for (const node of [entrants, ...nodes]) {
    node.stops = uncovered(node.plays, node.routes).map((gap) => ({ first: node.base + gap.first, last: node.base + gap.last }));
  }
  return { entrants, phases: nodes };
}

/**
 * Rangs après lesquels un classement change de destination, pour y tracer une ligne.
 * Avec plusieurs tables (poules), une tranche se répartit à rang égal entre elles :
 * si elle ne tombe pas juste, aucune marque plutôt qu'une fausse.
 */
export function tournamentCuts(node: TournamentFlowNode, tables = 1): number[] {
  const ends = new Set(node.routes.flatMap((route) => [route.first - 1, route.last]).filter((n) => n > 0 && n < node.plays));
  if ([...ends].some((n) => n % tables !== 0)) return [];
  return [...ends].map((n) => n / tables).sort((a, b) => a - b);
}

/**
 * Phases qui reprennent des places déjà parties ailleurs : leurs joueurs joueraient
 * deux phases à la fois. Rend l'index de chaque phase fautive (la seconde venue).
 */
export function tournamentOverlaps(flow: TournamentFlow): number[] {
  const faulty: number[] = [];
  for (const node of [flow.entrants, ...flow.phases]) {
    node.routes.forEach((route, i) => {
      if (node.routes.slice(0, i).some((other) => other.first <= route.last && route.first <= other.last)) faulty.push(route.to);
    });
  }
  return faulty.sort((a, b) => a - b);
}

/** Taille d'une nouvelle tranche : celle de la précédente, sans dépasser un arbre de 8. */
const NEW_SLICE_MAX = 8;
const NEW_SLICE_DEFAULT = 4;

/** Places proposées à une brique qu'on branche : juste après les tranches déjà parties. */
export function tournamentNextSlice(node: TournamentFlowNode): TournamentPlaceRange {
  const last = node.routes.reduce<TournamentPlaceRange | null>((max, route) => (!max || route.last > max.last ? route : max), null);
  if (!last) return { first: 1, last: NEW_SLICE_DEFAULT };
  const size = Math.min(last.last - last.first + 1, NEW_SLICE_MAX);
  return { first: last.last + 1, last: last.last + Math.max(2, size) };
}

export type TournamentGraphCell = { column: number; row: number };

/**
 * Place des briques sur le canevas : une colonne par profondeur (les inscrits à
 * gauche), et dans chaque colonne les briques rangées comme celles qui les
 * alimentent, puis par tranche, pour que les liens se croisent le moins possible.
 */
export function tournamentGraph(phases: TournamentPhase[]): {
  entrants: TournamentGraphCell;
  phases: TournamentGraphCell[];
  columns: number;
  rows: number;
} {
  const entrants: TournamentGraphCell = { column: 0, row: 0 };
  const cells: TournamentGraphCell[] = [];
  const parentOf = (index: number) => (phases[index].source.phase === null ? entrants : cells[phases[index].source.phase!]);
  phases.forEach((_, index) => cells.push({ column: parentOf(index).column + 1, row: 0 }));
  const columns = Math.max(1, ...cells.map((cell) => cell.column + 1));
  let rows = 1;
  for (let column = 1; column < columns; column++) {
    const members = phases
      .map((phase, index) => ({ phase, index }))
      .filter(({ index }) => cells[index].column === column)
      .sort((a, b) => parentOf(a.index).row - parentOf(b.index).row || a.phase.source.first - b.phase.source.first || a.index - b.index);
    members.forEach(({ index }, row) => cells[index].row = row);
    rows = Math.max(rows, members.length);
  }
  return { entrants, phases: cells, columns, rows };
}

export type TournamentBranchChoice = TournamentPlaceRange & { id: 'top' | 'next' | 'all' };

/**
 * Ce que propose le + d'une brique : les premiers de son classement (la moitié,
 * 8 au plus), la suite après les tranches déjà parties, ou tout le monde. Seulement
 * les tranches d'au moins deux joueurs, sans doublon.
 */
export function tournamentBranchChoices(node: TournamentFlowNode): TournamentBranchChoice[] {
  const { plays } = node;
  const next = tournamentNextSlice(node);
  const candidates: TournamentBranchChoice[] = [
    ...(plays >= 4 ? [{ id: 'top' as const, first: 1, last: Math.min(Math.floor(plays / 2), NEW_SLICE_MAX) }] : []),
    ...(node.routes.length ? [{ id: 'next' as const, first: next.first, last: Math.min(next.last, plays) }] : []),
    { id: 'all', first: 1, last: plays },
  ];
  return candidates.filter((choice, i) =>
    choice.last - choice.first >= 1
    && !candidates.slice(0, i).some((other) => other.first === choice.first && other.last === choice.last));
}
