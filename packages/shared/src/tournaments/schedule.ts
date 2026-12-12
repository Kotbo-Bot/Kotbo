/** Heure et lieu d'un match, posés par le staff sur sa case du tableau, qu'on en connaisse déjà les joueurs ou non. */
import { findTournamentMatch, tournamentMatchesToPlay } from './build.js';
import { readTournamentDate } from './policy.js';
import type { TournamentMatchRef } from './report.js';
import type { TournamentBoard, TournamentMatch } from './types.js';

export const TOURNAMENT_PLACE_MAX = 80;

export function readTournamentSchedule(input: { startsAt?: unknown; place?: unknown }): { startsAt: Date | null; place: string } {
  return {
    startsAt: readTournamentDate(input.startsAt),
    place: typeof input.place === 'string' ? input.place.trim().slice(0, TOURNAMENT_PLACE_MAX) : '',
  };
}

/** Pose sur le tableau qu'on vient de calculer les heures et lieux enregistrés ; ceux d'une case disparue sont ignorés. */
export function applyTournamentSchedule(
  board: TournamentBoard,
  rows: Array<TournamentMatchRef & { startsAt: Date | null; place: string }>,
): TournamentBoard {
  for (const row of rows) {
    const match = findTournamentMatch(board, row.phase, row.stage, row.round, row.position);
    if (match) match.schedule = { startsAt: row.startsAt?.toISOString() ?? null, place: row.place };
  }
  return board;
}

/** Matchs à jouer : ceux qui ont une heure d'abord, dans l'ordre, puis les autres par numéro. */
export function tournamentAgenda(board: TournamentBoard): TournamentMatch[] {
  const time = (match: TournamentMatch) => (match.schedule?.startsAt ? Date.parse(match.schedule.startsAt) : Infinity);
  return tournamentMatchesToPlay(board).sort((a, b) => {
    const [ta, tb] = [time(a), time(b)];
    return ta === tb ? a.number - b.number : ta - tb;
  });
}
