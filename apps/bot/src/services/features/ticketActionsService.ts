/**
 * Actions de ticket partagées par Discord (boutons, `/ticket`), le dashboard, l'API REST et le site : ouvrir,
 * prendre en charge, rouvrir, supprimer. Chacune passe par `logTicketEvent`, d'où partent
 * le salon de logs et les webhooks sortants.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, TextChannel, type Client, type Guild, type ThreadChannel } from 'discord.js';
import type { Ticket } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { COLORS_RAW, successEmbed } from '../../utils/embeds.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { broadcastDashboardStateChange } from '../../api/shared/sharding.js';
import { staffOnly } from '../staff/staffScope.js';
import {
  announceTicketClaim,
  applyTicketLockState,
  buildTicketStatusContainer,
  closeTicket,
  createPendingTicketRequest,
  createTicketWorkspace,
  findActiveTicketBlacklist,
  findTicketWelcomeMessage,
  mistakeButton,
  logTicketEvent,
  renameChannelToOpen,
  resolveRequireApproval,
  resolveTicketPanelType,
} from './ticketService.js';
import { canOpenTicketType } from './ticketRoles.js';
import { deletionLockMessage, resolveDeletionLock } from './ticketLifecycleService.js';
import { ticketServerId } from './ticketGuildChannel.js';
import { ticketTranscriptFilter, transcriptDmRecipients, withClosedSpan } from './ticketTranscriptOptions.js';
import { beginTicketOpening, endTicketOpening } from './ticketRecordingNotice.js';
import { generateTranscript } from './transcriptService.js';
import { notifyMany } from '../notifications/notifyService.js';
import { checkMemberTicketQuota, resolveTicketQuotas } from './ticketQuotaService.js';

export type TicketActor = { id: string; username: string };

export type OpenTicketError = 'blacklisted' | 'quota' | 'pending' | 'busy' | 'failed';

/** Ouvre un ticket pour un membre sans interaction Discord : blacklist, rôles, quotas et validation préalable comme au bouton. */
export async function openTicketForUser(
  client: Client,
  guild: Guild,
  user: TicketActor,
  input: { typeId: string | null; subject: string; description: string },
): Promise<{ ok: true; ticketId: string } | { ok: false; error: OpenTicketError; detail?: string }> {
  const guildConfig = await prisma.guild.findUnique({ where: { id: guild.id } });
  if (!guildConfig) return { ok: false, error: 'failed' };
  const configRecord = guildConfig as unknown as Record<string, unknown>;

  const blacklisted = await findActiveTicketBlacklist(guild.id, user.id);
  if (blacklisted) return { ok: false, error: 'blacklisted', detail: blacklisted.reason ?? undefined };

  const locale = await localeOf(client, guild.id);
  const ticketType = resolveTicketPanelType(configRecord, input.typeId, locale);
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!canOpenTicketType(configRecord, ticketType.id, [...(member?.roles.cache.keys() ?? [])])) {
    return { ok: false, error: 'failed', detail: m.y3_ticket_opener_refusal({}, { locale }) };
  }

  // Place prise avant le comptage : deux ouvertures simultanées passeraient toutes deux sous la limite.
  if (!beginTicketOpening(guild.id, user.id)) return { ok: false, error: 'busy' };
  try {
    const verdict = await checkMemberTicketQuota({ guildId: guild.id, userId: user.id, quotas: resolveTicketQuotas(configRecord, ticketType) });
    if (!verdict.ok) return { ok: false, error: verdict.kind !== 'COOLDOWN' && verdict.kind !== 'PERIOD' && verdict.blocking?.status === 'PENDING' ? 'pending' : 'quota' };

    const params = { guild, user, ticketType, guildConfig, reason: input.subject, description: input.description, locale };
    const result = resolveRequireApproval(ticketType, configRecord)
      ? await createPendingTicketRequest(client, params)
      : await createTicketWorkspace(client, { ...params, byMember: true });
    return { ok: true, ticketId: result.ticketId };
  } catch (err) {
    logger.error('Ticket', `Ouverture de ticket impossible sur ${guild.id} :`, err);
    return { ok: false, error: 'failed', detail: err instanceof Error && err.message.startsWith('❌') ? err.message : undefined };
  } finally {
    endTicketOpening(guild.id, user.id);
  }
}

