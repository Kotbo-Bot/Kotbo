/**
 * Tournois du module Tournois (payant), organisés par le staff depuis le dashboard.
 *
 * Le brouillon devient public quand le staff le publie : le bot pose un message avec un
 * bouton d'inscription. Au lancement, les têtes de série se figent ; le staff saisit
 * ensuite les résultats, et le tableau (calculé par `@kotbo/shared`) avance tout seul.
 * Le tournoi se termine de lui-même quand la dernière phase est jouée.
 *
 * Toutes les écritures qui dépendent de l'état passent par le verrou de la ligne du
 * tournoi : une inscription ne se glisse pas après le lancement.
 */
import { randomInt } from 'node:crypto';
import { AttachmentBuilder, MessageFlags, PermissionFlagsBits, type ButtonInteraction, type Client, type GuildBasedChannel, type Message } from 'discord.js';
import { Prisma } from '@prisma/client';
import {
  cleanTournamentEntrantName,
  findTournamentMatch,
  lotteryRoleAllowed,
  normalizeTournamentResult,
  orderTournamentEntrants,
  readTournamentPhases,
  tournamentPlacesLeft,
  tournamentRegistrationBlocker,
  tournamentResultOutcome,
  tournamentStartBlocker,
  tournamentStatusAfterResult,
  type TournamentBoard,
  type TournamentResultError,
  type TournamentStartBlocker,
} from '@kotbo/shared';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { resolveGuildLocale } from '../../../utils/i18n.js';
import { fetchGuildChannel } from '../../../utils/panelMessage.js';
import { memberRoleIds } from '../../../utils/memberRoleIds.js';
import { isModuleEnabled } from '../../core/moduleGate.js';
import { broadcastDashboardStateChange } from '../../../api/shared/sharding.js';
import * as m from '../../../lib/paraglide/messages.js';
import { BOARD_IMAGE_NAME, JOIN_ACTION, LEAVE_ACTION, MY_MATCH_ACTION, TOURNEY_PREFIX, VOTE_ACTION, buildTournamentMessage } from './tournamentMessage.js';
import { renderTournamentBoard } from './tournamentBoardImage.js';
import { bracketPublicUrl, loadTournament, type LoadedTournament } from './tournamentLoad.js';
import { myMatchText } from './tournamentMyMatch.js';
import { castTournamentVote, deleteVoteMessages, syncTournamentVotes } from './tournamentVotes.js';
import { settleTournamentBet, voidTournamentBets } from './tournamentBets.js';
import { areBetsAvailable } from '../../community/clanBetService.js';
import { deleteMirrorEvent, syncMirrorEvent } from '../mirrorEvent.js';
import { tournamentMirrorEvent } from '../mirrorEventPlan.js';

export { TOURNEY_PREFIX, bracketPublicUrl, loadTournament };
export type { LoadedTournament };
export const TOURNAMENTS_MODULE = 'tournaments';

/**
 * Sans saisie depuis ce délai, un tournoi en cours n'est plus prolongé : son événement se
 * termine de lui-même au lieu de rester « en direct » pour un tournoi oublié.
 */
const EVENT_IDLE_MS = 48 * 60 * 60 * 1000;

/** Les inscriptions et les résultats rapprochés ne remettent le message à jour qu'une fois. */
const REFRESH_DELAY_MS = 5_000;

/** Raison des mises à jour poussées aux pages ouvertes du dashboard. */
export const TOURNAMENT_UPDATED = 'tournament_updated';

/** Photo de chaque place tenue par un membre, lue sur le serveur (les absents du cache sont chargés d'un coup). */
export async function withEntrantAvatars<T extends { userId: string | null }>(client: Client, guildId: string, entrants: T[]): Promise<Array<T & { avatarUrl: string | null }>> {
  const guild = client.guilds.cache.get(guildId);
  const missing = entrants.flatMap((e) => (e.userId && !guild?.members.cache.has(e.userId) ? [e.userId] : []));
  if (guild && missing.length) await guild.members.fetch({ user: missing }).catch(() => null);
  return entrants.map((entrant) => ({
    ...entrant,
    avatarUrl: entrant.userId ? guild?.members.cache.get(entrant.userId)?.displayAvatarURL({ size: 64 }) ?? null : null,
  }));
}

/** Le bot peut-il joindre l'image ? Sans ce droit, Discord refuserait tout le message. */
function canAttachFiles(channel: GuildBasedChannel): boolean {
  const me = channel.guild.members.me;
  return !!me && (channel.permissionsFor(me)?.has(PermissionFlagsBits.AttachFiles) ?? false);
}

