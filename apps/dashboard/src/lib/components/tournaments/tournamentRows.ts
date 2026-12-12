/**
 * Lignes de phase du studio : tous les réglages de tous les formats sur chaque ligne,
 * pour garder les valeurs quand on change de format, et la provenance reliée par clé
 * pour survivre au retrait d'une phase. Le mode simple et le mode avancé éditent les mêmes.
 */
import { readTournamentPhases, type TournamentPhase, type TournamentPhaseKind } from '@kotbo/shared';

/** Ligne de l'éditeur : tous les réglages de tous les formats, pour garder les valeurs en changeant de format. */
export type PhaseRow = {
  key: number;
  kind: TournamentPhaseKind;
  name: string;
  bestOf: number;
  /** Phase dont viennent les joueurs (sa clé), ou null pour les inscrits. */
  sourceKey: number | null;
  first: number;
  last: number;
  finalBestOf: number | null;
  thirdPlace: boolean;
  grandFinalReset: boolean;
  groupCount: number;
  legs: number;
  rounds: number;
  keep: number;
  lobbySize: number;
  games: number;
  points: string;
  layout: TournamentPhase['layout'];
};

let nextKey = 0;
/** Réglages par défaut du moteur pour chaque format, repris quand une phase n'en a pas. */
const DEFAULTS = {
  single: readTournamentPhases([{ kind: 'SINGLE' }])[0] as Extract<TournamentPhase, { kind: 'SINGLE' }>,
  groups: readTournamentPhases([{ kind: 'GROUPS' }])[0] as Extract<TournamentPhase, { kind: 'GROUPS' }>,
  swiss: readTournamentPhases([{ kind: 'SWISS' }])[0] as Extract<TournamentPhase, { kind: 'SWISS' }>,
  points: readTournamentPhases([{ kind: 'POINTS' }])[0] as Extract<TournamentPhase, { kind: 'POINTS' }>,
  heats: readTournamentPhases([{ kind: 'HEATS' }])[0] as Extract<TournamentPhase, { kind: 'HEATS' }>,
};

export function toRow(phase: TournamentPhase): PhaseRow {
  return {
    key: nextKey++,
    kind: phase.kind,
    name: phase.name,
    bestOf: phase.bestOf,
    sourceKey: null,
    first: phase.source.first,
    last: phase.source.last,
    finalBestOf: phase.kind === 'SINGLE' || phase.kind === 'DOUBLE' ? phase.finalBestOf : DEFAULTS.single.finalBestOf,
    thirdPlace: phase.kind === 'SINGLE' ? phase.thirdPlace : DEFAULTS.single.thirdPlace,
    grandFinalReset: phase.kind === 'DOUBLE' && phase.grandFinalReset,
    groupCount: phase.kind === 'GROUPS' ? phase.groupCount : DEFAULTS.groups.groupCount,
    legs: phase.kind === 'GROUPS' ? phase.legs : DEFAULTS.groups.legs,
    rounds: phase.kind === 'SWISS' ? phase.rounds : DEFAULTS.swiss.rounds,
    keep: phase.kind === 'HEATS' ? phase.keep : DEFAULTS.heats.keep,
    lobbySize: phase.kind === 'POINTS' || phase.kind === 'HEATS' ? phase.lobbySize : DEFAULTS.points.lobbySize,
    games: phase.kind === 'POINTS' ? phase.games : DEFAULTS.points.games,
    points: (phase.kind === 'POINTS' ? phase.points : DEFAULTS.points.points).join(', '),
    layout: phase.layout,
  };
}

/** Lignes des phases, la provenance reliée par clé pour survivre au retrait d'une phase. */
export function toRows(list: TournamentPhase[]): PhaseRow[] {
  const rows = list.map(toRow);
  list.forEach((phase, i) => rows[i].sourceKey = phase.source.phase === null ? null : rows[phase.source.phase].key);
  return rows;
}

function fromRow(row: PhaseRow, rows: PhaseRow[]): Record<string, unknown> {
  return {
    kind: row.kind,
    name: row.name.trim(),
    bestOf: row.bestOf,
    source: { phase: row.sourceKey === null ? null : rows.findIndex((other) => other.key === row.sourceKey), first: row.first, last: row.last },
    layout: row.layout,
    finalBestOf: row.finalBestOf,
    thirdPlace: row.thirdPlace,
    grandFinalReset: row.grandFinalReset,
    groupCount: row.groupCount,
    legs: row.legs,
    rounds: row.rounds,
    keep: row.keep,
    lobbySize: row.lobbySize,
    games: row.games,
    points: row.points.split(/[\s,;]+/).filter(Boolean).map(Number),
  };
}

/** Les phases brutes à relire par `readTournamentPhases` (provenance traduite en index). */
export const fromRows = (rows: PhaseRow[]) => rows.map((row) => fromRow(row, rows));