/** Salon ou fil où vit le ticket ; null s'il n'en a pas ou plus. */
async function ticketSpace(client: Client, ticket: Ticket): Promise<TextChannel | ThreadChannel | null> {
  const id = ticket.channelId ?? ticket.threadId;
  const channel = id ? client.channels.cache.get(id) ?? await client.channels.fetch(id).catch(() => null) : null;
  return channel instanceof TextChannel || channel?.isThread() ? channel : null;
}

/** Remet le message d'accueil à jour : texte d'état et boutons utilisables. */
async function refreshWelcome(
  channel: TextChannel | ThreadChannel,
  ticket: Ticket,
  view: { body: string; color: number; claimLabel: string | null; mentionIds: string[]; mistake?: boolean },
  locale: BotLocale,
): Promise<void> {
  const welcome = await findTicketWelcomeMessage(channel, ticket.id);
  if (!welcome) return;
  const buttons: ButtonBuilder[] = [];
  if (view.claimLabel) buttons.push(new ButtonBuilder().setCustomId(`ticket:claim:${ticket.id}`).setLabel(view.claimLabel).setStyle(ButtonStyle.Primary).setEmoji('🛠️'));
  buttons.push(
    new ButtonBuilder().setCustomId(`ticket:info:${ticket.id}`).setLabel(m.y3_ticket_btn_member_info({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔍'),
    new ButtonBuilder().setCustomId(`ticket:macros:${ticket.id}`).setLabel(m.y3_ticket_btn_macros({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('⚡'),
    new ButtonBuilder().setCustomId(`ticket:close:${ticket.id}`).setLabel(m.y3_ticket_btn_close({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🔒'),
  );
  // Seulement si l’accueil le proposait déjà : un ticket ouvert pour quelqu’un ne le gagne pas ici.
  if (view.mistake && JSON.stringify(welcome.components).includes(`ticket:mistake:${ticket.id}`)) buttons.push(mistakeButton(ticket.id, locale));
  await welcome.edit({
    components: [buildTicketStatusContainer(ticket, view.body, view.color, locale), new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { users: [...new Set(view.mentionIds)] },
  }).catch((err: unknown) => logger.warn('Ticket', `Encart d'accueil non mis à jour (${ticket.id}) : ${String(err)}`));
}

async function localeOf(client: Client, guildId: string) {
  return resolveGuildLocale(guildId, client.guilds?.cache.get(guildId)?.preferredLocale ?? null);
}

async function staffLevel(guildId: string, userId: string): Promise<number> {
  const staff = await prisma.staffMember.findUnique({
    where: { guildId_userId: { guildId, userId }, ...(await staffOnly(guildId)) },
  });
  if (!staff) return 0;
  const role = await prisma.staffRole.findFirst({ where: { guildId, name: staff.grade, enabled: true } });
  return role ? role.level : 0;
}

/**
 * Prend un ticket en charge, avec les règles de sur-revendication du serveur.
 * `isAdmin` passe outre la comparaison de grades.
 */
export async function claimTicket(client: Client, ticket: Ticket, actor: TicketActor, isAdmin: boolean, options: { automatic?: boolean } = {}): Promise<Ticket> {
  const serverId = ticketServerId(ticket);
  const locale = await localeOf(client, serverId);
  if (ticket.status !== 'OPEN' && ticket.status !== 'CLAIMED') {
    throw new UserFacingError(m.tkr_err_not_open({}, { locale }));
  }
  const guildConfig = await prisma.guild.findUnique({ where: { id: serverId } });
  if (!guildConfig) throw new UserFacingError(m.tkr_err_not_open({}, { locale }));

  const allowOverclaim = guildConfig.ticketAllowOverclaim ?? true;
  const overclaimPermission = guildConfig.ticketOverclaimPermission || 'ANY';

  if (ticket.status === 'CLAIMED') {
    if (!allowOverclaim || overclaimPermission === 'NONE') {
      throw new UserFacingError(m.tka_err_claimed({ name: ticket.claimedByName || ticket.claimedById || '?' }, { locale }));
    }
    if (ticket.claimedById === actor.id) throw new UserFacingError(m.tka_err_already_mine({}, { locale }));
    if (overclaimPermission === 'SUPERIOR_OR_EQUAL' && !isAdmin) {
      const current = ticket.claimedById ? await staffLevel(serverId, ticket.claimedById) : 0;
      if (await staffLevel(serverId, actor.id) < current) throw new UserFacingError(m.tka_err_grade({}, { locale }));
    }
  }

  // Conditionnelle : de deux clics simultanés, un seul obtient le ticket.
  const { count } = await prisma.ticket.updateMany({
    where: { id: ticket.id, status: ticket.status, claimedById: ticket.claimedById },
    data: { status: 'CLAIMED', claimedById: actor.id, claimedByName: actor.username, lockUntilClaim: false },
  });
  const updated = await prisma.ticket.findUnique({ where: { id: ticket.id } });
  if (count === 0 || !updated) {
    throw new UserFacingError(updated?.status === 'CLAIMED'
      ? m.tka_err_claimed({ name: updated.claimedByName || '?' }, { locale })
      : m.tkr_err_not_open({}, { locale }));
  }
  // Le verrou d'attente tombe à la prise en charge : c'est tout son objet.
  if (ticket.lockUntilClaim) await applyTicketLockState(client, ticket, guildConfig, false);

  const channel = await ticketSpace(client, ticket);
  if (channel) {
    await refreshWelcome(channel, ticket, {
      body: m.y3_ticket_body_claimed({ id: actor.id, author: ticket.userId, reason: ticket.reason, description: ticket.description }, { locale }),
      color: COLORS_RAW.warning,
      claimLabel: allowOverclaim && overclaimPermission !== 'NONE' ? m.y3_ticket_btn_overclaim({}, { locale }) : null,
      mentionIds: [actor.id, ticket.userId],
      mistake: !updated.firstResponseAt,
    }, locale);
    await announceTicketClaim(
      channel,
      options.automatic
        ? successEmbed(m.y3_ticket_auto_claimed_title({}, { locale }), m.y3_ticket_auto_claimed_desc({ id: actor.id }, { locale }))
        : successEmbed(m.y3_ticket_claimed_title({}, { locale }), m.y3_ticket_claimed_desc({ id: actor.id }, { locale })),
      { mentionUserIds: [actor.id] },
    );
  }

  await logTicketEvent(client, guildConfig, 'CLAIMED', updated, actor);
  broadcastDashboardStateChange(ticket.guildId, 'tickets_updated');
  return updated;
}

export async function reopenTicket(client: Client, ticket: Ticket, actor: TicketActor): Promise<Ticket> {
  const serverId = ticketServerId(ticket);
  const locale = await localeOf(client, serverId);
  if (ticket.status !== 'CLOSED' && ticket.status !== 'ARCHIVED') {
    throw new UserFacingError(m.tka_err_not_closed({}, { locale }));
  }
  // Sans salon ni fil, un ticket Discord a été supprimé : il se restaure, il ne se rouvre pas.
  if (ticket.source === 'DISCORD' && !ticket.channelId && !ticket.threadId) {
    throw new UserFacingError(m.tka_err_deleted({}, { locale }));
  }

  // Un ticket archivé sort d'abord des archives, sinon son salon reste rangé et muet.
  if (ticket.status === 'ARCHIVED') {
    const { unarchiveTicket } = await import('./ticketLifecycleService.js');
    await unarchiveTicket(client, ticket.id, actor)
      .catch((err: unknown) => logger.error('Ticket', `Désarchivage avant réouverture impossible (${ticket.id})`, err));
  }

  const { count } = await prisma.ticket.updateMany({
    where: { id: ticket.id, status: { in: ['CLOSED', 'ARCHIVED'] } },
    data: {
      status: 'OPEN',
      closedById: null,
      closedByName: null,
      closedAt: null,
      closedSpans: withClosedSpan(ticket),
      archivedById: null,
      archivedByName: null,
      archivedAt: null,
      archivedFromCategoryId: null,
    },
  });

  const updated = await prisma.ticket.findUnique({ where: { id: ticket.id } });
  if (count === 0 || !updated) throw new UserFacingError(m.tka_err_not_closed({}, { locale }));

  const guildConfig = await prisma.guild.findUnique({ where: { id: serverId } });
  const channel = await ticketSpace(client, ticket);
  if (channel) {
    // En arrière-plan : le renommage, plafonné par Discord (2 / 10 min), peut attendre des minutes.
    void renameChannelToOpen(client, channel.id).catch(() => null);
    // Un ticket clos sans avoir jamais été pris en charge repart verrouillé :
    // la réouverture ne doit pas contourner l'attente.
    if (channel instanceof TextChannel) {
      await channel.permissionOverwrites
        .edit(ticket.userId, { ViewChannel: true, SendMessages: !ticket.lockUntilClaim, ReadMessageHistory: true })
        .catch(() => null);
    }
    if (guildConfig && (ticket.lockUntilClaim || channel.isThread())) {
      await applyTicketLockState(client, ticket, guildConfig, ticket.lockUntilClaim, m.y3_ticket_reopened_title({}, { locale }));
    }
    await refreshWelcome(channel, ticket, {
      body: m.y3_ticket_body_reopened({ id: actor.id, author: ticket.userId, reason: ticket.reason, description: ticket.description }, { locale }),
      color: COLORS_RAW.primary,
      claimLabel: m.y3_ticket_btn_claim({}, { locale }),
      mentionIds: [actor.id, ticket.userId],
    }, locale);
    await channel.send({
      embeds: [successEmbed(m.y3_ticket_reopened_title({}, { locale }), m.y3_ticket_staff_reopened_desc({ id: actor.id }, { locale }))],
      allowedMentions: { users: [...new Set([actor.id, ticket.userId])] },
    }).catch(() => null);
  }

  if (guildConfig) await logTicketEvent(client, guildConfig, 'REOPENED', updated, actor);
  broadcastDashboardStateChange(ticket.guildId, 'tickets_updated');
  return updated;
}

/**
 * Supprime l'espace Discord d'un ticket après l'avoir transcrit. Le ticket
 * reste en base, clos, avec sa transcription : il peut être restauré.
 */
export async function deleteTicket(client: Client, ticket: Ticket, actor: TicketActor, options: { silent?: boolean } = {}): Promise<{ transcriptId: string | null; url: string | null }> {
  const serverId = ticketServerId(ticket);
  const locale = await localeOf(client, serverId);
  const lock = resolveDeletionLock(ticket);
  if (lock.locked) throw new UserFacingError(deletionLockMessage(lock, locale));

  // Encore ouvert, il est d'abord fermé : date, auteur, événement et enquête de satisfaction.
  const current = ticket.status === 'OPEN' || ticket.status === 'CLAIMED'
    ? await closeTicket(client, ticket.id, actor.id, actor.username, { survey: !options.silent }) ?? ticket
    : ticket;

  const guildConfig = await prisma.guild.findUnique({ where: { id: serverId } });
  const channel = await ticketSpace(client, ticket);
  const transcript = channel
    ? await generateTranscript(channel as TextChannel, guildConfig ? ticketTranscriptFilter(current, guildConfig) : undefined, 'ticket')
    : null;

  // Conditionnelle : une seconde suppression, ou une réouverture pendant la transcription, ne passe pas.
  const { count } = await prisma.ticket.updateMany({
    where: { id: ticket.id, status: { in: ['CLOSED', 'ARCHIVED'] }, channelId: ticket.channelId, threadId: ticket.threadId },
    data: { channelId: null, threadId: null, status: 'CLOSED', ...(transcript ? { transcriptId: transcript.id } : {}) },
  });
  if (count === 0) {
    if (transcript) await prisma.transcript.delete({ where: { id: transcript.id } }).catch(() => null);
    throw new UserFacingError(m.tkl_err_changed({}, { locale }));
  }

  const url = transcript ? `${(process.env.DASHBOARD_URL || 'http://localhost:5173').replace(/\/$/, '')}/transcripts/${transcript.id}` : null;
  if (guildConfig) {
    await logTicketEvent(client, guildConfig, 'DELETED', current, actor, url ?? undefined);
    const recipients = url ? transcriptDmRecipients(current, guildConfig, actor.id) : new Set<string>();
    if (url && recipients.size > 0 && !options.silent) {
      await notifyMany(recipients, {
        guildId: serverId,
        kind: 'tickets.update',
        title: m.y3_ticket_transcript_dm_title({}, { locale }),
        message: m.y3_ticket_transcript_dm_body({ reason: ticket.reason, guild: client.guilds.cache.get(serverId)?.name ?? serverId, url }, { locale }),
        link: url,
      });
    }
  }
  broadcastDashboardStateChange(ticket.guildId, 'tickets_updated');

  if (channel) {
    // Laisse le temps de lire la confirmation postée dans le salon.
    setTimeout(() => {
      channel.delete(m.y3_ticket_delete_reason({ user: actor.username, id: transcript?.id ?? '-' }, { locale }))
        .catch((err: unknown) => logger.error('Ticket', `Salon du ticket ${ticket.id} non supprimé`, err));
    }, 3000);
  }
  return { transcriptId: transcript?.id ?? null, url };
}
