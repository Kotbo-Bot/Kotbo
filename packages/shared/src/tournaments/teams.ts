/**
 * Tournoi par équipes : un capitaine crée l'équipe depuis Discord, ses membres la rejoignent
 * avec le code qu'il leur donne. Pour le tableau, une équipe est un participant comme un autre.
 */
export const TOURNAMENT_TEAM_SIZE_MAX = 10;
export const TOURNAMENT_TEAM_CODE_LENGTH = 6;
/** Sans O, 0, I, 1 ni L, qu'on confond en les recopiant. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Joueurs par équipe, au plus ; 1 pour un tournoi individuel. */
export function readTournamentTeamSize(value: unknown): number {
  const size = Number(value);
  return Number.isInteger(size) && size > 1 ? Math.min(size, TOURNAMENT_TEAM_SIZE_MAX) : 1;
}

/** Un code d'équipe (`randomIndex` : entier dans [0, max)). */
export const drawTournamentTeamCode = (randomIndex: (max: number) => number): string =>
  Array.from({ length: TOURNAMENT_TEAM_CODE_LENGTH }, () => CODE_ALPHABET[randomIndex(CODE_ALPHABET.length)]).join('');

export const cleanTournamentTeamCode = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, '').toUpperCase() : '');

export type TournamentTeamJoinBlocker = 'closed' | 'already' | 'role' | 'team_full';

export function tournamentTeamJoinBlocker(state: {
  status: string;
  memberCount: number;
  teamSize: number;
  /** Déjà dans une équipe de ce tournoi, celle-ci ou une autre. */
  alreadyIn: boolean;
  hasRequiredRole: boolean;
}): TournamentTeamJoinBlocker | null {
  if (state.status !== 'REGISTRATION') return 'closed';
  if (state.alreadyIn) return 'already';
  if (!state.hasRequiredRole) return 'role';
  return state.memberCount >= state.teamSize ? 'team_full' : null;
}