async function messageFor(loaded: LoadedTournament, channel: GuildBasedChannel) {
  const { tournament, entrants, waiters, board } = loaded;
  const locale = await resolveGuildLocale(tournament.guildId);
  const started = tournament.status === 'RUNNING' || tournament.status === 'FINISHED';
  const image = started && canAttachFiles(channel) ? await renderTournamentBoard(tournament.title, board, locale) : null;
  // Des paris sur un vote se gagneraient en votant : le tournoi de votes n'en propose pas.
  const betsAvailable = tournament.status === 'RUNNING' && !tournament.voteMinutes && (await areBetsAvailable(tournament.guildId));
  return {
    ...buildTournamentMessage(tournament, readTournamentPhases(tournament.phases), entrants, board, locale, bracketPublicUrl(tournament.guildId, tournament.id), {
      betsAvailable,
      waiters,
      hasImage: !!image,
    }),
    files: image ? [new AttachmentBuilder(image, { name: BOARD_IMAGE_NAME })] : [],
  };
}

/** Poste le message du tournoi dans son salon, ou `null` si le bot ne peut pas y écrire. */
async function sendTournamentMessage(client: Client, loaded: LoadedTournament): Promise<Message | null> {
  const { tournament } = loaded;
  const channel = await fetchGuildChannel(client, tournament.guildId, tournament.channelId);
  if (!channel?.isTextBased() || !channel.isSendable()) return null;
  return channel.send({ ...(await messageFor(loaded, channel)), allowedMentions: { parse: [] } }).catch((error: unknown) => {
    logger.error('Tournament', `Envoi du message du tournoi ${tournament.id} impossible:`, error);
    return null;
  });
}

/** Remet le message du tournoi à son état en base. */
export async function refreshTournamentMessage(client: Client, tournamentId: string): Promise<void> {
  const loaded = await loadTournament(tournamentId);
  if (!loaded?.tournament.messageId) return;
  const { tournament } = loaded;
  const channel = await fetchGuildChannel(client, tournament.guildId, tournament.channelId);
  if (!channel?.isTextBased()) return;
  const message = await channel.messages.fetch(tournament.messageId!).catch(() => null);
  if (!message) return;
  // `attachments: []` retire l'image précédente, que la nouvelle remplace.
  await message.edit({ ...(await messageFor(loaded, channel)), attachments: [], allowedMentions: { parse: [] } }).catch((error: unknown) => {
    logger.warn('Tournament', `Mise à jour du message du tournoi ${tournament.id} impossible:`, error);
  });
}

/** Accorde l'événement Discord du tournoi à son état en base : créé, déplacé, démarré ou retiré. */
export async function syncTournamentEvent(client: Client, tournamentId: string): Promise<void> {
  const tournament = await prisma.tournament.findUnique({ where: { id: tournamentId } });
  const guild = tournament && client.guilds.cache.get(tournament.guildId);
  if (!tournament || !guild) return;
  const channel = await fetchGuildChannel(client, tournament.guildId, tournament.channelId);
  await syncMirrorEvent(guild, tournament.discordEventId, tournamentMirrorEvent(tournament, channel?.name ?? '', new Date()), async (discordEventId) => {
    const saved = await prisma.tournament.updateMany({
      where: { id: tournamentId, status: tournament.status, discordEventId: tournament.discordEventId },
      data: { discordEventId },
    });
    return saved.count > 0;
  });
}

/** Sans attendre : Discord limite fort les événements, l'action du staff n'a pas à patienter. */
export function queueTournamentEventSync(client: Client, tournamentId: string): void {
  syncTournamentEvent(client, tournamentId).catch((error: unknown) => {
    logger.warn('Tournament', `Événement Discord du tournoi ${tournamentId} non mis à jour:`, error);
  });
}

/** Repousse la fin des événements des tournois toujours en cours. Appelé chaque heure. */
export async function extendRunningTournamentEvents(client: Client): Promise<void> {
  const running = await prisma.tournament.findMany({
    // Un tournoi de votes avance tout seul, parfois à trois jours d'intervalle : il n'est jamais oublié.
    where: { status: 'RUNNING', discordEventId: { not: null }, OR: [{ updatedAt: { gte: new Date(Date.now() - EVENT_IDLE_MS) } }, { voteMinutes: { gt: 0 } }] },
    select: { id: true },
  });
  for (const { id } of running) {
    await syncTournamentEvent(client, id).catch((error: unknown) => {
      logger.warn('Tournament', `Événement Discord du tournoi ${id} non prolongé:`, error);
    });
  }
}

