/**
 * Demande de fermeture, pause des automatisations et note interne d'un ticket.
 *
 * - `/ticket close-request` : le staff demande à l'auteur de confirmer que
 *   c'est réglé. Deux boutons, et une fermeture d'office optionnelle si
 *   l'auteur ne répond pas. Un message de l'auteur annule la demande
 *   (`recordTicketTurn`).
 * - `/ticket pause` : suspend relance d'inactivité, rappel au staff et
 *   fermeture d'office, pour un délai ou sans échéance.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type Client, MessageFlags, type ButtonInteraction } from 'discord.js';
import type { Ticket } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { ticketGuildChannelId } from './ticketGuildChannel.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import type { TicketPanelTypeConfig } from './ticketService.js';

async function guildLocale(client: Client, guildId: string) {
  return resolveGuildLocale(guildId, client.guilds.cache.get(guildId)?.preferredLocale ?? null);
}

export const CLOSE_REQUEST_MIN_HOURS = 1;
export const CLOSE_REQUEST_MAX_HOURS = 168;

/** `null` = sans échéance. */
export const PAUSE_DURATIONS: Record<string, number | null> = {
  '1h': 3_600_000,
  '6h': 6 * 3_600_000,
  '12h': 12 * 3_600_000,
  '1d': 24 * 3_600_000,
  '3d': 3 * 24 * 3_600_000,
  '1w': 7 * 24 * 3_600_000,
  '30d': 30 * 24 * 3_600_000,
  indefinite: null,
};

type PauseState = Pick<Ticket, 'paused' | 'pausedUntil'>;
type CloseRequestState = Pick<Ticket, 'status' | 'closeRequestedAt' | 'closeRequestAutoHours' | 'paused' | 'pausedUntil'>;

export function isTicketPaused(ticket: PauseState, now = new Date()): boolean {
  return ticket.paused && (!ticket.pausedUntil || ticket.pausedUntil > now);
}

/** Filtre Prisma : tickets dont les automatisations peuvent tourner (jamais en pause, ou pause échue). */
export function notPausedWhere(now = new Date()) {
  return { OR: [{ paused: false }, { pausedUntil: { lt: now } }] };
}

export function clampCloseRequestHours(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(CLOSE_REQUEST_MAX_HOURS, Math.max(CLOSE_REQUEST_MIN_HOURS, Math.floor(n)));
}

/** Vrai quand la demande a un délai, qu'il est écoulé et que le ticket n'est pas en pause. */
export function closeRequestIsDue(ticket: CloseRequestState, now = new Date()): boolean {
  if (!ticket.closeRequestedAt || !ticket.closeRequestAutoHours) return false;
  if (ticket.status !== 'OPEN' && ticket.status !== 'CLAIMED') return false;
  if (isTicketPaused(ticket, now)) return false;
  return now.getTime() >= ticket.closeRequestedAt.getTime() + ticket.closeRequestAutoHours * 3_600_000;
}

export async function requestTicketClose(
  client: Client,
  ticket: Ticket,
  actor: { id: string; username: string },
  options: { reason?: string | null; autoHours?: number | null },
): Promise<void> {
  if (ticket.status !== 'OPEN' && ticket.status !== 'CLAIMED') {
    throw new UserFacingError(m.tkr_err_not_open({}, { locale: await guildLocale(client, ticket.guildId) }));
  }
  const locale = await guildLocale(client, ticket.guildId);
  const channelId = ticketGuildChannelId(ticket);
  const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;
  if (!channel?.isSendable()) throw new UserFacingError(m.tkr_err_no_channel({}, { locale }));

  const autoHours = clampCloseRequestHours(options.autoHours);
  const reason = options.reason?.trim().slice(0, 400) || null;
  const lines = [
    m.tkr_prompt({ opener: `<@${ticket.userId}>`, actor: `<@${actor.id}>` }, { locale }),
    ...(reason ? [`> ${reason}`] : []),
    ...(autoHours ? [m.tkr_prompt_auto({ hours: autoHours }, { locale })] : []),
  ];
  const message = await channel.send({
    content: lines.join('\n'),
    allowedMentions: { users: [ticket.userId] },
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`ticket:closereq_accept:${ticket.id}`).setLabel(m.tkr_accept_label({}, { locale })).setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`ticket:closereq_keep:${ticket.id}`).setLabel(m.tkr_keep_label({}, { locale })).setStyle(ButtonStyle.Secondary),
      ),
    ],
  });

  await prisma.ticket.update({
    where: { id: ticket.id },
    data: {
      closeRequestedAt: new Date(),
      closeRequestedById: actor.id,
      closeRequestReason: reason,
      closeRequestAutoHours: autoHours,
      closeRequestMessageId: message.id,
    },
  });
}

