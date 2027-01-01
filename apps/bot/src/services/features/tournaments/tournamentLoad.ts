/** Lecture d'un tournoi : ses lignes en base et le tableau que le moteur en déduit. */
import { getPublicUrl } from '../../../utils/publicUrl.js';
import type { Tournament, TournamentEntrant, TournamentWaiter } from '@prisma/client';
import {
  applyTournamentSchedule,
  bracketPublicPath,
  buildTournament,
  holdTournamentMatches,
  maskTournamentDraw,
  orderTournamentEntrants,
  readTournamentPhases,
  tournamentDrawState,
  type TournamentBoard,
  type TournamentDrawState,
  type TournamentEntrant as EngineEntrant,
} from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import { getDashboardUrl } from '../../../api/shared.js';

/** Joueur d'une équipe. */
export type TeamPlayer = { userId: string; name: string };
/** `members` : les joueurs de l'équipe, capitaine en tête ; vide pour un participant seul. */
export type LoadedEntrant = TournamentEntrant & { members: TeamPlayer[]; teamCode: string | null };
export type LoadedWaiter = TournamentWaiter & { members: TeamPlayer[] };

/** Participants dans l'ordre des têtes de série, renumérotés de 1 à n pour le moteur. */
function engineEntrants(ordered: TournamentEntrant[]): EngineEntrant[] {
  return ordered.map((entrant, i) => ({ id: entrant.id, name: entrant.name, seed: i + 1, ...(entrant.withdrawnAt ? { withdrawn: true } : {}) }));
}

export type LoadedTournament = {
  tournament: Tournament;
  /** Dans l'ordre des têtes de série ; par nom pendant un tirage en direct, pour ne pas en livrer la suite. */
  entrants: LoadedEntrant[];
  waiters: LoadedWaiter[];
  board: TournamentBoard;
  /** Tirage au sort en direct, tant qu'il dure : le tableau ne montre que les noms sortis. */
  draw: TournamentDrawState | null;
};

/** Du plus ancien au plus récent : le premier joueur d'une équipe en est le capitaine. */
export const OLDEST_FIRST = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];
const TEAM_WITH_PLAYERS = { team: { select: { code: true, members: { select: { userId: true, name: true }, orderBy: OLDEST_FIRST } } } };

/** Le tournoi, ses participants dans l'ordre, sa liste d'attente et son tableau recalculé. */
export async function loadTournament(tournamentId: string, guildId?: string): Promise<LoadedTournament | null> {
  const tournament = await prisma.tournament.findFirst({ where: { id: tournamentId, ...(guildId ? { guildId } : {}) } });
  if (!tournament) return null;
  const [entrantRows, results, waiterRows, slots] = await Promise.all([
    prisma.tournamentEntrant.findMany({ where: { tournamentId }, include: TEAM_WITH_PLAYERS }),
    prisma.tournamentResult.findMany({ where: { tournamentId } }),
    prisma.tournamentWaiter.findMany({ where: { tournamentId }, orderBy: OLDEST_FIRST, include: TEAM_WITH_PLAYERS }),
    prisma.tournamentMatchSlot.findMany({ where: { tournamentId } }),
  ]);
  const ordered = orderTournamentEntrants(entrantRows.map(({ team, ...entrant }): LoadedEntrant => ({ ...entrant, members: team?.members ?? [], teamCode: team?.code ?? null })));
  const draw = tournament.status === 'RUNNING'
    ? tournamentDrawState({ drawStartsAt: tournament.drawStartsAt, drawStepMs: tournament.drawStepMs, total: ordered.length, now: new Date() })
    : null;
  const seeded = engineEntrants(ordered);
  const phases = readTournamentPhases(tournament.phases);
  const board = draw ? holdTournamentMatches(buildTournament(phases, maskTournamentDraw(seeded, draw.revealed), results)) : buildTournament(phases, seeded, results);
  return {
    tournament,
    entrants: draw ? [...ordered].sort((a, b) => a.name.localeCompare(b.name)) : ordered,
    waiters: waiterRows.map(({ team, ...waiter }) => ({ ...waiter, members: team?.members ?? [] })),
    board: applyTournamentSchedule(board, slots),
    draw,
  };
}

/** Place tenue par ce membre, seul ou dans une équipe. */
export const entrantOfMember = (entrants: LoadedEntrant[], userId: string): LoadedEntrant | undefined =>
  entrants.find((entrant) => entrant.userId === userId || entrant.members.some((member) => member.userId === userId));

/** Membre à citer pour une place : lui-même, ou le capitaine de l'équipe. Null pour un nom libre. */
export const entrantContact = (entrants: LoadedEntrant[], entrantId: string): string | null => {
  const entrant = entrants.find((e) => e.id === entrantId);
  return entrant?.userId ?? entrant?.members[0]?.userId ?? null;
};

/** Page publique du tableau, ouverte à tous sans connexion. */
export const bracketPublicUrl = (guildId: string, tournamentId: string) =>
  `${getPublicUrl()}${bracketPublicPath(guildId, tournamentId)}`;