/** Regroupe les demandes rapprochées d'un même tournoi en une seule exécution différée. */
function deferred(label: string, task: (client: Client, tournamentId: string) => Promise<void>) {
  const scheduled = new Map<string, NodeJS.Timeout>();
  return (client: Client, tournamentId: string): void => {
    if (scheduled.has(tournamentId)) return;
    const timer = setTimeout(() => {
      scheduled.delete(tournamentId);
      task(client, tournamentId).catch((error: unknown) => {
        logger.warn('Tournament', `${label} du tournoi ${tournamentId} impossible:`, error);
      });
    }, REFRESH_DELAY_MS);
    timer.unref?.();
    scheduled.set(tournamentId, timer);
  };
}

const scheduleTournamentRefresh = deferred('Mise à jour différée', refreshTournamentMessage);
const scheduleVotesSync = deferred('Mise à jour des votes', syncTournamentVotes);

/**
 * Verrouille la ligne du tournoi s'il est dans l'un des états donnés. Les écritures qui
 * dépendent de l'état passent ainsi l'une après l'autre.
 */
async function lockTournament(tx: Prisma.TransactionClient, tournamentId: string, statuses: string[]): Promise<boolean> {
  const locked = await tx.tournament.updateMany({ where: { id: tournamentId, status: { in: statuses } }, data: { updatedAt: new Date() } });
  return locked.count > 0;
}

// ── Publication ────────────────────────────────────────────────────────

export type PublishTournamentResult = { ok: true } | { ok: false; reason: 'NOT_DRAFT' | 'NO_CHANNEL' | 'CHANNEL_UNAVAILABLE' };

/** Pose le message d'inscription, puis ouvre les inscriptions. Deux clics ne posent qu'un message. */
export async function publishTournament(client: Client, tournamentId: string): Promise<PublishTournamentResult> {
  const loaded = await loadTournament(tournamentId);
  if (!loaded || loaded.tournament.status !== 'DRAFT') return { ok: false, reason: 'NOT_DRAFT' };
  const { tournament } = loaded;
  if (!tournament.channelId) return { ok: false, reason: 'NO_CHANNEL' };

  // Le message est construit comme ouvert : c'est l'état qu'il aura une fois envoyé.
  const message = await sendTournamentMessage(client, { ...loaded, tournament: { ...tournament, status: 'REGISTRATION' } });
  if (!message) return { ok: false, reason: 'CHANNEL_UNAVAILABLE' };

  const opened = await prisma.tournament.updateMany({
    where: { id: tournament.id, status: 'DRAFT' },
    data: { status: 'REGISTRATION', messageId: message.id, publishedAt: new Date() },
  });
  if (opened.count === 0) {
    await message.delete().catch(() => null);
    return { ok: false, reason: 'NOT_DRAFT' };
  }
  queueTournamentEventSync(client, tournament.id);
  return { ok: true };
}

// ── Inscription par le bouton ──────────────────────────────────────────

/** `waiting` : le tournoi est complet, le membre est en liste d'attente à ce rang. */
type JoinResult = { outcome: 'joined' | 'closed' | 'already' | 'role' } | { outcome: 'waiting'; position: number };

/**
 * Donne les places libres aux premiers de la liste d'attente, sous le verrou du tournoi.
 * Rend les membres inscrits, à prévenir une fois la transaction passée.
 */
async function promoteWaiters(tx: Prisma.TransactionClient, tournamentId: string): Promise<string[]> {
  const tournament = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId }, include: { _count: { select: { entrants: true } } } });
  const free = tournament.status === 'REGISTRATION' ? tournamentPlacesLeft(tournament.maxEntrants, tournament._count.entrants) : 0;
  if (free === 0) return [];
  const next = await tx.tournamentWaiter.findMany({
    where: { tournamentId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    ...(Number.isFinite(free) ? { take: free } : {}),
  });
  if (!next.length) return [];
  await tx.tournamentEntrant.createMany({ data: next.map(({ guildId, userId, name }) => ({ tournamentId, guildId, userId, name })), skipDuplicates: true });
  await tx.tournamentWaiter.deleteMany({ where: { id: { in: next.map((waiter) => waiter.id) } } });
  return next.map((waiter) => waiter.userId);
}

