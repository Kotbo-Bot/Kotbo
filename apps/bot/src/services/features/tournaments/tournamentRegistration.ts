/**
 * Inscriptions d'un tournoi, en base : seul ou en équipe, liste d'attente, départs. Rien de
 * Discord ici, sauf le message privé à ceux qui obtiennent une place.
 *
 * Tout passe par le verrou de la ligne du tournoi : une inscription ne se glisse pas après le
 * lancement, et deux départs simultanés ne donnent pas deux fois la même place.
 */
import { randomInt } from 'node:crypto';
import type { Client } from 'discord.js';
import { Prisma } from '@prisma/client';
import {
  cleanTournamentEntrantName,
  cleanTournamentTeamCode,
  drawTournamentTeamCode,
  lotteryRoleAllowed,
  tournamentPlacesLeft,
  tournamentRegistrationBlocker,
  tournamentTeamJoinBlocker,
  type TournamentTeamJoinBlocker,
} from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import { resolveGuildLocale } from '../../../utils/i18n.js';
import * as m from '../../../lib/paraglide/messages.js';
import { OLDEST_FIRST, bracketPublicUrl } from './tournamentLoad.js';

type Tx = Prisma.TransactionClient;
/** Qui s'inscrit : son pseudo est recopié, ses rôles ouvrent ou non l'inscription. */
export type Applicant = { userId: string; name: string; roleIds: string[] };

/** Vrai quand une contrainte d'unicité a refusé l'écriture : deux clics simultanés, en général. */
export const isDuplicate = (error: unknown): boolean => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/**
 * Verrouille la ligne du tournoi s'il est dans l'un des états donnés. Les écritures qui
 * dépendent de l'état passent ainsi l'une après l'autre.
 */
export async function lockTournament(tx: Tx, tournamentId: string, statuses: string[]): Promise<boolean> {
  const locked = await tx.tournament.updateMany({ where: { id: tournamentId, status: { in: statuses } }, data: { updatedAt: new Date() } });
  return locked.count > 0;
}

// ── Équipes ────────────────────────────────────────────────────────────

/** Rattache une nouvelle équipe, et son premier joueur s'il y en a un, à une place ou à un rang d'attente. Rend son code. */
export async function createTeam(
  tx: Tx,
  holder: { tournamentId: string; guildId: string; entrantId?: string; waiterId?: string },
  captain?: Pick<Applicant, 'userId' | 'name'>,
): Promise<string> {
  const { tournamentId, guildId } = holder;
  const code = drawTournamentTeamCode((max) => randomInt(0, max));
  await tx.tournamentTeam.create({
    data: { ...holder, code, ...(captain ? { members: { create: { tournamentId, guildId, userId: captain.userId, name: captain.name } } } : {}) },
  });
  return code;
}

/** Donne une place à une équipe qui attendait. Le rang d'attente se retire après, pour ne pas emporter l'équipe. */
export async function seatWaitingTeam(tx: Tx, waiter: { id: string; tournamentId: string; guildId: string; name: string }, teamId: string, seed = 0): Promise<void> {
  const { id, tournamentId, guildId, name } = waiter;
  const entrant = await tx.tournamentEntrant.create({ data: { tournamentId, guildId, name, seed } });
  await tx.tournamentTeam.update({ where: { id: teamId }, data: { entrantId: entrant.id, waiterId: null } });
  await tx.tournamentWaiter.delete({ where: { id } });
}

/**
 * Vrai si la taille d'équipe ne peut pas passer à `next` : les inscrits le sont seuls ou en
 * équipe, l'un ne devient pas l'autre, et une équipe ne perd pas de joueur en route.
 */
export async function teamSizeLocked(tournamentId: string, current: number, next: number): Promise<boolean> {
  if (current === next) return false;
  if ((current > 1) !== (next > 1)) {
    const [entrants, waiters] = await Promise.all([prisma.tournamentEntrant.count({ where: { tournamentId } }), prisma.tournamentWaiter.count({ where: { tournamentId } })]);
    return entrants + waiters > 0;
  }
  const sizes = await prisma.tournamentTeamMember.groupBy({ by: ['teamId'], where: { tournamentId }, _count: { _all: true } });
  return sizes.some((team) => team._count._all > next);
}

