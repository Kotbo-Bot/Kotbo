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
import { MessageFlags, type ButtonInteraction, type Client } from 'discord.js';
import { Prisma, type Tournament, type TournamentEntrant } from '@prisma/client';
import {
  bracketPublicPath,
  buildTournament,
  cleanTournamentEntrantName,
  findTournamentMatch,
  lotteryRoleAllowed,
  normalizeTournamentResult,
  orderTournamentEntrants,
  readTournamentPhases,
  tournamentRegistrationBlocker,
  tournamentResultOutcome,
  tournamentStartBlocker,
  tournamentStatusAfterResult,
  type TournamentBoard,
  type TournamentEntrant as EngineEntrant,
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
import { getDashboardUrl } from '../../../api/shared.js';
import * as m from '../../../lib/paraglide/messages.js';
import { JOIN_ACTION, LEAVE_ACTION, TOURNEY_PREFIX, buildTournamentMessage } from './tournamentMessage.js';
import { settleTournamentBet, voidTournamentBets } from './tournamentBets.js';
import { areBetsAvailable } from '../../community/clanBetService.js';
import { deleteMirrorEvent, syncMirrorEvent } from '../mirrorEvent.js';
import { tournamentMirrorEvent } from '../mirrorEventPlan.js';

export { TOURNEY_PREFIX };
export const TOURNAMENTS_MODULE = 'tournaments';

/**
 * Sans saisie depuis ce délai, un tournoi en cours n'est plus prolongé : son événement se
 * termine de lui-même au lieu de rester « en direct » pour un tournoi oublié.
 */
const EVENT_IDLE_MS = 48 * 60 * 60 * 1000;

/** Les inscriptions et les résultats rapprochés ne remettent le message à jour qu'une fois. */
const REFRESH_DELAY_MS = 5_000;

type TournamentRow = Tournament;
type EntrantRow = TournamentEntrant;
/** Raison des mises à jour poussées aux pages ouvertes du dashboard. */
export const TOURNAMENT_UPDATED = 'tournament_updated';

/** Participants dans l'ordre des têtes de série, renumérotés de 1 à n pour le moteur. */
export function engineEntrants(entrants: EntrantRow[]): EngineEntrant[] {
  return orderTournamentEntrants(entrants).map((entrant, i) => ({ id: entrant.id, name: entrant.name, seed: i + 1 }));
}

export type LoadedTournament = { tournament: TournamentRow; entrants: EntrantRow[]; board: TournamentBoard };

/** Le tournoi, ses participants dans l'ordre et son tableau recalculé. */
export async function loadTournament(tournamentId: string, guildId?: string): Promise<LoadedTournament | null> {
  const tournament = await prisma.tournament.findFirst({ where: { id: tournamentId, ...(guildId ? { guildId } : {}) } });
  if (!tournament) return null;
  const [entrants, results] = await Promise.all([
    prisma.tournamentEntrant.findMany({ where: { tournamentId } }),
    prisma.tournamentResult.findMany({ where: { tournamentId } }),
  ]);
  const ordered = orderTournamentEntrants(entrants);
  const board = buildTournament(readTournamentPhases(tournament.phases), engineEntrants(entrants), results);
  return { tournament, entrants: ordered, board };
}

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

/** Page publique du tableau, ouverte à tous sans connexion. */
export const bracketPublicUrl = (guildId: string, tournamentId: string) =>
  `${getDashboardUrl().replace(/\/$/, '')}${bracketPublicPath(guildId, tournamentId)}`;

async function messageFor(loaded: LoadedTournament) {
  const { tournament } = loaded;
  const locale = await resolveGuildLocale(tournament.guildId);
  const betsAvailable = tournament.status === 'RUNNING' && (await areBetsAvailable(tournament.guildId));
  return buildTournamentMessage(tournament, readTournamentPhases(tournament.phases), loaded.entrants, loaded.board, locale, bracketPublicUrl(tournament.guildId, tournament.id), betsAvailable);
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
  await message.edit({ ...(await messageFor(loaded)), allowedMentions: { parse: [] } }).catch((error: unknown) => {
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
    where: { status: 'RUNNING', discordEventId: { not: null }, updatedAt: { gte: new Date(Date.now() - EVENT_IDLE_MS) } },
    select: { id: true },
  });
  for (const { id } of running) {
    await syncTournamentEvent(client, id).catch((error: unknown) => {
      logger.warn('Tournament', `Événement Discord du tournoi ${id} non prolongé:`, error);
    });
  }
}

const scheduledRefreshes = new Map<string, NodeJS.Timeout>();

function scheduleTournamentRefresh(client: Client, tournamentId: string): void {
  if (scheduledRefreshes.has(tournamentId)) return;
  const timer = setTimeout(() => {
    scheduledRefreshes.delete(tournamentId);
    refreshTournamentMessage(client, tournamentId).catch((error: unknown) => {
      logger.warn('Tournament', `Mise à jour différée du tournoi ${tournamentId} impossible:`, error);
    });
  }, REFRESH_DELAY_MS);
  timer.unref?.();
  scheduledRefreshes.set(tournamentId, timer);
}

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

  const channel = await fetchGuildChannel(client, tournament.guildId, tournament.channelId);
  if (!channel?.isTextBased() || !channel.isSendable()) return { ok: false, reason: 'CHANNEL_UNAVAILABLE' };

  // Le message est construit comme ouvert : c'est l'état qu'il aura une fois envoyé.
  const payload = await messageFor({ ...loaded, tournament: { ...tournament, status: 'REGISTRATION' } });
  const message = await channel.send({ ...payload, allowedMentions: { parse: [] } }).catch((error: unknown) => {
    logger.error('Tournament', `Publication du tournoi ${tournament.id} impossible:`, error);
    return null;
  });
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

type JoinOutcome = 'joined' | 'closed' | 'already' | 'full' | 'role';

async function joinTournament(tournamentId: string, guildId: string, userId: string, name: string, roleIds: string[]): Promise<JoinOutcome> {
  try {
    return await prisma.$transaction(async (tx): Promise<JoinOutcome> => {
      if (!(await lockTournament(tx, tournamentId, ['REGISTRATION']))) return 'closed';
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
      if (blocker) return blocker;
      await tx.tournamentEntrant.create({ data: { tournamentId, guildId, userId, name } });
      return 'joined';
    });
  } catch (error) {
    // Deux clics simultanés : l'unicité (tournoi, membre) refuse le second.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return 'already';
    throw error;
  }
}

/** Seul le membre lui-même se désinscrit, et seulement tant que les inscriptions sont ouvertes. */
async function leaveTournament(tournamentId: string, userId: string): Promise<'left' | 'closed' | 'not_in'> {
  return prisma.$transaction(async (tx): Promise<'left' | 'closed' | 'not_in'> => {
    if (!(await lockTournament(tx, tournamentId, ['REGISTRATION']))) return 'closed';
    const removed = await tx.tournamentEntrant.deleteMany({ where: { tournamentId, userId } });
    return removed.count > 0 ? 'left' : 'not_in';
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
  const [action, tournamentId] = interaction.customId.slice(TOURNEY_PREFIX.length).split(':');
  const tournament = tournamentId ? await prisma.tournament.findFirst({ where: { id: tournamentId, guildId }, select: { id: true, title: true } }) : null;
  if (!tournament) {
    await reply(m.tourney_join_closed({}, { locale }));
    return;
  }

  if (action === JOIN_ACTION) {
    const member = interaction.member;
    const name = (member && 'displayName' in member ? member.displayName : null) ?? interaction.user.globalName ?? interaction.user.username;
    const outcome = await joinTournament(tournament.id, guildId, interaction.user.id, name, memberRoleIds(interaction));
    const messages: Record<JoinOutcome, () => string> = {
      joined: () => m.tourney_join_done({ title: tournament.title }, { locale }),
      closed: () => m.tourney_join_closed({}, { locale }),
      already: () => m.tourney_join_already({}, { locale }),
      full: () => m.tourney_join_full({}, { locale }),
      role: () => m.tourney_join_role({}, { locale }),
    };
    await reply(messages[outcome]());
    if (outcome === 'joined') changed(interaction.client, guildId, tournament.id, true);
    return;
  }
  if (action === LEAVE_ACTION) {
    const outcome = await leaveTournament(tournament.id, interaction.user.id);
    const messages = {
      left: () => m.tourney_leave_done({ title: tournament.title }, { locale }),
      closed: () => m.tourney_leave_closed({}, { locale }),
      not_in: () => m.tourney_leave_not_in({}, { locale }),
    };
    await reply(messages[outcome]());
    if (outcome === 'left') changed(interaction.client, guildId, tournament.id, true);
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

/** Retirer une place n'est possible qu'avant le lancement : ensuite, on la remplace. */
export async function removeTournamentEntrant(client: Client, tournamentId: string, guildId: string, entrantId: string): Promise<{ ok: true } | { ok: false; reason: EntrantRefusal }> {
  const outcome = await prisma.$transaction(async (tx) => {
    if (!(await lockTournament(tx, tournamentId, OPEN_STATUSES))) return 'locked' as const;
    const removed = await tx.tournamentEntrant.deleteMany({ where: { id: entrantId, tournamentId } });
    return removed.count ? null : ('not_found' as const);
  });
  if (outcome) return { ok: false, reason: outcome };
  changed(client, guildId, tournamentId);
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

/** Fige les têtes de série (dans l'ordre choisi, ou tirées au sort) et ferme les inscriptions. */
export async function startTournament(client: Client, tournamentId: string, guildId: string, random: boolean): Promise<{ ok: true } | { ok: false; reason: TournamentStartBlocker }> {
  const blocker = await prisma.$transaction(async (tx) => {
    if (!(await lockTournament(tx, tournamentId, ['DRAFT', 'REGISTRATION']))) return 'ALREADY_STARTED' as const;
    const entrants = await tx.tournamentEntrant.findMany({ where: { tournamentId } });
    const refused = tournamentStartBlocker({ status: 'REGISTRATION', entrantCount: entrants.length });
    if (refused) return refused;
    const ordered = orderTournamentEntrants(entrants, random ? (max) => randomInt(0, max) : undefined);
    await Promise.all(ordered.map((entrant, i) => tx.tournamentEntrant.update({ where: { id: entrant.id }, data: { seed: i + 1 } })));
    await tx.tournament.update({ where: { id: tournamentId }, data: { status: 'RUNNING', startedAt: new Date(), finishedAt: null } });
    return null;
  });
  if (blocker) return { ok: false, reason: blocker };
  queueTournamentEventSync(client, tournamentId);
  changed(client, guildId, tournamentId);
  const started = await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { title: true, _count: { select: { entrants: true } } } });
  if (started) {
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
 */
export async function setTournamentResult(
  client: Client,
  tournamentId: string,
  guildId: string,
  ref: ResultRef,
  input: { scores?: unknown; places?: unknown } | null,
  staffId: string,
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
    const { messageId } = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId }, select: { messageId: true } });
    await tx.tournamentResult.deleteMany({ where: { tournamentId } });
    await tx.tournament.update({ where: { id: tournamentId }, data: { status: messageId ? 'REGISTRATION' : 'DRAFT', startedAt: null, finishedAt: null } });
    return true;
  });
  if (done) {
    queueTournamentEventSync(client, tournamentId);
    // Les matchs pronostiqués ne se joueront pas tels quels : les mises sont rendues.
    await voidTournamentBets(client, tournamentId, guildId);
    changed(client, guildId, tournamentId);
  }
  return done;
}

export async function cancelTournament(client: Client, tournamentId: string, guildId: string): Promise<boolean> {
  const cancelled = await prisma.tournament.updateMany({
    where: { id: tournamentId, guildId, status: { in: ['DRAFT', 'REGISTRATION', 'RUNNING'] } },
    data: { status: 'CANCELLED', cancelledAt: new Date() },
  });
  if (cancelled.count) {
    queueTournamentEventSync(client, tournamentId);
    await voidTournamentBets(client, tournamentId, guildId);
    changed(client, guildId, tournamentId);
  }
  return cancelled.count > 0;
}

/** Supprime le tournoi, avec son message et son événement Discord s'il en a. */
export async function deleteTournament(client: Client, tournamentId: string, guildId: string): Promise<boolean> {
  const tournament = await prisma.tournament.findFirst({ where: { id: tournamentId, guildId } });
  if (!tournament) return false;
  // Avant la suppression, qui emporte les liens vers les paris.
  await voidTournamentBets(client, tournamentId, guildId);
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