/** Prévient en privé ceux qui viennent d'avoir une place ; un MP fermé n'est pas une erreur. */
async function notifyPromoted(client: Client, tournamentId: string, userIds: string[]): Promise<void> {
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

async function joinTournament(tournamentId: string, guildId: string, userId: string, name: string, roleIds: string[]): Promise<JoinResult> {
  try {
    return await prisma.$transaction(async (tx): Promise<JoinResult> => {
      if (!(await lockTournament(tx, tournamentId, ['REGISTRATION']))) return { outcome: 'closed' };
      const tournament = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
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
        const ahead = await tx.tournamentWaiter.count({ where: { tournamentId, OR: [{ createdAt: { lt: waiter.createdAt } }, { createdAt: waiter.createdAt, id: { lt: waiter.id } }] } });
        return { outcome: 'waiting', position: ahead + 1 };
      }
      if (blocker) return { outcome: blocker };
      await tx.tournamentEntrant.create({ data: { tournamentId, guildId, userId, name } });
      await tx.tournamentWaiter.deleteMany({ where: { tournamentId, userId } });
      return { outcome: 'joined' };
    });
  } catch (error) {
    // Deux clics simultanés : l'unicité (tournoi, membre) refuse le second.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { outcome: 'already' };
    throw error;
  }
}

type LeaveResult = { outcome: 'left' | 'left_waiting' | 'closed' | 'not_in'; promoted: string[] };

/**
 * Seul le membre lui-même se désinscrit, et seulement tant que les inscriptions sont
 * ouvertes. Sa place va au premier de la liste d'attente.
 */
async function leaveTournament(tournamentId: string, userId: string): Promise<LeaveResult> {
  return prisma.$transaction(async (tx): Promise<LeaveResult> => {
    if (!(await lockTournament(tx, tournamentId, ['REGISTRATION']))) return { outcome: 'closed', promoted: [] };
    const waiting = await tx.tournamentWaiter.deleteMany({ where: { tournamentId, userId } });
    if (waiting.count > 0) return { outcome: 'left_waiting', promoted: [] };
    const removed = await tx.tournamentEntrant.deleteMany({ where: { tournamentId, userId } });
    if (!removed.count) return { outcome: 'not_in', promoted: [] };
    return { outcome: 'left', promoted: await promoteWaiters(tx, tournamentId) };
  });
}

export async function handleTourneyInteraction(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] }).catch(() => null);
  const locale = await resolveGuildLocale(interaction.guildId ?? '');
  const reply = (content: string) => interaction.editReply({ content, allowedMentions: { parse: [] } }).catch(() => null);

  const guildId = interaction.guildId;
  if (!guildId || !(await isModuleEnabled(guildId, TOURNAMENTS_MODULE))) {
    await reply(m.tourney_module_off({}, { locale }));
    return;
  }
  const [action, tournamentId, choice] = interaction.customId.slice(TOURNEY_PREFIX.length).split(':');
  if (action === VOTE_ACTION) {
    // Ici, l'identifiant est celui du vote, pas du tournoi.
    await reply(await castTournamentVote(guildId, tournamentId ?? '', Number(choice), interaction.user.id, locale));
    return;
  }
  const tournament = tournamentId ? await prisma.tournament.findFirst({ where: { id: tournamentId, guildId }, select: { id: true, title: true } }) : null;
  if (!tournament) {
    await reply(m.tourney_join_closed({}, { locale }));
    return;
  }

  if (action === MY_MATCH_ACTION) {
    const loaded = await loadTournament(tournament.id, guildId);
    await reply(loaded ? myMatchText(loaded, interaction.user.id, locale) : m.tourney_report_not_running({}, { locale }));
    return;
  }
  if (action === JOIN_ACTION) {
    const member = interaction.member;
    const name = (member && 'displayName' in member ? member.displayName : null) ?? interaction.user.globalName ?? interaction.user.username;
    const result = await joinTournament(tournament.id, guildId, interaction.user.id, name, memberRoleIds(interaction));
    const messages: Record<JoinResult['outcome'], () => string> = {
      joined: () => m.tourney_join_done({ title: tournament.title }, { locale }),
      closed: () => m.tourney_join_closed({}, { locale }),
      already: () => m.tourney_join_already({}, { locale }),
      waiting: () => m.tourney_join_waiting({ position: 'position' in result ? result.position : 0 }, { locale }),
      role: () => m.tourney_join_role({}, { locale }),
    };
    await reply(messages[result.outcome]());
    if (result.outcome === 'joined' || result.outcome === 'waiting') changed(interaction.client, guildId, tournament.id, true);
    return;
  }
  if (action === LEAVE_ACTION) {
    const { outcome, promoted } = await leaveTournament(tournament.id, interaction.user.id);
    const messages = {
      left_waiting: () => m.tourney_leave_waiting({ title: tournament.title }, { locale }),
      left: () => m.tourney_leave_done({ title: tournament.title }, { locale }),
      closed: () => m.tourney_leave_closed({}, { locale }),
      not_in: () => m.tourney_leave_not_in({}, { locale }),
    };
    await reply(messages[outcome]());
    if (outcome === 'left' || outcome === 'left_waiting') changed(interaction.client, guildId, tournament.id, true);
    await notifyPromoted(interaction.client, tournament.id, promoted);
  }
}

