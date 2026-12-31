import { ticketAccessRoleIds } from './ticketRoles.js';
import { ticketBotOverwrite, ticketServerId } from './ticketGuildChannel.js';
import { RESET_AUTOMATIONS } from './ticketCloseRequestService.js';
import type { Ticket } from '@prisma/client';
import type { ColorResolvable, OverwriteResolvable } from 'discord.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  type Client,
  EmbedBuilder,
  PermissionFlagsBits,
  TextChannel,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { COLORS } from '../../utils/embeds.js';
import { broadcastDashboardStateChange } from '../../api/shared/sharding.js';
import { generateTranscript, type ParsedTranscriptMessage } from './transcriptService.js';
import { loadTranscriptMessages } from './transcriptReader.js';
import { ticketTranscriptFilter } from './ticketTranscriptOptions.js';
import { resolveReopenMax } from './ticketQuotaService.js';
import { plainMessage, resolveGuildLocale, type BotLocale, type PlainMessageKey } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

/**
 * Cycle de vie d'un ticket au-dela de « ouvert / ferme » : rangement en
 * archives, verrou anti-suppression, et remise en service depuis une
 * transcription.
 *
 * Ces trois operations sont declenchees depuis trois surfaces (boutons Discord,
 * commande `/ticket`, API dashboard). Les regrouper ici evite que chacune
 * reimplemente ses propres garde-fous - la limite de restauration, notamment,
 * ne vivait que dans la route dashboard et n'existait donc pas cote Discord.
 */

export type TicketActor = { id: string; username: string };

// ─────────────────────────────────────────────────────────────
// Verrou anti-suppression
// ─────────────────────────────────────────────────────────────

export type DeletionLockState = {
  locked: boolean;
  /** `null` quand le verrou n'a pas d'echeance. */
  until: Date | null;
  reason: string | null;
  byId: string | null;
  byName: string | null;
};

/**
 * Etat reel du verrou, echeance comprise.
 *
 * Un verrou expire est traite comme absent sans attendre qu'une tache de fond
 * le nettoie : la date fait foi, le drapeau n'est qu'un cache.
 */
export function resolveDeletionLock(ticket: Pick<Ticket,
  'deletionLocked' | 'deletionLockedUntil' | 'deletionLockReason' | 'deletionLockedById' | 'deletionLockedByName'
>): DeletionLockState {
  const until = ticket.deletionLockedUntil ? new Date(ticket.deletionLockedUntil) : null;
  const expired = until !== null && until.getTime() <= Date.now();
  return {
    locked: ticket.deletionLocked && !expired,
    until,
    reason: ticket.deletionLockReason ?? null,
    byId: ticket.deletionLockedById ?? null,
    byName: ticket.deletionLockedByName ?? null,
  };
}

/** Message affiche a qui tente une suppression bloquee. */
export function deletionLockMessage(lock: DeletionLockState, locale: BotLocale = 'fr'): string {
  const o = { locale };
  const holder = lock.byId ? `<@${lock.byId}>` : (lock.byName ?? m.y5_ticketLifecycleService_lock_staff({}, o));
  const until = lock.until
    ? m.y5_ticketLifecycleService_lock_until({ ts: Math.floor(lock.until.getTime() / 1000) }, o)
    : m.y5_ticketLifecycleService_lock_forever({}, o);
  const reason = lock.reason ? m.y5_ticketLifecycleService_lock_reason({ reason: lock.reason }, o) : '';
  return m.y5_ticketLifecycleService_lock_message({ holder, until, reason }, o);
}

export async function lockTicketDeletion(
  ticketId: string,
  actor: TicketActor,
  options: { durationMs?: number | null; reason?: string | null } = {},
): Promise<Ticket> {
  const until = options.durationMs && options.durationMs > 0
    ? new Date(Date.now() + options.durationMs)
    : null;
  const updated = await prisma.ticket.update({
    where: { id: ticketId },
    data: {
      deletionLocked: true,
      deletionLockedUntil: until,
      deletionLockedById: actor.id,
      deletionLockedByName: actor.username,
      deletionLockReason: options.reason?.trim() || null,
    },
  });
  broadcastDashboardStateChange(updated.guildId, 'tickets_updated');
  return updated;
}