const CLEAR_CLOSE_REQUEST = {
  closeRequestedAt: null,
  closeRequestedById: null,
  closeRequestReason: null,
  closeRequestAutoHours: null,
  closeRequestMessageId: null,
} as const;

/**
 * À la fermeture et au retour d'un ticket : sans cela, une relance, une demande
 * de fermeture ou une pause d'avant le refermerait ou le figerait à la réouverture.
 */
export const RESET_AUTOMATIONS = {
  ...CLEAR_CLOSE_REQUEST,
  inactivityAlertSent: false,
  inactivityAlertAt: null,
  paused: false,
  pausedUntil: null,
  pausedById: null,
} as const;

/** Boutons « Accepter et fermer » / « Garder ouvert » : seul l'auteur ou le staff peut répondre. */
export async function handleCloseRequestButton(
  client: Client,
  interaction: ButtonInteraction,
  action: 'closereq_accept' | 'closereq_keep',
  ticket: Ticket,
  isStaff: boolean,
): Promise<void> {
  const locale = await guildLocale(client, ticket.guildId);
  if (ticket.userId !== interaction.user.id && !isStaff) {
    await interaction.reply({ content: m.tkr_err_not_opener({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }
  if (!ticket.closeRequestedAt) {
    await interaction.reply({ content: m.tkr_err_stale({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  await prisma.ticket.update({ where: { id: ticket.id }, data: CLEAR_CLOSE_REQUEST });
  if (action === 'closereq_keep') {
    await interaction.update({ content: m.tkr_kept({ user: `<@${interaction.user.id}>` }, { locale }), components: [], allowedMentions: { parse: [] } });
    return;
  }
  await interaction.update({ content: m.tkr_accepted({ user: `<@${interaction.user.id}>` }, { locale }), components: [], allowedMentions: { parse: [] } });
  const { closeTicket } = await import('./ticketService.js');
  await closeTicket(client, ticket.id, interaction.user.id, interaction.user.username);
}

/** Ferme les tickets dont la demande de fermeture est arrivée à échéance sans réponse. */
export async function processCloseRequests(client: Client): Promise<void> {
  const candidates = await prisma.ticket.findMany({
    where: {
      closeRequestedAt: { not: null },
      closeRequestAutoHours: { not: null },
      status: { in: ['OPEN', 'CLAIMED'] },
    },
  });
  const now = new Date();
  for (const ticket of candidates) {
    if (!closeRequestIsDue(ticket, now)) continue;
    if (!(await isModuleEnabled(ticket.guildId, 'tickets'))) continue;
    try {
      await prisma.ticket.update({ where: { id: ticket.id }, data: CLEAR_CLOSE_REQUEST });
      const { closeTicket } = await import('./ticketService.js');
      await closeTicket(client, ticket.id, client.user?.id ?? 'system', m.tkr_autoclose_name({}, { locale: await guildLocale(client, ticket.guildId) }));
    } catch (err) {
      logger.error('Ticket', `Fermeture sur demande impossible (${ticket.id})`, err);
    }
  }
}

type InactivityCloseState = Pick<Ticket, 'status' | 'inactivityAlertSent' | 'inactivityAlertAt' | 'lastMemberMessageAt' | 'paused' | 'pausedUntil'>;

/** Relancé, resté sans un mot de l'auteur depuis, hors pause, et le délai de grâce est écoulé. */
export function inactivityCloseIsDue(ticket: InactivityCloseState, graceHours: number, now = new Date()): boolean {
  if (!ticket.inactivityAlertSent || !ticket.inactivityAlertAt) return false;
  if (ticket.status !== 'OPEN' && ticket.status !== 'CLAIMED') return false;
  if (isTicketPaused(ticket, now)) return false;
  if (ticket.lastMemberMessageAt && ticket.lastMemberMessageAt > ticket.inactivityAlertAt) return false;
  return now.getTime() >= ticket.inactivityAlertAt.getTime() + graceHours * 3_600_000;
}

/** Ferme les tickets relancés pour inactivité qui n'ont reçu aucune réponse dans le délai de grâce du serveur. */
export async function processInactivityClosures(client: Client): Promise<void> {
  const guilds = await prisma.guild.findMany({
    where: { ticketInactivityEnabled: true, ticketInactivityCloseEnabled: true, id: { in: [...client.guilds.cache.keys()] } },
    select: { id: true, ticketInactivityCloseHours: true },
  });
  const now = new Date();
  for (const guild of guilds) {
    if (!(await isModuleEnabled(guild.id, 'tickets'))) continue;
    const tickets = await prisma.ticket.findMany({
      where: { guildId: guild.id, status: { in: ['OPEN', 'CLAIMED'] }, inactivityAlertSent: true, inactivityAlertAt: { not: null } },
    });
    const due = tickets.filter((ticket) => inactivityCloseIsDue(ticket, guild.ticketInactivityCloseHours, now));
    if (due.length === 0) continue;
    const closer = m.tkr_autoclose_name({}, { locale: await guildLocale(client, guild.id) });
    const { closeTicket } = await import('./ticketService.js');
    for (const ticket of due) {
      try {
        await closeTicket(client, ticket.id, client.user?.id ?? 'system', closer);
      } catch (err) {
        logger.error('Ticket', `Fermeture sur inactivité impossible (${ticket.id})`, err);
      }
    }
  }
}

export async function pauseTicket(ticketId: string, durationKey: string, actorId: string): Promise<Date | null> {
  if (!(durationKey in PAUSE_DURATIONS)) throw new UserFacingError(m.tkr_err_unknown_duration({}));
  const ms = PAUSE_DURATIONS[durationKey];
  const until = ms === null ? null : new Date(Date.now() + ms);
  await prisma.ticket.update({ where: { id: ticketId }, data: { paused: true, pausedUntil: until, pausedById: actorId } });
  return until;
}

/** La relance d'inactivité repart de zéro : sans cela, un ticket resté en pause serait relancé aussitôt. */
export async function resumeTicket(ticketId: string): Promise<void> {
  await prisma.ticket.update({
    where: { id: ticketId },
    data: { paused: false, pausedUntil: null, pausedById: null, inactivityAlertSent: false },
  });
}

export const STAFF_NOTE_MAX_LENGTH = 1000;

export async function setStaffNote(ticketId: string, note: string, actorId: string): Promise<string | null> {
  const text = note.trim().slice(0, STAFF_NOTE_MAX_LENGTH);
  await prisma.ticket.update({
    where: { id: ticketId },
    data: text
      ? { staffNote: text, staffNoteById: actorId, staffNoteAt: new Date() }
      : { staffNote: null, staffNoteById: null, staffNoteAt: null },
  });
  return text || null;
}

/**
 * Change le type d'un ticket et, en mode salon, le range dans la catégorie du
 * nouveau type. shortcut: les permissions du salon ne sont pas réécrites, le staff
 * du nouveau type n'y accède que si sa catégorie le lui ouvre ; à reprendre si besoin.
 */
export async function moveTicketToType(client: Client, ticket: Ticket, type: TicketPanelTypeConfig, actorId: string): Promise<void> {
  await prisma.ticket.update({
    where: { id: ticket.id },
    data: {
      ticketTypeId: type.id,
      ticketTypeLabel: type.label,
      categoryId: type.categoryId ?? ticket.categoryId,
      staffRoleId: type.staffRoleId ?? ticket.staffRoleId,
    },
  });
  const { publishTicketUpdated } = await import('./ticketService.js');
  await publishTicketUpdated(ticket.id, actorId);
  const channelId = ticketGuildChannelId(ticket);
  if (ticket.mode !== 'CHANNEL' || !type.categoryId || !channelId) return;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (channel && 'setParent' in channel && typeof channel.setParent === 'function') {
    await channel.setParent(type.categoryId, { lockPermissions: false }).catch((err: unknown) => {
      logger.warn('Ticket', `Déplacement du salon impossible (${ticket.id})`, err);
    });
  }
}