/** Prévient les pages ouvertes et remet le message à jour (tout de suite, ou groupé). */
function changed(client: Client, guildId: string, tournamentId: string, deferred = false): void {
  broadcastDashboardStateChange(guildId, TOURNAMENT_UPDATED);
  if (deferred) {
    scheduleTournamentRefresh(client, tournamentId);
    return;
  }
  refreshTournamentMessage(client, tournamentId).catch((error: unknown) => {
    logger.warn('Tournament', `Mise à jour du tournoi ${tournamentId} impossible:`, error);
  });
}

// ── Participants gérés par le staff ─────────────────────────────────────

export type EntrantRefusal = 'not_found' | 'locked' | 'bad_name' | 'already' | 'not_member';

const OPEN_STATUSES = ['DRAFT', 'REGISTRATION'];
/** Remplacer la personne derrière une place reste permis en cours de tournoi. */
const EDITABLE_STATUSES = ['DRAFT', 'REGISTRATION', 'RUNNING', 'FINISHED'];

async function memberName(client: Client, guildId: string, userId: string): Promise<string | null> {
  const guild = client.guilds.cache.get(guildId);
  const member = await guild?.members.fetch(userId).catch(() => null);
  return member ? member.displayName : null;
}

/** Ajoute un membre (son pseudo devient le nom) ou un nom libre ; placé en dernière tête de série. */
export async function addTournamentEntrant(
  client: Client,
  tournamentId: string,
  guildId: string,
  input: { userId?: string | null; name?: unknown },
): Promise<{ ok: true } | { ok: false; reason: EntrantRefusal }> {
  const name = input.userId ? (cleanTournamentEntrantName(input.name) ?? (await memberName(client, guildId, input.userId))) : cleanTournamentEntrantName(input.name);
  if (!name) return { ok: false, reason: input.userId ? 'not_member' : 'bad_name' };
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      if (!(await lockTournament(tx, tournamentId, OPEN_STATUSES))) return 'locked' as const;
      const last = await tx.tournamentEntrant.aggregate({ where: { tournamentId }, _max: { seed: true } });
      await tx.tournamentEntrant.create({ data: { tournamentId, guildId, userId: input.userId ?? null, name, seed: (last._max.seed ?? 0) + 1 } });
      if (input.userId) await tx.tournamentWaiter.deleteMany({ where: { tournamentId, userId: input.userId } });
      return null;
    });
    if (outcome) return { ok: false, reason: outcome };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { ok: false, reason: 'already' };
    throw error;
  }
  changed(client, guildId, tournamentId);
  return { ok: true };
}

/**
 * Renomme une place ou change la personne derrière (remplaçant) : l'id de la place, et
 * donc ses résultats, restent. Un membre ne peut pas tenir deux places.
 */
export async function updateTournamentEntrant(
  client: Client,
  tournamentId: string,
  guildId: string,
  entrantId: string,
  input: { userId?: string | null; name?: unknown },
): Promise<{ ok: true } | { ok: false; reason: EntrantRefusal }> {
  const data: { name?: string; userId?: string | null } = {};
  if (input.name !== undefined) {
    const name = cleanTournamentEntrantName(input.name);
    if (!name) return { ok: false, reason: 'bad_name' };
    data.name = name;
  }
  if (input.userId !== undefined) {
    data.userId = input.userId;
    if (input.userId && data.name === undefined) {
      const name = await memberName(client, guildId, input.userId);
      if (!name) return { ok: false, reason: 'not_member' };
      data.name = name;
    }
  }
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      if (!(await lockTournament(tx, tournamentId, EDITABLE_STATUSES))) return 'locked' as const;
      const updated = await tx.tournamentEntrant.updateMany({ where: { id: entrantId, tournamentId }, data });
      if (updated.count && data.userId) await tx.tournamentWaiter.deleteMany({ where: { tournamentId, userId: data.userId } });
      return updated.count ? null : ('not_found' as const);
    });
    if (outcome) return { ok: false, reason: outcome };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { ok: false, reason: 'already' };
    throw error;
  }
  changed(client, guildId, tournamentId);
  return { ok: true };
}

/**
 * Retirer une place n'est possible qu'avant le lancement : ensuite, on la remplace. La
 * place libérée va au premier de la liste d'attente.
 */
