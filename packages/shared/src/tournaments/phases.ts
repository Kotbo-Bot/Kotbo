import { TOURNAMENT_PHASE_KINDS, type TournamentLayout, type TournamentPhase, type TournamentPhaseKind } from './types.js';

export const TOURNAMENT_BEST_OF = [1, 3, 5, 7] as const;
export const TOURNAMENT_MAX_PHASES = 4;
export const TOURNAMENT_MAX_ENTRANTS = 256;
export const TOURNAMENT_PHASE_NAME_MAX = 60;
export const TOURNAMENT_DEFAULT_POINTS = [10, 7, 5, 4, 3, 2, 1];
const MAX_POINT_PLACES = 100;
const MAX_POINTS = 10_000;

type Raw = Record<string, unknown>;

const asObject = (value: unknown): Raw => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {});

const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Number(value);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const readBestOf = (value: unknown, fallback: number | null) =>
  TOURNAMENT_BEST_OF.includes(Number(value) as 1) ? Number(value) : fallback;

function readPoints(value: unknown): number[] {
  const points = Array.isArray(value)
    ? value.filter((n): n is number => Number.isInteger(n) && n >= 0 && n <= MAX_POINTS).slice(0, MAX_POINT_PLACES)
    : [];
  return points.length ? points : [...TOURNAMENT_DEFAULT_POINTS];
}

/** Forme seulement : la correspondance avec les participants se vérifie au calcul. */
function readLayout(value: unknown): TournamentLayout | null {
  if (!Array.isArray(value) || !value.length || value.length > TOURNAMENT_MAX_ENTRANTS) return null;
  const rooms: TournamentLayout = [];
  for (const room of value) {
    if (!Array.isArray(room) || !room.length || room.length > TOURNAMENT_MAX_ENTRANTS) return null;
    if (!room.every((id) => id === null || (typeof id === 'string' && id.length > 0 && id.length <= 64))) return null;
    rooms.push(room as (string | null)[]);
  }
  return rooms;
}

function readPhase(value: unknown, isLast: boolean): TournamentPhase {
  const raw = asObject(value);
  const kind: TournamentPhaseKind = TOURNAMENT_PHASE_KINDS.includes(raw.kind as TournamentPhaseKind) ? (raw.kind as TournamentPhaseKind) : 'SINGLE';
  const common = {
    name: typeof raw.name === 'string' ? raw.name.trim().slice(0, TOURNAMENT_PHASE_NAME_MAX) : '',
    bestOf: kind === 'POINTS' ? 1 : readBestOf(raw.bestOf, 1)!,
    advance: isLast ? 0 : clampInt(raw.advance, 2, TOURNAMENT_MAX_ENTRANTS, 4),
    layout: readLayout(raw.layout),
  };
  switch (kind) {
    case 'SINGLE':
      return { kind, ...common, finalBestOf: readBestOf(raw.finalBestOf, null), thirdPlace: raw.thirdPlace === true };
    case 'DOUBLE':
      return { kind, ...common, finalBestOf: readBestOf(raw.finalBestOf, null) };
    case 'GROUPS':
      return { kind, ...common, groupCount: clampInt(raw.groupCount, 1, 32, 2) };
    case 'SWISS':
      return { kind, ...common, rounds: clampInt(raw.rounds, 0, 15, 0) };
    case 'POINTS':
      return {
        kind,
        ...common,
        lobbySize: clampInt(raw.lobbySize, 2, 100, 16),
        games: clampInt(raw.games, 1, 20, 3),
        points: readPoints(raw.points),
      };
  }
}

/** Lit les phases enregistrées par l'éditeur : toute valeur absente ou fausse prend son défaut. */
export function readTournamentPhases(raw: unknown): TournamentPhase[] {
  const list = Array.isArray(raw) && raw.length ? raw.slice(0, TOURNAMENT_MAX_PHASES) : [{}];
  return list.map((phase, i) => readPhase(phase, i === list.length - 1));
}