// ── Liste d'attente ────────────────────────────────────────────────────

/**
 * Donne les places libres aux premiers de la liste d'attente, sous le verrou du tournoi.
 * Rend les membres inscrits, à prévenir une fois la transaction passée.
 */
export async function promoteWaiters(tx: Tx, tournamentId: string): Promise<string[]> {
  const tournament = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId }, include: { _count: { select: { entrants: true } } } });
  const free = tournament.status === 'REGISTRATION' ? tournamentPlacesLeft(tournament.maxEntrants, tournament._count.entrants) : 0;
  if (free === 0) return [];
  const next = await tx.tournamentWaiter.findMany({
    where: { tournamentId },
    orderBy: OLDEST_FIRST,
    include: { team: { include: { members: { select: { userId: true } } } } },
    ...(Number.isFinite(free) ? { take: free } : {}),
  });
  const alone = next.filter((waiter) => !waiter.team);
  if (alone.length) {
    await tx.tournamentEntrant.createMany({ data: alone.map(({ guildId, userId, name }) => ({ tournamentId, guildId, userId, name })), skipDuplicates: true });
    await tx.tournamentWaiter.deleteMany({ where: { id: { in: alone.map((waiter) => waiter.id) } } });
  }
  for (const waiter of next) if (waiter.team) await seatWaitingTeam(tx, waiter, waiter.team.id);
  return next.flatMap((waiter) => waiter.team?.members.map((member) => member.userId) ?? [waiter.userId]);
}

/** Prévient en privé ceux qui viennent d'avoir une place ; un MP fermé n'est pas une erreur. */
export async function notifyPromoted(client: Client, tournamentId: string, userIds: string[]): Promise<void> {
  if (!userIds.length) return;
  const tournament = await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { title: true, guildId: true } }).catch(() => null);
  if (!tournament) return;
  const locale = await resolveGuildLocale(tournament.guildId);
  const content = m.tourney_waiting_promoted_dm({ title: tournament.title, url: bracketPublicUrl(tournament.guildId, tournamentId) }, { locale });
  for (const userId of userIds) await client.users.send(userId, { content }).catch(() => null);
}

/** Remplit les places ouvertes par un changement de réglages (plus de places). */
export async function fillFromWaitlist(client: Client, tournamentId: string): Promise<void> {
  const promoted = await prisma.$transaction(async (tx) => ((await lockTournament(tx, tournamentId, ['REGISTRATION'])) ? promoteWaiters(tx, tournamentId) : []));
  void notifyPromoted(client, tournamentId, promoted);
}

/** Rang, à partir de 1, dans la liste d'attente. */
async function waitingPosition(tx: Tx, waiter: { id: string; tournamentId: string; createdAt: Date }): Promise<number> {
  const { id, tournamentId, createdAt } = waiter;
  return 1 + (await tx.tournamentWaiter.count({ where: { tournamentId, OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }] } }));
}

// ── S'inscrire ─────────────────────────────────────────────────────────

/** `waiting` : le tournoi est complet, le membre est en liste d'attente à ce rang. */
export type JoinResult = { outcome: 'joined' | 'closed' | 'already' | 'role' } | { outcome: 'waiting'; position: number };

