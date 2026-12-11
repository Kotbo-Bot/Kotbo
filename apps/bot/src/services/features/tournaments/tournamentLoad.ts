/** Lecture d'un tournoi : ses lignes en base et le tableau que le moteur en déduit. */
import type { Tournament, TournamentEntrant, TournamentWaiter } from '@prisma/client';
import {
  bracketPublicPath,
  buildTournament,
  orderTournamentEntrants,
  readTournamentPhases,
  type TournamentBoard,
  type TournamentEntrant as EngineEntrant,
} from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import { getDashboardUrl } from '../../../api/shared.js';

/** Participants dans l'ordre des têtes de série, renumérotés de 1 à n pour le moteur. */
export function engineEntrants(entrants: TournamentEntrant[]): EngineEntrant[] {
  return orderTournamentEntrants(entrants).map((entrant, i) => ({ id: entrant.id, name: entrant.name, seed: i + 1 }));
}

export type LoadedTournament = { tournament: Tournament; entrants: TournamentEntrant[]; waiters: TournamentWaiter[]; board: TournamentBoard };

/** Le tournoi, ses participants dans l'ordre, sa liste d'attente et son tableau recalculé. */
export async function loadTournament(tournamentId: string, guildId?: string): Promise<LoadedTournament | null> {
  const tournament = await prisma.tournament.findFirst({ where: { id: tournamentId, ...(guildId ? { guildId } : {}) } });
  if (!tournament) return null;
  const [entrants, results, waiters] = await Promise.all([
    prisma.tournamentEntrant.findMany({ where: { tournamentId } }),
    prisma.tournamentResult.findMany({ where: { tournamentId } }),
    prisma.tournamentWaiter.findMany({ where: { tournamentId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
  ]);
  const ordered = orderTournamentEntrants(entrants);
  const board = buildTournament(readTournamentPhases(tournament.phases), engineEntrants(entrants), results);
  return { tournament, entrants: ordered, waiters, board };
}

/** Page publique du tableau, ouverte à tous sans connexion. */
export const bracketPublicUrl = (guildId: string, tournamentId: string) =>
  `${getDashboardUrl().replace(/\/$/, '')}${bracketPublicPath(guildId, tournamentId)}`;