export async function unlockTicketDeletion(ticketId: string): Promise<Ticket> {
  const updated = await prisma.ticket.update({
    where: { id: ticketId },
    data: {
      deletionLocked: false,
      deletionLockedUntil: null,
      deletionLockedById: null,
      deletionLockedByName: null,
      deletionLockReason: null,
    },
  });
  broadcastDashboardStateChange(updated.guildId, 'tickets_updated');
  return updated;
}

/** Durees proposees dans le selecteur de verrou, en millisecondes. */
export const DELETION_LOCK_DURATIONS: { value: string; labelKey: PlainMessageKey; ms: number | null }[] = [
  { value: '7d', labelKey: 'y5_ticketLifecycleService_duration_7d', ms: 7 * 24 * 60 * 60 * 1000 },
  { value: '30d', labelKey: 'y5_ticketLifecycleService_duration_30d', ms: 30 * 24 * 60 * 60 * 1000 },
  { value: '90d', labelKey: 'y5_ticketLifecycleService_duration_90d', ms: 90 * 24 * 60 * 60 * 1000 },
  { value: 'permanent', labelKey: 'y5_ticketLifecycleService_duration_permanent', ms: null },
];

export function lockDurationLabel(value: string, locale: BotLocale): string {
  const duration = DELETION_LOCK_DURATIONS.find((d) => d.value === value);
  return duration ? plainMessage(duration.labelKey)({}, { locale }) : value;
}

export function resolveLockDuration(value: string): number | null {
  return DELETION_LOCK_DURATIONS.find((d) => d.value === value)?.ms ?? null;
}

// ─────────────────────────────────────────────────────────────
// Archivage
// ─────────────────────────────────────────────────────────────

/**
 * Permissions d'un salon archive : tout le monde perd la parole, le staff garde
 * la lecture. L'auteur ne conserve la sienne que si le serveur le veut bien -
 * une archive sert souvent a garder une trace hors de sa vue.
 */
function buildArchivePermissionOverwrites(
  guild: { roles: { everyone: { id: string }; cache: { has(id: string): boolean } } },
  ticket: Ticket,
  guildConfig: { ticketArchiveKeepOpenerView: boolean },
  botId: string | undefined,
): OverwriteResolvable[] {
  const readOnly = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory];
  const overwrites: OverwriteResolvable[] = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
    {
      id: ticket.userId,
      allow: guildConfig.ticketArchiveKeepOpenerView ? readOnly : [],
      deny: guildConfig.ticketArchiveKeepOpenerView
        ? [PermissionFlagsBits.SendMessages]
        : [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages],
    },
    ...(botId ? [ticketBotOverwrite(botId)] : []),
  ];

  // Un rôle supprimé depuis ferait échouer toute la pose des permissions.
  for (const roleId of ticketAccessRoleIds(guildConfig, ticket).filter((id) => guild.roles.cache.has(id))) {
    overwrites.push({ id: roleId, allow: readOnly, deny: [PermissionFlagsBits.SendMessages] });
  }
  return overwrites;
}

const CHANNEL_STATE_PREFIX = /^(ticket|fermé|fermer|closed|archive)-/;

function archivedChannelName(current: string): string {
  return `archive-${current.replace(CHANNEL_STATE_PREFIX, '')}`.slice(0, 100);
}

function closedChannelName(current: string, locale: BotLocale): string {
  return `${m.y3_ticket_closed_prefix({}, { locale })}-${current.replace(CHANNEL_STATE_PREFIX, '')}`.slice(0, 100);
}

export type ArchiveResult = {
  ticket: Ticket;
  transcriptId: string | null;
  /** `null` quand le salon n'existait plus : le ticket est archive quand meme. */
  channelId: string | null;
};

