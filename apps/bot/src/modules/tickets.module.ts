/**
 * Tickets Module - Bus-based subscriber
 *
 * Groups ticket-related event handling:
 * - Ticket inactivity reset (message:new in ticket channel)
 * - Ticket leave follow-up (member:leave with open tickets)
 * - DM relay (stays on client.on for DM detection)
 */

import { autoReplyToTicket } from '../services/features/ticketAutoReplyService.js';
import { resolveTicketRoles, roleMentions } from '../services/features/ticketRoles.js';
import type { Client, TextChannel } from 'discord.js';
import { AuditLogEvent, Events, type Message, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { subscribeForModule } from '../services/core/moduleScope.js';
import prisma from '../utils/db.js';
import { COLORS } from '../utils/embeds.js';
import { markTicketOrphaned, relayDmToThread, relayThreadToDm, trackTicketMessage } from '../services/features/ticketService.js';
import { ofTicketServer } from '../services/features/ticketGuildChannel.js';
import { logger } from '../utils/logger.js';
import { drainAllTicketQueues, onTicketCapacityFreed } from '../services/features/ticketQueueService.js';
import { resolveGuildLocale } from '../utils/i18n.js';
import * as m from '../lib/paraglide/messages.js';
import { isInstanceBlocked } from '../services/system/instanceBlock.js';

const MODULE_NAME = 'tickets';

/**
 * Balayage de la file d'attente des tickets. Local a chaque shard, et non
 * confie a la file Redis : un job de file ne tourne que sur un shard, qui ne
 * voit pas les serveurs des autres.
 */
const TICKET_QUEUE_SWEEP_MS = 2 * 60_000;

export function registerTicketsBusSubscribers(client: Client): void {
  // ── Inactivity reset: creator speaks in ticket → reset flag ───
  // Réponse automatique depuis la base de connaissances : réglage éteint par défaut, voir ticketAutoReplyService.
  subscribeForModule('tickets', 'ticket:created', async (payload) => {
    await autoReplyToTicket(client, payload.ticketId);
  }, 'tickets');

  subscribeForModule('tickets', 'message:new', async (payload) => {
    if (payload.isBot || !payload.guildId) return;

    const ticket = await prisma.ticket.findFirst({
      where: {
        OR: [{ channelId: payload.channelId }, { threadId: payload.channelId }],
        status: { in: ['OPEN', 'CLAIMED'] },
        userId: payload.authorId,
      },
    });

    if (!ticket?.inactivityAlertSent) return;

    await prisma.ticket.update({
      where: { id: ticket.id },
      data: { inactivityAlertSent: false },
    });
  }, MODULE_NAME);

  // ── Salon supprime : detecter un ticket devenu orphelin ───────
  // Abonnement ici, dans le module `tickets`, et pas dans `advancedLogs.ts` :
  // couper le module « logs » ne doit pas couper une protection fonctionnelle.
  subscribeForModule('tickets', 'channel:delete', async (payload) => {
    const ticket = await prisma.ticket.findFirst({
      where: { channelId: payload.channelId, status: { in: ['OPEN', 'CLAIMED'] } },
    });
    if (!ticket) return;

    const guild = client.guilds.cache.get(payload.guildId) ?? null;
    await markTicketOrphaned(client, guild, ticket, payload.channelId);
  }, MODULE_NAME);

  // ── File d'attente : une place a pu se liberer ────────────────
  // Un salon supprime libere une place dans le serveur et dans sa categorie ;
  // un fil archive ou supprime libere une place parmi les fils actifs.
  subscribeForModule('tickets', 'channel:delete', async (payload) => {
    await onTicketCapacityFreed(client, payload.guildId);
  }, MODULE_NAME);

  client.on(Events.ThreadDelete, (thread) => {
    prisma.ticket.findFirst({ where: { threadId: thread.id, status: { in: ['OPEN', 'CLAIMED'] } } })
      .then((ticket) => ticket && markTicketOrphaned(client, thread.guild, ticket, thread.id, AuditLogEvent.ThreadDelete))
      .catch((err) => logger.error('Ticket', `Fil supprimé ${thread.id} non traité :`, err));
    onTicketCapacityFreed(client, thread.guildId).catch((err) => logger.error('TicketQueue', 'Erreur reprise de file :', err));
  });

  client.on(Events.ThreadUpdate, (oldThread, newThread) => {
    if (oldThread.archived || !newThread.archived) return;
    onTicketCapacityFreed(client, newThread.guildId).catch((err) => logger.error('TicketQueue', 'Erreur reprise de file :', err));
  });

  setInterval(() => {
    if (isInstanceBlocked()) return;
    drainAllTicketQueues(client).catch((err) => logger.error('TicketQueue', 'Erreur balayage de la file :', err));
  }, TICKET_QUEUE_SWEEP_MS).unref?.();

  // ── Leave follow-up: member leaves with open tickets ──────────
  subscribeForModule('tickets', 'member:leave', async (payload) => {
    const tickets = await prisma.ticket.findMany({
      where: {
        ...ofTicketServer(payload.guildId),
        userId: payload.userId,
        status: { in: ['OPEN', 'CLAIMED'] },
        OR: [{ channelId: { not: null } }, { threadId: { not: null } }],
      },
    });

    if (tickets.length === 0) return;

    const guildConfig = await prisma.guild.findUnique({
      where: { id: payload.guildId },
      select: { ticketStaffRoleId: true, ticketStaffRoleIds: true, ticketPingRoleIds: true, ticketTypes: true, moderatorRoleId: true },
    });

    // Batch-resolve all ticket channels from cache first
    const channelFetches = tickets.map(async (ticket) => {
      const channelId = (ticket.channelId ?? ticket.threadId)!;
      const channel = client.channels.cache.get(channelId) as TextChannel | undefined
        ?? await client.channels.fetch(channelId).catch(() => null) as TextChannel | null;
      return { ticket, channel };
    });

    const resolved = await Promise.all(channelFetches);
    const locale = await resolveGuildLocale(payload.guildId, client.guilds.cache.get(payload.guildId)?.preferredLocale);

    const sends = resolved
      .filter((r): r is { ticket: typeof r.ticket; channel: TextChannel } =>
        r.channel !== null && 'send' in r.channel)
      .map(({ ticket, channel }) => {
        const staffPing = roleMentions(resolveTicketRoles(guildConfig, ticket).ping)
          ?? (guildConfig?.moderatorRoleId ? `<@&${guildConfig.moderatorRoleId}>` : '');

        const embed = new EmbedBuilder()
          .setTitle(m.x2_tickets_module_leave_title({}, { locale }))
          .setDescription(m.x2_tickets_module_leave_description({ userId: payload.userId }, { locale }))
          .setColor(COLORS.warning)
          .setTimestamp();

        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId(`ticket:close:${ticket.id}`).setLabel(m.x2_tickets_module_close({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔒'),
          new ButtonBuilder().setCustomId(`ticket:delete:${ticket.id}`).setLabel(m.x2_tickets_module_delete({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🗑️'),
        );

        return channel.send({
          content: staffPing || undefined,
          embeds: [embed],
          components: [row],
        }).catch((error) => {
          logger.warn('Ticket', `Impossible d'envoyer le follow-up de départ pour ${ticket.id}: ${String(error)}`);
        });
      });

    await Promise.all(sends);
  }, MODULE_NAME);

  // ── DM Relay - stays on client.on (DMs are not guild events) ──
  // Le client reçu est la vue filtrée par module : un message de serveur ne
  // passe que si les tickets y tournent, un MP passe toujours et
  // `relayDmToThread` vérifie le serveur du ticket visé.
  client.on(Events.MessageCreate, async (message: Message) => {
    if (message.author.bot) return;

    try {
      if (!message.guild && message.channel.isDMBased()) {
        await relayDmToThread(client, message);
        return;
      }

      if (message.guild) {
        await trackTicketMessage(client, message);
      }

      if (message.channel.isThread()) {
        await relayThreadToDm(client, message);
      }
    } catch (err) {
      logger.error(`[EventBus:${MODULE_NAME}]`, 'Erreur DM relay:', err);
    }
  });

  logger.info('Modules', `Module "${MODULE_NAME}" enregistre sur le bus d'events.`);
}