export async function joinTournament(tournamentId: string, guildId: string, { userId, name, roleIds }: Applicant): Promise<JoinResult> {
  try {
    return await prisma.$transaction(async (tx): Promise<JoinResult> => {
      if (!(await lockTournament(tx, tournamentId, ['REGISTRATION']))) return { outcome: 'closed' };
      const tournament = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
      // Un vieux message peut garder le bouton individuel d'un tournoi passé par équipes.
      if (tournament.teamSize > 1) return { outcome: 'closed' };
      const [entrantCount, existing] = await Promise.all([
        tx.tournamentEntrant.count({ where: { tournamentId } }),
        tx.tournamentEntrant.count({ where: { tournamentId, userId } }),
      ]);
      const blocker = tournamentRegistrationBlocker({
        status: tournament.status,
        entrantCount,
        maxEntrants: tournament.maxEntrants,
        alreadyIn: existing > 0,
        hasRequiredRole: lotteryRoleAllowed(roleIds, tournament.requiredRoleIds),
      });
      if (blocker === 'full') {
        // Recliquer ne fait pas perdre son rang.
        const waiter = await tx.tournamentWaiter.upsert({
          where: { tournamentId_userId: { tournamentId, userId } },
          create: { tournamentId, guildId, userId, name },
          update: { name },
        });
        return { outcome: 'waiting', position: await waitingPosition(tx, waiter) };
      }
      if (blocker) return { outcome: blocker };
      await tx.tournamentEntrant.create({ data: { tournamentId, guildId, userId, name } });
      await tx.tournamentWaiter.deleteMany({ where: { tournamentId, userId } });
      return { outcome: 'joined' };
    });
  } catch (error) {
    // Deux clics simultanés : l'unicité (tournoi, membre) refuse le second.
    if (isDuplicate(error)) return { outcome: 'already' };
    throw error;
  }
}

export type FoundTeamResult =
  | { outcome: 'closed' | 'already' | 'role' | 'bad_name' | 'name_taken' }
  | { outcome: 'created'; code: string; name: string }
  | { outcome: 'waiting'; code: string; name: string; position: number };

/** Crée une équipe dont le membre devient capitaine ; en liste d'attente si le tournoi est complet. */
export async function foundTeam(tournamentId: string, guildId: string, captain: Applicant, rawName: string): Promise<FoundTeamResult> {
  const name = cleanTournamentEntrantName(rawName);
  if (!name) return { outcome: 'bad_name' };
  try {
    return await prisma.$transaction(async (tx): Promise<FoundTeamResult> => {
      if (!(await lockTournament(tx, tournamentId, ['REGISTRATION']))) return { outcome: 'closed' };
      const tournament = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
      if (tournament.teamSize < 2) return { outcome: 'closed' };
      const sameName = { tournamentId, name: { equals: name, mode: 'insensitive' as const } };
      const [entrantCount, existing, takenEntrants, takenWaiters] = await Promise.all([
        tx.tournamentEntrant.count({ where: { tournamentId } }),
        tx.tournamentTeamMember.count({ where: { tournamentId, userId: captain.userId } }),
        tx.tournamentEntrant.count({ where: sameName }),
        tx.tournamentWaiter.count({ where: sameName }),
      ]);
      const blocker = tournamentRegistrationBlocker({
        status: tournament.status,
        entrantCount,
        maxEntrants: tournament.maxEntrants,
        alreadyIn: existing > 0,
        hasRequiredRole: lotteryRoleAllowed(captain.roleIds, tournament.requiredRoleIds),
      });
      if (blocker && blocker !== 'full') return { outcome: blocker };
      if (takenEntrants + takenWaiters > 0) return { outcome: 'name_taken' };
      if (blocker === 'full') {
        const waiter = await tx.tournamentWaiter.create({ data: { tournamentId, guildId, userId: captain.userId, name } });
        const code = await createTeam(tx, { tournamentId, guildId, waiterId: waiter.id }, captain);
        return { outcome: 'waiting', code, name, position: await waitingPosition(tx, waiter) };
      }
      const entrant = await tx.tournamentEntrant.create({ data: { tournamentId, guildId, name } });
      return { outcome: 'created', code: await createTeam(tx, { tournamentId, guildId, entrantId: entrant.id }, captain), name };
    });
  } catch (error) {
    if (isDuplicate(error)) return { outcome: 'already' };
    throw error;
  }
}

export type JoinTeamResult = { outcome: TournamentTeamJoinBlocker | 'bad_code' } | { outcome: 'joined'; name: string };