/**
 * Range un ticket sans rien detruire : transcription figee, salon verrouille en
 * lecture seule et deplace dans la categorie d'archives quand elle est
 * configuree.
 *
 * La categorie d'origine est memorisee pour que le desarchivage remette le
 * salon exactement d'ou il vient, et pas dans la categorie tickets par defaut.
 */
export async function archiveTicket(
  client: Client,
  ticketId: string,
  actor: TicketActor,
): Promise<ArchiveResult> {
  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) throw new Error('Ticket introuvable.');
  if (ticket.status === 'PENDING' || ticket.status === 'QUEUED' || ticket.status === 'REJECTED') {
    throw new Error("Une demande qui n'a jamais donne lieu a un salon ne s'archive pas.");
  }

  const serverId = ticketServerId(ticket);
  const guildConfig = await prisma.guild.findUnique({ where: { id: serverId } });
  if (!guildConfig) throw new Error('Configuration du serveur introuvable.');
  const o = { locale: await resolveGuildLocale(serverId, client.guilds.cache.get(serverId)?.preferredLocale) };

  // La place est prise avant d'agir : deux clics ne font pas deux transcriptions.
  const { count } = await prisma.ticket.updateMany({
    where: { id: ticketId, status: ticket.status, NOT: { status: 'ARCHIVED' } },
    data: {
      status: 'ARCHIVED',
      archivedById: actor.id,
      archivedByName: actor.username,
      archivedAt: new Date(),
      closedAt: ticket.closedAt ?? new Date(),
      closedById: ticket.closedById ?? actor.id,
      closedByName: ticket.closedByName ?? actor.username,
    },
  });
  if (count === 0) throw new UserFacingError(m.tkl_err_changed({}, o));

  const channelId = ticket.channelId ?? ticket.threadId;
  const channel = channelId
    ? await client.channels.fetch(channelId).catch(() => null)
    : null;

  let transcriptId = ticket.transcriptId;
  let fromCategoryId: string | null = null;

  if (channel instanceof TextChannel) {
    // La transcription est refaite a l'archivage : le salon a pu vivre apres sa
    // fermeture, et une archive doit refleter son dernier etat.
    try {
      const transcript = await generateTranscript(channel, ticketTranscriptFilter(ticket, guildConfig), 'ticket');
      transcriptId = transcript.id;
    } catch (err) {
      logger.error('Ticket', `Archivage : transcription impossible pour ${ticketId}:`, err);
    }

    fromCategoryId = channel.parentId ?? null;

    try {
      await channel.permissionOverwrites.set(
        buildArchivePermissionOverwrites(channel.guild, ticket, guildConfig, client.user?.id),
        m.y5_ticketLifecycleService_audit_archived_by({ user: actor.username }, o),
      );
    } catch (err) {
      logger.error('Ticket', `Archivage : permissions non appliquees sur ${channel.id}:`, err);
    }

    const archiveCategoryId = guildConfig.ticketArchiveCategoryId;
    if (archiveCategoryId && archiveCategoryId !== channel.parentId) {
      const category = await client.channels.fetch(archiveCategoryId).catch(() => null);
      if (category && category.type === ChannelType.GuildCategory) {
        // `lockPermissions: false` : les surcharges qu'on vient de poser priment
        // sur celles de la categorie d'accueil.
        await channel.setParent(category.id, { lockPermissions: false, reason: m.y5_ticketLifecycleService_audit_archived_by({ user: actor.username }, o) })
          .catch((err) => logger.error('Ticket', `Archivage : deplacement impossible pour ${channel.id}:`, err));
      } else {
        logger.warn('Ticket', `Categorie d'archives ${archiveCategoryId} introuvable sur ${serverId}.`);
      }
    }

    await channel.setName(archivedChannelName(channel.name), m.y5_ticketLifecycleService_audit_archived({}, o)).catch(() => null);

    const embed = new EmbedBuilder()
      .setTitle(m.y5_ticketLifecycleService_archived_title({}, o))
      .setDescription(m.y5_ticketLifecycleService_archived_desc({ user: actor.id }, o))
      .setColor(COLORS.warning as ColorResolvable)
      .setTimestamp()
      .setFooter({ text: `Kotbo · Ticket ID: ${ticket.id}` });

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`ticket:unarchive:${ticket.id}`).setLabel(m.y5_ticketLifecycleService_button_unarchive({}, o)).setStyle(ButtonStyle.Success).setEmoji('📤'),
    );

    await channel.send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } }).catch(() => null);
  }

  const updated = await prisma.ticket.update({
    where: { id: ticketId },
    data: { transcriptId, archivedFromCategoryId: fromCategoryId },
  });

  broadcastDashboardStateChange(updated.guildId, 'tickets_updated');
  return { ticket: updated, transcriptId, channelId: channel instanceof TextChannel ? channel.id : null };
}