export async function removeTournamentEntrant(client: Client, tournamentId: string, guildId: string, entrantId: string): Promise<{ ok: true } | { ok: false; reason: EntrantRefusal }> {
  const outcome = await prisma.$transaction(async (tx): Promise<{ refusal: EntrantRefusal } | { promoted: string[] }> => {
    if (!(await lockTournament(tx, tournamentId, OPEN_STATUSES))) return { refusal: 'locked' };
    const removed = await tx.tournamentEntrant.deleteMany({ where: { id: entrantId, tournamentId } });
    return removed.count ? { promoted: await promoteWaiters(tx, tournamentId) } : { refusal: 'not_found' };
  });
  if ('refusal' in outcome) return { ok: false, reason: outcome.refusal };
  changed(client, guildId, tournamentId);
  void notifyPromoted(client, tournamentId, outcome.promoted);
  return { ok: true };
}

/** Nouvel ordre des têtes de série, avant le lancement. Les places non citées passent après. */
export async function reorderTournamentEntrants(client: Client, tournamentId: string, guildId: string, entrantIds: string[]): Promise<boolean> {
  const done = await prisma.$transaction(async (tx) => {
    if (!(await lockTournament(tx, tournamentId, OPEN_STATUSES))) return false;
    const entrants = await tx.tournamentEntrant.findMany({ where: { tournamentId } });
    const rank = new Map(entrantIds.map((id, i) => [id, i]));
    const ordered = orderTournamentEntrants(entrants).sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
    await Promise.all(ordered.map((entrant, i) => tx.tournamentEntrant.update({ where: { id: entrant.id }, data: { seed: i + 1 } })));
    return true;
  });
  if (done) changed(client, guildId, tournamentId);
  return done;
}

// ── Déroulement ────────────────────────────────────────────────────────

/**
 * Un tournoi de votes lancé depuis le brouillon, sans inscriptions (des films, des
 * logos…), n'a pas encore de message : le voici, pour suivre le tableau entre les votes.
 */
async function postTrackingMessage(client: Client, tournamentId: string): Promise<void> {
  const loaded = await loadTournament(tournamentId);
  if (!loaded || loaded.tournament.messageId) return;
  const message = await sendTournamentMessage(client, loaded);
  if (!message) return;
  const saved = await prisma.tournament.updateMany({ where: { id: tournamentId, messageId: null }, data: { messageId: message.id } });
  if (!saved.count) await message.delete().catch(() => null);
}

/** Ouvre les premiers votes d'un tournoi qui vient d'être lancé, sous son message de suivi. */
async function beginVotes(client: Client, tournamentId: string): Promise<void> {
  await postTrackingMessage(client, tournamentId);
  await syncTournamentVotes(client, tournamentId);
}

/** Fige les têtes de série (dans l'ordre choisi, ou tirées au sort) et ferme les inscriptions. */
export async function startTournament(client: Client, tournamentId: string, guildId: string, random: boolean): Promise<{ ok: true } | { ok: false; reason: TournamentStartBlocker }> {
  const blocker = await prisma.$transaction(async (tx) => {
    if (!(await lockTournament(tx, tournamentId, ['DRAFT', 'REGISTRATION']))) return 'ALREADY_STARTED' as const;
    const entrants = await tx.tournamentEntrant.findMany({ where: { tournamentId } });
    const settings = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId }, select: { voteMinutes: true, channelId: true } });
    const refused = tournamentStartBlocker({ status: 'REGISTRATION', entrantCount: entrants.length, ...settings });
    if (refused) return refused;
    const ordered = orderTournamentEntrants(entrants, random ? (max) => randomInt(0, max) : undefined);
    await Promise.all(ordered.map((entrant, i) => tx.tournamentEntrant.update({ where: { id: entrant.id }, data: { seed: i + 1 } })));
    await tx.tournament.update({ where: { id: tournamentId }, data: { status: 'RUNNING', startedAt: new Date(), finishedAt: null } });
    return null;
  });
  if (blocker) return { ok: false, reason: blocker };
  queueTournamentEventSync(client, tournamentId);
  changed(client, guildId, tournamentId);
  const started = await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { title: true, voteMinutes: true, _count: { select: { entrants: true } } } });
  if (started) {
    if (started.voteMinutes) {
      beginVotes(client, tournamentId).catch((error: unknown) => {
        logger.warn('Tournament', `Votes du tournoi ${tournamentId} non ouverts:`, error);
      });
    }
    kotboEventBus.publish('tournament:started', {
      guildId,
      tournamentId,
      title: started.title,
      participantCount: started._count.entrants,
      url: bracketPublicUrl(guildId, tournamentId),
      timestamp: Date.now(),
    });
  }
  return { ok: true };
}

