/**
 * Parcours d'un membre dans les tournois : sa ligne dans chaque tableau, puis le bilan de
 * l'ensemble (espace membre). Rien qu'il ne voie déjà sur la page publique de chacun.
 */
import type { TournamentBoard } from './types.js';

export type MemberTournamentLine = {
  /** null tant qu'il est en lice. */
  placement: number | null;
  wins: number;
  losses: number;
};

export type MemberTournamentTotals = { played: number; titles: number; podiums: number; wins: number; losses: number };

const PODIUM = 3;

/** Sa ligne au classement du tournoi, ou null si cette place n'y figure pas. */
export function memberTournamentLine(board: TournamentBoard, entrantId: string): MemberTournamentLine | null {
  const row = board.standings.find((standing) => standing.entrant.id === entrantId);
  return row ? { placement: row.placement, wins: row.wins, losses: row.losses } : null;
}

export function memberTournamentTotals(lines: MemberTournamentLine[]): MemberTournamentTotals {
  return {
    played: lines.length,
    titles: lines.filter((line) => line.placement === 1).length,
    podiums: lines.filter((line) => line.placement !== null && line.placement <= PODIUM).length,
    wins: lines.reduce((sum, line) => sum + line.wins, 0),
    losses: lines.reduce((sum, line) => sum + line.losses, 0),
  };
}