/**
 * Remet un ticket archive a sa place : categorie d'origine, nom de salon clos et
 * acces du staff retabli. Le ticket repart au statut `CLOSED`, pas `OPEN` : le
 * desarchivage rend le dossier manipulable, la reouverture reste un geste a
 * part.
 */
export async function unarchiveTicket(
  client: Client,
  ticketId: string,
  actor: TicketActor,
): Promise<Ticket> {
  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) throw new Error('Ticket introuvable.');

  const serverId = ticketServerId(ticket);
  const guildConfig = await prisma.guild.findUnique({ where: { id: serverId } });
  if (!guildConfig) throw new Error('Configuration du serveur introuvable.');
  const o = { locale: await resolveGuildLocale(serverId, client.guilds.cache.get(serverId)?.preferredLocale) };

  const { count } = await prisma.ticket.updateMany({
    where: { id: ticketId, status: 'ARCHIVED' },
    data: {
      status: 'CLOSED',
      archivedById: null,
      ...RESET_AUTOMATIONS,
      archivedByName: null,
      archivedAt: null,
      archivedFromCategoryId: null,
    },
  });
  if (count === 0) throw new UserFacingError(m.tkl_err_changed({}, o));

  const channelId = ticket.channelId ?? ticket.threadId;
  const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;

  if (channel instanceof TextChannel) {
    const targetCategoryId = ticket.archivedFromCategoryId
      ?? ticket.categoryId
      ?? guildConfig.ticketCategoryId
      ?? null;
    if (targetCategoryId && targetCategoryId !== channel.parentId) {
      const category = await client.channels.fetch(targetCategoryId).catch(() => null);
      if (category && category.type === ChannelType.GuildCategory) {
        await channel.setParent(category.id, { lockPermissions: false, reason: m.y5_ticketLifecycleService_audit_unarchived_by({ user: actor.username }, o) })
          .catch(() => null);
      }
    }

    for (const roleId of ticketAccessRoleIds(guildConfig, ticket).filter((id) => channel.guild.roles.cache.has(id))) {
      await channel.permissionOverwrites.edit(roleId, {
        ViewChannel: true, SendMessages: true, ReadMessageHistory: true, EmbedLinks: true, AttachFiles: true,
      }).catch(() => null);
    }

    await channel.setName(closedChannelName(channel.name, o.locale), m.y5_ticketLifecycleService_audit_unarchived({}, o)).catch(() => null);

    const embed = new EmbedBuilder()
      .setTitle(m.y5_ticketLifecycleService_unarchived_title({}, o))
      .setDescription(m.y5_ticketLifecycleService_unarchived_desc({ user: actor.id }, o))
      .setColor(COLORS.primary as ColorResolvable)
      .setTimestamp()
      .setFooter({ text: `Kotbo · Ticket ID: ${ticket.id}` });

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`ticket:reopen:${ticket.id}`).setLabel(m.y5_ticketLifecycleService_button_reopen({}, o)).setStyle(ButtonStyle.Success).setEmoji('🔓'),
      new ButtonBuilder().setCustomId(`ticket:archive:${ticket.id}`).setLabel(m.y5_ticketLifecycleService_button_archive({}, o)).setStyle(ButtonStyle.Secondary).setEmoji('📦'),
    );

    await channel.send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } }).catch(() => null);
  }

  broadcastDashboardStateChange(ticket.guildId, 'tickets_updated');
  return await prisma.ticket.findUnique({ where: { id: ticketId } }) ?? ticket;
}

