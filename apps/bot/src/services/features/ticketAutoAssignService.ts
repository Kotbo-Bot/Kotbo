/**
 * Attribution automatique d'un nouveau ticket : il va au membre du staff qui a
 * le moins de tickets en cours. Sont écartés les membres en absence (module
 * Absences) et ceux déjà au plafond de tickets en mode « bloquer ». Sans
 * candidat, le ticket reste libre pour que le staff le prenne.
 */
import type { Client } from 'discord.js';
import type { Ticket } from '@prisma/client';
import prisma from '../../utils/db.js';
import { absentUserIds } from '../staff/absenceStatus.js';
import { claimTicket } from './ticketActionsService.js';
import { pickAssignee } from './ticketHelpdesk.js';
import { checkStaffTicketLoad, resolveTicketQuotas } from './ticketQuotaService.js';
import { ticketServerId } from './ticketGuildChannel.js';
import { resolveTicketRoles } from './ticketRoles.js';

export async function autoAssignTicket(client: Client, ticket: Ticket): Promise<void> {
  if (ticket.status !== 'OPEN' || ticket.staffServerGuildId) return;
  const serverId = ticketServerId(ticket);
  const config = await prisma.guild.findUnique({ where: { id: serverId } });
  if (!config?.ticketAutoAssignEnabled) return;
  const guild = client.guilds.cache.get(serverId);
  if (!guild) return;

  const members = new Map<string, { username: string; roleIds: string[] }>();
  for (const roleId of resolveTicketRoles(config, ticket).staff) {
    for (const member of guild.roles.cache.get(roleId)?.members.values() ?? []) {
      if (member.user.bot || member.id === ticket.userId) continue;
      members.set(member.id, { username: member.user.username, roleIds: [...member.roles.cache.keys()] });
    }
  }
  if (members.size === 0) return;

  const candidates = [...members.keys()];
  const [absent, loads] = await Promise.all([
    absentUserIds(serverId, candidates),
    prisma.ticket.groupBy({
      by: ['claimedById'],
      where: { guildId: serverId, claimedById: { in: candidates }, status: { in: ['OPEN', 'CLAIMED'] } },
      _count: { _all: true },
    }),
  ]);

  const quotas = resolveTicketQuotas(config);
  const full = new Set<string>();
  for (const id of candidates) {
    const verdict = await checkStaffTicketLoad({ guildId: serverId, staffUserId: id, staffRoleIds: members.get(id)!.roleIds, quotas });
    if (verdict.exceeded && verdict.mode === 'BLOCK') full.add(id);
  }

  const load = new Map(loads.map((row) => [row.claimedById!, row._count._all]));
  const assignee = pickAssignee(candidates.filter((id) => !absent.has(id) && !full.has(id)), load);
  if (!assignee) return;
  await claimTicket(client, ticket, { id: assignee, username: members.get(assignee)!.username }, true);
}