export type ResultRef = { phase: number; stage: string; round: number; position: number };
/** Ce que publie le premier résultat d'un match, hors identifiants et lien. */
type MatchPlayed = { title: string; matchNumber: number; winnerUserId: string | null; winnerName: string; opponentNames: string[]; score: string };
type FirstResult = { event: MatchPlayed; winnerEntrantId: string };
export type ResultRefusal = TournamentResultError | 'tournament_not_running' | 'tournament_match_not_found';

/**
 * Enregistre (input) ou efface (null) le résultat d'un match, puis fait passer le tournoi
 * à terminé ou de nouveau en cours selon le tableau recalculé.
 *
 * `staffId` est null pour un résultat voté. `expected` n'accepte que le match encore à
 * jouer entre ces places : un vote échu n'écrase pas ce que le staff vient de saisir.
 */
export async function setTournamentResult(
  client: Client,
  tournamentId: string,
  guildId: string,
  ref: ResultRef,
  input: { scores?: unknown; places?: unknown } | null,
  staffId: string | null,
  expected?: string[],
): Promise<{ ok: true; board: TournamentBoard } | { ok: false; reason: ResultRefusal }> {
  const written = await prisma.$transaction(async (tx): Promise<{ refusal: ResultRefusal } | { played: FirstResult | null }> => {
    if (!(await lockTournament(tx, tournamentId, ['RUNNING', 'FINISHED']))) return { refusal: 'tournament_not_running' };
    const loaded = await loadTournament(tournamentId, guildId);
    if (!loaded) return { refusal: 'tournament_not_running' };
    const key = { tournamentId_phase_stage_round_position: { tournamentId, ...ref } };

    if (input === null) {
      await tx.tournamentResult.deleteMany({ where: { tournamentId, ...ref } });
      return { played: null };
    }
    const match = findTournamentMatch(loaded.board, ref.phase, ref.stage, ref.round, ref.position);
    if (!match) return { refusal: 'tournament_match_not_found' };
    const normalized = normalizeTournamentResult(match, input);
    if ('error' in normalized) return { refusal: normalized.error };
    const entrantIds = match.slots.map((slot) => slot!.id);
    if (expected && (match.status !== 'ready' || expected.join() !== entrantIds.join())) return { refusal: 'tournament_match_not_playable' };
    await tx.tournamentResult.upsert({
      where: key,
      create: { tournamentId, guildId, ...ref, entrantIds, scores: normalized.scores, reportedBy: staffId },
      update: { entrantIds, scores: normalized.scores, reportedBy: staffId },
    });
    // Seul le premier résultat d'un match compte comme joué : une correction ne redonne rien.
    if (match.status !== 'ready') return { played: null };
    const { winner, score } = tournamentResultOutcome(match.kind, normalized.scores);
    const names = match.slots.map((slot) => slot!.name);
    return {
      played: {
        winnerEntrantId: entrantIds[winner],
        event: {
          title: loaded.tournament.title,
          matchNumber: match.number,
          winnerUserId: loaded.entrants.find((entrant) => entrant.id === entrantIds[winner])?.userId ?? null,
          winnerName: names[winner],
          opponentNames: names.filter((_, i) => i !== winner),
          score,
        },
      },
    };
  });
  if ('refusal' in written) return { ok: false, reason: written.refusal };
  if (written.played) {
    kotboEventBus.publish('tournament:match-played', { guildId, tournamentId, ...written.played.event, url: bracketPublicUrl(guildId, tournamentId), timestamp: Date.now() });
    await settleTournamentBet(client, tournamentId, guildId, ref, written.played.winnerEntrantId).catch((error: unknown) => {
      logger.warn('Tournament', `Pronostics du tournoi ${tournamentId} non tranchés:`, error);
    });
  }

  // Le tableau se relit après l'écriture : c'est lui qui dit si le tournoi est fini.
  const loaded = (await loadTournament(tournamentId, guildId))!;
  const status = tournamentStatusAfterResult(loaded.tournament.status, loaded.board.complete);
  if (status !== loaded.tournament.status) {
    await prisma.tournament.updateMany({
      where: { id: tournamentId, status: loaded.tournament.status },
      data: { status, finishedAt: status === 'FINISHED' ? new Date() : null },
    });
    queueTournamentEventSync(client, tournamentId);
  }
  if (status === 'FINISHED') await announceChampion(loaded);
  if (loaded.tournament.voteMinutes) scheduleVotesSync(client, tournamentId);
  // Saisie, correction ou effacement, et la fin qui en découle : une série de résultats ne réécrit le message qu'une fois.
  changed(client, guildId, tournamentId, true);
  return { ok: true, board: loaded.board };
}