// ─────────────────────────────────────────────────────────────
// Restauration depuis une transcription
// ─────────────────────────────────────────────────────────────

/**
 * Plafond de reouvertures applique quand le serveur n'en configure pas.
 *
 * Le quota `ticketQuotaReopenMax` le remplace des qu'il est actif ; cette
 * constante reste le repli des appelants qui n'ont pas la config sous la main.
 */
export const MAX_TICKET_RESTORES = 3;

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const ONE_WEEK_MS = 7 * ONE_DAY_MS;

/**
 * La deuxieme restauration attend un jour, la troisieme une semaine : une
 * reouverture doit rester un recours, pas un aller-retour permanent sur un
 * dossier clos.
 */
export function checkRestoreEligibility(
  ticket: Pick<Ticket, 'status' | 'transcriptId' | 'restoreCount' | 'lastRestoredAt'>,
  /** Plafond du serveur. `null` leve la limite de nombre ; les delais restent. */
  maxRestores: number | null = MAX_TICKET_RESTORES,
  locale: BotLocale = 'fr',
): { ok: true } | { ok: false; error: string } {
  const o = { locale };
  if (ticket.status !== 'CLOSED' && ticket.status !== 'ARCHIVED') {
    return { ok: false, error: m.y5_ticketLifecycleService_restore_closed_only({}, o) };
  }
  if (!ticket.transcriptId) {
    return { ok: false, error: m.y5_ticketLifecycleService_restore_no_transcript({}, o) };
  }

  const restoreCount = ticket.restoreCount ?? 0;
  if (maxRestores !== null && restoreCount >= maxRestores) {
    return { ok: false, error: m.y5_ticketLifecycleService_restore_limit({ max: maxRestores }, o) };
  }

  const lastRestoredAt = ticket.lastRestoredAt ? new Date(ticket.lastRestoredAt).getTime() : null;
  if (restoreCount === 1 && lastRestoredAt) {
    const elapsed = Date.now() - lastRestoredAt;
    if (elapsed < ONE_DAY_MS) {
      const remaining = Math.ceil((ONE_DAY_MS - elapsed) / (60 * 60 * 1000));
      return { ok: false, error: m.y5_ticketLifecycleService_restore_wait_day({ hours: remaining }, o) };
    }
  }
  if (restoreCount === 2 && lastRestoredAt) {
    const elapsed = Date.now() - lastRestoredAt;
    if (elapsed < ONE_WEEK_MS) {
      const remainingDays = Math.ceil((ONE_WEEK_MS - elapsed) / ONE_DAY_MS);
      return { ok: false, error: m.y5_ticketLifecycleService_restore_wait_week({ days: remainingDays }, o) };
    }
  }
  return { ok: true };
}

/** Quand la prochaine restauration redevient possible, ou `null` si tout de suite. */
export function nextRestoreAvailableAt(ticket: Pick<Ticket, 'restoreCount' | 'lastRestoredAt'>): Date | null {
  const restoreCount = ticket.restoreCount ?? 0;
  if (!ticket.lastRestoredAt) return null;
  const last = new Date(ticket.lastRestoredAt).getTime();
  if (restoreCount === 1) return new Date(last + ONE_DAY_MS);
  if (restoreCount === 2) return new Date(last + ONE_WEEK_MS);
  return null;
}

export type RestoreOrigin = 'DASHBOARD' | 'DISCORD' | 'MEMBER';

