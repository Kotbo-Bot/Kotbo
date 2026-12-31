/**
 * Alertes SLA : quand l'objectif de première réponse ou de résolution d'un
 * ticket approche (« à risque »), puis quand il est franchi, le bot prévient
 * dans le ticket ceux qui doivent agir. Au dépassement, la priorité monte d'un
 * cran si le serveur l'a choisi. Un palier ne part qu'une fois par ticket.
 */
import type { Client } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { broadcastDashboardStateChange } from '../../api/shared/sharding.js';
import { absentUserIds } from '../staff/absenceStatus.js';
import { notPausedWhere } from './ticketCloseRequestService.js';
import { ofTicketServer } from './ticketGuildChannel.js';
import { computeSla, raisePriority, slaAlertDue, type SlaAlert } from './ticketHelpdesk.js';
import { resolveTicketRoles } from './ticketRoles.js';

export async function checkTicketSla(client: Client): Promise<void> {
  const guilds = await prisma.guild.findMany({
    where: { ticketSlaAlertsEnabled: true, id: { in: [...client.guilds.cache.keys()] } },
    select: {
      id: true, ticketSlaFirstResponseMinutes: true, ticketSlaResolutionHours: true, ticketSlaEscalatePriority: true,
      ticketStaffRoleId: true, ticketStaffRoleIds: true, ticketPingRoleIds: true, ticketSupervisorRoleIds: true, ticketTypes: true,
    },
  });

  const now = new Date();
  for (const config of guilds) {
    if (!config.ticketSlaFirstResponseMinutes && !config.ticketSlaResolutionHours) continue;
    if (!(await isModuleEnabled(config.id, 'tickets'))) continue;

    const tickets = await prisma.ticket.findMany({
      where: { ...ofTicketServer(config.id), status: { in: ['OPEN', 'CLAIMED'] }, ...notPausedWhere(now) },
      select: {
        id: true, status: true, userId: true, channelId: true, threadId: true, staffRoleId: true, ticketTypeId: true, claimedById: true,
        priority: true, createdAt: true, firstResponseAt: true, closedAt: true, lastMemberMessageAt: true, lastStaffMessageAt: true,
        slaWarnedAt: true, slaBreachedAt: true,
      },
    });
    const sla = { firstResponseMinutes: config.ticketSlaFirstResponseMinutes, resolutionHours: config.ticketSlaResolutionHours };
    const due = tickets.flatMap((ticket) => {
      const alert = slaAlertDue(computeSla(ticket, sla, now), ticket, now);
      return alert ? [{ ticket, alert }] : [];
    });
    if (due.length === 0) continue;

    const absent = await absentUserIds(config.id, due.flatMap(({ ticket }) => (ticket.claimedById ? [ticket.claimedById] : [])));
    const locale = await resolveGuildLocale(config.id, client.guilds.cache.get(config.id)?.preferredLocale ?? null);
    for (const { ticket, alert } of due) {
      const channelId = ticket.channelId ?? ticket.threadId;
      if (!channelId) continue;
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel?.isSendable()) continue;

      const roles = resolveTicketRoles(config, ticket);
      // Le dépassement remonte aux superviseurs, sinon aux rôles prévenus à l'ouverture ; l'avertissement reste au responsable du ticket.
      const roleIds = alert.stage === 'breach' && roles.supervisors.length > 0 ? [...roles.supervisors, ...roles.ping] : roles.ping;
      // Un responsable en absence ne reçoit rien : le rôle prend le relais.
      const owner = ticket.claimedById && !absent.has(ticket.claimedById) ? ticket.claimedById : null;
      const userIds = owner ? [owner] : [];
      const mentionRoles = !(owner && alert.stage === 'warn');
      const target = [...userIds.map((id) => `<@${id}>`), ...(mentionRoles ? roleIds.map((id) => `<@&${id}>`) : [])].join(' ');

      const raised = alert.stage === 'breach' && config.ticketSlaEscalatePriority ? raisePriority(ticket.priority) : null;
      const sent = await channel
        .send({
          content: alertText(alert, { target, member: `<@${ticket.userId}>`, raised: raised && raised !== ticket.priority ? raised : null }, locale),
          allowedMentions: { users: userIds, roles: mentionRoles ? roleIds : [] },
        })
        .then(() => true)
        .catch((error: unknown) => {
          logger.warn('Ticket', `Alerte SLA impossible pour le ticket ${ticket.id} : ${String(error)}`);
          return false;
        });
      // Marqué seulement après un envoi réussi : un salon fermé au bot réessaiera au prochain tour.
      if (!sent) continue;
      await prisma.ticket.update({
        where: { id: ticket.id },
        data: alert.stage === 'warn' ? { slaWarnedAt: now } : { slaBreachedAt: now, ...(raised ? { priority: raised } : {}) },
      });
      broadcastDashboardStateChange(config.id, 'tickets_updated');
    }
  }
}

function alertText(alert: SlaAlert, vars: { target: string; member: string; raised: string | null }, locale: 'fr' | 'en'): string {
  const kind = alert.kind === 'first_response' ? m.tksla_kind_first_response({}, { locale }) : m.tksla_kind_resolution({}, { locale });
  const params = { target: vars.target, member: vars.member, kind };
  const text = alert.stage === 'warn' ? m.tksla_warn(params, { locale }) : m.tksla_breach(params, { locale });
  return `${text}${vars.raised ? ` ${m.tksla_priority_raised({ priority: vars.raised }, { locale })}` : ''}`.trim();
}