/**
 * Publie la fin du tournoi pour un champion pas encore annoncé. Le champ est réservé par
 * une écriture conditionnelle : deux saisies simultanées n'annoncent qu'une fois, et une
 * correction qui garde le même champion n'annonce rien.
 */
async function announceChampion(loaded: LoadedTournament): Promise<void> {
  const { tournament, board, entrants } = loaded;
  const champion = board.champion;
  if (!champion) return;
  const claimed = await prisma.tournament.updateMany({
    where: { id: tournament.id, OR: [{ announcedChampionId: null }, { announcedChampionId: { not: champion.id } }] },
    data: { announcedChampionId: champion.id },
  });
  if (!claimed.count) return;
  kotboEventBus.publish('tournament:finished', {
    guildId: tournament.guildId,
    tournamentId: tournament.id,
    title: tournament.title,
    championUserId: entrants.find((entrant) => entrant.id === champion.id)?.userId ?? null,
    championName: champion.name,
    participantCount: entrants.length,
    url: bracketPublicUrl(tournament.guildId, tournament.id),
    timestamp: Date.now(),
  });
}

/** Efface tous les résultats et rouvre les inscriptions (ou le brouillon sans message). */
export async function reopenTournament(client: Client, tournamentId: string, guildId: string): Promise<boolean> {
  const done = await prisma.$transaction(async (tx) => {
    if (!(await lockTournament(tx, tournamentId, ['RUNNING', 'FINISHED']))) return false;
    const { publishedAt, messageId, channelId } = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId }, select: { publishedAt: true, messageId: true, channelId: true } });
    await tx.tournamentResult.deleteMany({ where: { tournamentId } });
    await tx.tournament.update({
      where: { id: tournamentId },
      data: { status: publishedAt ? 'REGISTRATION' : 'DRAFT', startedAt: null, finishedAt: null, ...(publishedAt ? {} : { messageId: null }) },
    });
    // Un brouillon n'a pas de message : celui du suivi des votes s'en va.
    return { orphan: publishedAt ? null : messageId, channelId };
  });
  if (done) {
    if (done.orphan) {
      const channel = await fetchGuildChannel(client, guildId, done.channelId);
      if (channel?.isTextBased()) await channel.messages.delete(done.orphan).catch(() => null);
    }
    scheduleVotesSync(client, tournamentId);
    queueTournamentEventSync(client, tournamentId);
    // Les matchs pronostiqués ne se joueront pas tels quels : les mises sont rendues.
    await voidTournamentBets(client, tournamentId, guildId);
    changed(client, guildId, tournamentId);
  }
  return !!done;
}

export async function cancelTournament(client: Client, tournamentId: string, guildId: string): Promise<boolean> {
  const cancelled = await prisma.tournament.updateMany({
    where: { id: tournamentId, guildId, status: { in: ['DRAFT', 'REGISTRATION', 'RUNNING'] } },
    data: { status: 'CANCELLED', cancelledAt: new Date() },
  });
  if (cancelled.count) {
    scheduleVotesSync(client, tournamentId);
    queueTournamentEventSync(client, tournamentId);
    await voidTournamentBets(client, tournamentId, guildId);
    changed(client, guildId, tournamentId);
  }
  return cancelled.count > 0;
}

/** Supprime le tournoi, avec ses messages et son événement Discord s'il en a. */
export async function deleteTournament(client: Client, tournamentId: string, guildId: string): Promise<boolean> {
  const tournament = await prisma.tournament.findFirst({ where: { id: tournamentId, guildId } });
  if (!tournament) return false;
  // Avant la suppression, qui emporte les liens vers les paris et les votes.
  await voidTournamentBets(client, tournamentId, guildId);
  await deleteVoteMessages(client, tournamentId);
  if (tournament.messageId) {
    const channel = await fetchGuildChannel(client, guildId, tournament.channelId);
    if (channel?.isTextBased()) await channel.messages.delete(tournament.messageId).catch(() => null);
  }
  const { discordEventId } = await prisma.tournament.delete({ where: { id: tournamentId } });
  const guild = client.guilds.cache.get(guildId);
  if (guild) void deleteMirrorEvent(guild, discordEventId);
  broadcastDashboardStateChange(guildId, TOURNAMENT_UPDATED);
  return true;
}