const RESTORE_ORIGIN_KEY = {
  DASHBOARD: 'y5_ticketLifecycleService_origin_dashboard',
  DISCORD: 'y5_ticketLifecycleService_origin_discord',
  MEMBER: 'y5_ticketLifecycleService_origin_member',
} as const satisfies Record<RestoreOrigin, PlainMessageKey>;

/**
 * Recree le salon d'un ticket clos et y rejoue sa transcription via webhook.
 *
 * Extrait de la route dashboard pour que le bouton Discord applique exactement
 * les memes regles : deux implantations auraient diverge sur les quotas de
 * restauration, ce qui est precisement la limite qu'on cherche a tenir.
 */
export async function restoreTicketFromTranscript(
  client: Client,
  ticketId: string,
  actor: TicketActor,
  origin: RestoreOrigin = 'DISCORD',
): Promise<{ channelId: string; ticket: Ticket }> {
  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) throw new Error('Ticket introuvable.');

  const serverId = ticketServerId(ticket);
  const guildConfig = await prisma.guild.findUnique({ where: { id: serverId } });
  if (!guildConfig) throw new Error('Serveur introuvable.');
  const discordGuild = client.guilds.cache.get(serverId)
    ?? await client.guilds.fetch(serverId).catch(() => null);
  if (!discordGuild) throw new Error('Serveur Discord introuvable.');
  const locale = await resolveGuildLocale(serverId, discordGuild.preferredLocale);
  const o = { locale };

  // Le plafond du type de ticket, comme chez les appelants (`null` : aucun plafond).
  const maxRestores = resolveReopenMax(guildConfig, ticket.ticketTypeId);
  const eligibility = checkRestoreEligibility(ticket, maxRestores, locale);
  if (!eligibility.ok) throw new UserFacingError(eligibility.error);
  const restoreLabel = (count: number) => (maxRestores === null ? `${count}` : `${count}/${maxRestores}`);

  const transcript = await prisma.transcript.findUnique({ where: { id: ticket.transcriptId! } });
  if (!transcript) throw new Error('Transcription introuvable.');
  // Lue avant de créer le salon : JSON ou HTML historique, même forme.
  const transcriptMessages = loadTranscriptMessages(transcript);

  // Un ticket relayé garde la catégorie du serveur du staff : le nouveau salon naît sur le serveur du ticket.
  const categoryId = (ticket.staffServerGuildId ? null : ticket.categoryId) || guildConfig.ticketCategoryId || null;
  const ticketCategory = categoryId
    ? await client.channels.fetch(categoryId).catch(() => null)
    : null;
  const accessRoleIds = ticketAccessRoleIds(guildConfig, ticket).filter((id) => discordGuild.roles.cache.has(id));

  const originLabel = plainMessage(RESTORE_ORIGIN_KEY[origin])({}, o);

  const cleanedUsername = ticket.username.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || m.y5_ticketLifecycleService_default_member({}, o);
  const channelName = `ticket-${cleanedUsername}`.slice(0, 100);

  const memberPerms = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.AttachFiles,
  ];
  const permissionOverwrites: OverwriteResolvable[] = [
    { id: discordGuild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: ticket.userId, allow: memberPerms },
  ];
  if (client.user) permissionOverwrites.push(ticketBotOverwrite(client.user.id));
  permissionOverwrites.push(...accessRoleIds.map((id) => ({ id, allow: memberPerms })));

  // La place est prise avant de créer le salon : deux réouvertures à la fois en créaient deux.
  const { count } = await prisma.ticket.updateMany({
    where: { id: ticketId, status: ticket.status, restoreCount: ticket.restoreCount },
    data: { status: 'OPEN', restoreCount: { increment: 1 }, lastRestoredAt: new Date() },
  });
  if (count === 0) throw new UserFacingError(m.tkl_err_changed({}, o));

  let ticketChannel: TextChannel | null = null;
  let updated: Ticket;
  try {
    ticketChannel = await discordGuild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: ticketCategory && ticketCategory.type === ChannelType.GuildCategory ? ticketCategory.id : undefined,
      topic: m.y5_ticketLifecycleService_restored_topic({ user: ticket.username, reason: ticket.reason }, o).slice(0, 1024),
      permissionOverwrites,
    });
    updated = await prisma.ticket.update({
      where: { id: ticketId },
      data: {
        channelId: ticketChannel.id,
        // Le ticket repart en salon sur son serveur, quel qu'ait été son mode d'avant.
        mode: 'CHANNEL',
        threadId: null,
        staffServerGuildId: null,
        lockUntilClaim: false,
        ...(ticket.staffServerGuildId ? { categoryId } : {}),
        ...RESET_AUTOMATIONS,
        claimedById: null,
        claimedByName: null,
        closedById: null,
        closedByName: null,
        closedAt: null,
        // Une restauration sort forcement le ticket des archives : le salon
        // d'archive n'est plus celui du ticket.
        archivedById: null,
        archivedByName: null,
        archivedAt: null,
        archivedFromCategoryId: null,
      },
    });
  } catch (err) {
    await ticketChannel?.delete().catch(() => null);
    await prisma.ticket.updateMany({
      where: { id: ticketId },
      data: { status: ticket.status, restoreCount: ticket.restoreCount, lastRestoredAt: ticket.lastRestoredAt },
    }).catch(() => null);
    throw err;
  }

  // Le ticket est rouvert : un rejeu interrompu ne doit pas l'annuler.
  await replayTranscript(ticketChannel, transcriptMessages, actor, locale)
    .catch((err: unknown) => logger.error('Ticket', `Rejeu de la transcription interrompu (${ticketId}) :`, err));

  const restoreEmbed = new EmbedBuilder()
    .setTitle(m.y5_ticketLifecycleService_restored_title({}, o))
    .setDescription(m.y5_ticketLifecycleService_restored_desc({ actor: actor.username, actorId: actor.id, origin: originLabel, reason: ticket.reason, description: ticket.description || m.y5_ticketLifecycleService_restored_no_description({}, o) }, o))
    .setColor(COLORS.primary as ColorResolvable)
    .setTimestamp()
    .setFooter({ text: m.y5_ticketLifecycleService_restored_footer({ id: ticket.id, count: restoreLabel(updated.restoreCount) }, o) });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`ticket:claim:${ticket.id}`).setLabel(m.y5_ticketLifecycleService_button_claim({}, o)).setStyle(ButtonStyle.Primary).setEmoji('🛠️'),
    new ButtonBuilder().setCustomId(`ticket:close:${ticket.id}`).setLabel(m.y5_ticketLifecycleService_button_close({}, o)).setStyle(ButtonStyle.Danger).setEmoji('🔒'),
  );
  await ticketChannel.send({ embeds: [restoreEmbed], components: [row], allowedMentions: { parse: [] } })
    .catch((err: unknown) => logger.error('Ticket', `Accueil du ticket restauré non envoyé (${ticketId}) :`, err));

  if (guildConfig.ticketLogChannelId) {
    const logCh = await client.channels.fetch(guildConfig.ticketLogChannelId).catch(() => null);
    if (logCh instanceof TextChannel) {
      const logEmbed = new EmbedBuilder()
        .setTitle(m.y5_ticketLifecycleService_restored_title({}, o))
        .setDescription(m.y5_ticketLifecycleService_log_desc({ user: ticket.username, origin: originLabel, actor: actor.username }, o))
        .setColor(COLORS.primary as ColorResolvable)
        .addFields([
          { name: m.y5_ticketLifecycleService_log_creator({}, o), value: `<@${ticket.userId}>`, inline: true },
          { name: m.y5_ticketLifecycleService_log_restored_by({}, o), value: `<@${actor.id}>`, inline: true },
          { name: m.y5_ticketLifecycleService_log_new_channel({}, o), value: `<#${ticketChannel.id}>`, inline: true },
        ])
        .setTimestamp()
        .setFooter({ text: m.y5_ticketLifecycleService_restored_footer({ id: ticket.id, count: restoreLabel(updated.restoreCount) }, o) });
      await logCh.send({ embeds: [logEmbed], allowedMentions: { parse: [] } }).catch(() => null);
    }
  }

  broadcastDashboardStateChange(updated.guildId, 'tickets_updated');
  return { channelId: ticketChannel.id, ticket: updated };
}

