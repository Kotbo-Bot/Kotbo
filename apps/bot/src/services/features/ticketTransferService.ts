/**
 * Transfert d'un ticket vers un autre type (une autre équipe) : le salon change de
 * catégorie, ses accès passent du staff d'origine à celui du nouveau type, la prise
 * en charge est libérée, la nouvelle équipe est prévenue et l'opération est journalisée.
 * Partagé par `/ticket move` et le dashboard.
 */
import type { Client } from 'discord.js';
import type { Ticket } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { listTicketPanelTypes, logTicketEvent, type TicketPanelTypeConfig } from './ticketService.js';
import { resolveTicketRoles, roleMentions, ticketAccessRoleIds } from './ticketRoles.js';
import { ticketGuildChannelId } from './ticketGuildChannel.js';

export const TRANSFER_REASON_MAX_LENGTH = 300;

export async function transferTicket(
  client: Client,
  ticket: Ticket,
  target: TicketPanelTypeConfig,
  actor: { id: string; username: string },
  reason?: string | null,
): Promise<Ticket> {
  const locale = await resolveGuildLocale(ticket.guildId, client.guilds.cache.get(ticket.guildId)?.preferredLocale ?? null);
  if (ticket.status !== 'OPEN' && ticket.status !== 'CLAIMED') throw new UserFacingError(m.tkx_err_not_open({}, { locale }));
  if (ticket.ticketTypeId === target.id) throw new UserFacingError(m.tkx_err_same_type({}, { locale }));

  const config = await prisma.guild.findUnique({ where: { id: ticket.guildId } });
  if (!config) throw new UserFacingError(m.tkx_err_not_open({}, { locale }));

  const fromLabel = ticket.ticketTypeLabel ?? listTicketPanelTypes(config as unknown as Record<string, unknown>).find((t) => t.id === ticket.ticketTypeId)?.label ?? '?';
  const oldAccess = ticketAccessRoleIds(config, { ticketTypeId: ticket.ticketTypeId, staffRoleId: ticket.staffRoleId });
  const newRoles = resolveTicketRoles(config, { ticketTypeId: target.id });
  const newStaffRole = newRoles.staff[0] ?? null;
  const newAccess = ticketAccessRoleIds(config, { ticketTypeId: target.id, staffRoleId: newStaffRole });
  const parentId = target.categoryId ?? config.ticketCategoryId ?? null;

  // La prise en charge retombe : l'équipe d'arrivée décide qui s'en occupe.
  const updated = await prisma.ticket.update({
    where: { id: ticket.id },
    data: {
      ticketTypeId: target.id,
      ticketTypeLabel: target.label,
      categoryId: parentId ?? ticket.categoryId,
      staffRoleId: newStaffRole,
      status: 'OPEN',
      claimedById: null,
      claimedByName: null,
    },
  });

  // Un ticket relayé sur le serveur du staff vit sur un autre serveur : ses rôles et sa catégorie n'y existent pas.
  const channelId = ticket.staffServerGuildId ? null : ticketGuildChannelId(ticket);
  const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;
  if (channel && ticket.mode === 'CHANNEL' && 'permissionOverwrites' in channel) {
    if (parentId && channel.parentId !== parentId) {
      await channel.setParent(parentId, { lockPermissions: false }).catch((err: unknown) => logger.warn('Ticket', `Déplacement du salon impossible (${ticket.id})`, err));
    }
    for (const id of oldAccess.filter((roleId) => !newAccess.includes(roleId))) {
      await channel.permissionOverwrites.delete(id).catch((err: unknown) => logger.warn('Ticket', `Accès non retiré (${ticket.id}, ${id})`, err));
    }
    for (const id of newAccess) {
      await channel.permissionOverwrites
        .edit(id, { ViewChannel: true, ReadMessageHistory: true, EmbedLinks: true, AttachFiles: true, SendMessages: !ticket.lockUntilClaim })
        .catch((err: unknown) => logger.warn('Ticket', `Accès non accordé (${ticket.id}, ${id})`, err));
    }
  }

  const announceIn = channelId ? channel : null;
  if (announceIn?.isSendable()) {
    const pingRoles = newRoles.ping.length > 0 ? newRoles.ping : newStaffRole ? [newStaffRole] : [];
    const text = m.tkx_transferred({ roles: roleMentions(pingRoles) ?? '', from: fromLabel, to: target.label, actor: `<@${actor.id}>` }, { locale }).trim();
    const note = reason?.trim() ? `\n${m.tkx_reason({ reason: reason.trim().slice(0, TRANSFER_REASON_MAX_LENGTH) }, { locale })}` : '';
    await announceIn.send({ content: `${text}${note}`, allowedMentions: { roles: pingRoles } }).catch(() => null);
  }

  await logTicketEvent(client, config as unknown as Record<string, unknown>, 'TRANSFERRED', updated, actor, `${fromLabel} → ${target.label}`);

  // Sans responsable, l'attribution automatique (si activée) choisit dans la nouvelle équipe.
  const { autoAssignTicket } = await import('./ticketAutoAssignService.js');
  await autoAssignTicket(client, updated).catch((err: unknown) => logger.error('Ticket', `Attribution après transfert impossible (${ticket.id})`, err));
  return updated;
}