/** Fait entrer un membre dans l'équipe dont il a reçu le code. */
export async function joinTeam(tournamentId: string, guildId: string, { userId, name, roleIds }: Applicant, rawCode: string): Promise<JoinTeamResult> {
  const code = cleanTournamentTeamCode(rawCode);
  try {
    return await prisma.$transaction(async (tx): Promise<JoinTeamResult> => {
      if (!(await lockTournament(tx, tournamentId, ['REGISTRATION']))) return { outcome: 'closed' };
      const [tournament, team, existing] = await Promise.all([
        tx.tournament.findUniqueOrThrow({ where: { id: tournamentId } }),
        tx.tournamentTeam.findUnique({
          where: { tournamentId_code: { tournamentId, code } },
          include: { _count: { select: { members: true } }, entrant: { select: { name: true } }, waiter: { select: { name: true } } },
        }),
        tx.tournamentTeamMember.count({ where: { tournamentId, userId } }),
      ]);
      if (!team) return { outcome: 'bad_code' };
      const blocker = tournamentTeamJoinBlocker({
        status: tournament.status,
        memberCount: team._count.members,
        teamSize: tournament.teamSize,
        alreadyIn: existing > 0,
        hasRequiredRole: lotteryRoleAllowed(roleIds, tournament.requiredRoleIds),
      });
      if (blocker) return { outcome: blocker };
      await tx.tournamentTeamMember.create({ data: { teamId: team.id, tournamentId, guildId, userId, name } });
      return { outcome: 'joined', name: team.entrant?.name ?? team.waiter?.name ?? '' };
    });
  } catch (error) {
    if (isDuplicate(error)) return { outcome: 'already' };
    throw error;
  }
}

// ── Partir ─────────────────────────────────────────────────────────────

export type LeaveResult = { outcome: 'left' | 'left_waiting' | 'closed' | 'not_in'; promoted: string[] };

/**
 * Le membre quitte son équipe. Le suivant en devient capitaine ; si elle est vide, elle
 * rend sa place ou son rang d'attente. Null s'il n'est dans aucune équipe.
 */
async function leaveTeam(tx: Tx, tournamentId: string, userId: string): Promise<LeaveResult | null> {
  const member = await tx.tournamentTeamMember.findUnique({
    where: { tournamentId_userId: { tournamentId, userId } },
    include: { team: { include: { members: { orderBy: OLDEST_FIRST } } } },
  });
  if (!member) return null;
  const { team } = member;
  const captain = team.members.find((other) => other.id !== member.id);
  if (captain) {
    await tx.tournamentTeamMember.delete({ where: { id: member.id } });
    if (team.waiterId) await tx.tournamentWaiter.update({ where: { id: team.waiterId }, data: { userId: captain.userId } });
    return { outcome: 'left', promoted: [] };
  }
  if (team.waiterId) {
    await tx.tournamentWaiter.delete({ where: { id: team.waiterId } });
    return { outcome: 'left_waiting', promoted: [] };
  }
  await tx.tournamentEntrant.deleteMany({ where: { id: team.entrantId ?? '' } });
  return { outcome: 'left', promoted: await promoteWaiters(tx, tournamentId) };
}

/**
 * Seul le membre lui-même se désinscrit, et seulement tant que les inscriptions sont
 * ouvertes. Sa place va au premier de la liste d'attente.
 */
export async function leaveTournament(tournamentId: string, userId: string): Promise<LeaveResult> {
  return prisma.$transaction(async (tx): Promise<LeaveResult> => {
    if (!(await lockTournament(tx, tournamentId, ['REGISTRATION']))) return { outcome: 'closed', promoted: [] };
    const fromTeam = await leaveTeam(tx, tournamentId, userId);
    if (fromTeam) return fromTeam;
    const waiting = await tx.tournamentWaiter.deleteMany({ where: { tournamentId, userId } });
    if (waiting.count > 0) return { outcome: 'left_waiting', promoted: [] };
    const removed = await tx.tournamentEntrant.deleteMany({ where: { tournamentId, userId } });
    if (!removed.count) return { outcome: 'not_in', promoted: [] };
    return { outcome: 'left', promoted: await promoteWaiters(tx, tournamentId) };
  });
}