/**
 * Rejoue une transcription dans un salon via un webhook ephemere, chaque message
 * repris sous le nom et l'avatar de son auteur d'origine.
 */
async function replayTranscript(channel: TextChannel, parsedMessages: ParsedTranscriptMessage[], actor: TicketActor, locale: BotLocale): Promise<void> {
  if (parsedMessages.length === 0) return;
  const o = { locale };

  const headerEmbed = new EmbedBuilder()
    .setTitle(m.y5_ticketLifecycleService_history_title({}, o))
    .setDescription(m.y5_ticketLifecycleService_history_desc({ actor: actor.username, actorId: actor.id }, o))
    .setColor(COLORS.primary as ColorResolvable)
    .setTimestamp();
  await channel.send({ embeds: [headerEmbed], allowedMentions: { parse: [] } });

  const webhook = await channel.createWebhook({ name: 'Kotbo Restore' });
  try {
    for (const msg of parsedMessages) {
      if (!msg.content && !msg.username && msg.embeds.length === 0 && msg.imageUrls.length === 0) continue;

      // Discord refuse un nom de webhook vide, au-dela de 80 caracteres, ou
      // contenant « clyde ».
      let webhookName = msg.username.slice(0, 80) || m.y5_ticketLifecycleService_history_user({}, o);
      if (/clyde/i.test(webhookName)) webhookName = webhookName.replace(/clyde/gi, 'C|yde');

      const discordEmbeds: EmbedBuilder[] = [];
      for (const e of msg.embeds) {
        const eb = new EmbedBuilder();
        if (e.color) {
          try { eb.setColor(e.color as ColorResolvable); } catch { /* couleur illisible : on garde l'embed sans */ }
        }
        if (e.authorName) eb.setAuthor({ name: e.authorName, iconURL: e.authorIconUrl || undefined, url: e.authorUrl || undefined });
        if (e.title) eb.setTitle(e.title.slice(0, 256));
        if (e.url) eb.setURL(e.url);
        if (e.description) eb.setDescription(e.description.slice(0, 4096));
        if (e.fields.length > 0) {
          eb.addFields(e.fields.slice(0, 25).map((f) => ({
            name: f.name.slice(0, 256) || '​',
            value: f.value.slice(0, 1024) || '​',
            inline: f.inline,
          })));
        }
        if (e.thumbnailUrl) eb.setThumbnail(e.thumbnailUrl);
        if (e.imageUrl) eb.setImage(e.imageUrl);
        if (e.footerText) eb.setFooter({ text: e.footerText.slice(0, 2048), iconURL: e.footerIconUrl || undefined });
        discordEmbeds.push(eb);
      }

      for (const imgUrl of msg.imageUrls) {
        if (discordEmbeds.length >= 10) break;
        discordEmbeds.push(new EmbedBuilder().setImage(imgUrl));
      }

      try {
        await webhook.send({
          content: msg.content
            ? msg.content.slice(0, 2000)
            : (discordEmbeds.length === 0 ? m.y5_ticketLifecycleService_history_empty_message({}, o) : undefined),
          username: m.y5_ticketLifecycleService_history_username({ name: webhookName }, o),
          avatarURL: msg.avatarUrl || undefined,
          embeds: discordEmbeds.length > 0 ? discordEmbeds.slice(0, 10) : undefined,
          allowedMentions: { parse: [] },
        });
      } catch (sendErr) {
        logger.warn('Ticket', `Rejeu impossible pour un message de ${msg.username}: ${String(sendErr)}`);
      }
    }
  } finally {
    await webhook.delete(m.y5_ticketLifecycleService_audit_restore_done({}, o)).catch(() => null);
  }
}
