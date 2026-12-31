import { PermissionFlagsBits } from 'discord.js';
import type { Ticket } from '@prisma/client';

/**
 * Serveur où le ticket a été ouvert. Dans un réseau, `guildId` désigne le
 * serveur principal : réglages, langue et salon de journal se lisent ici.
 */
export function ticketServerId(ticket: { guildId: string; originGuildId?: string | null }): string {
  return ticket.originGuildId ?? ticket.guildId;
}

/**
 * Restreint une requête aux tickets ouverts sur ce serveur-ci, pour les tâches
 * qui passent serveur par serveur. Sans origine notée, le ticket est au principal :
 * `{ in }` échappe à la redirection réseau, contrairement à `guildId: id`.
 */
export function ofTicketServer(id: string) {
  return { AND: [{ OR: [{ originGuildId: id }, { originGuildId: null, guildId: { in: [id] } }] }] };
}

/**
 * Droits du bot dans un salon de ticket fermé à @everyone : sans eux, un bot
 * sans administrateur ni rôle du staff n'y écrit même pas l'accueil.
 */
export function ticketBotOverwrite(botId: string) {
  return {
    id: botId,
    allow: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.EmbedLinks,
      PermissionFlagsBits.AttachFiles,
    ],
  };
}

/**
 * Salon du ticket sur son propre serveur, ou null : en mode MP le fil est un
 * espace staff, et un ticket relayé vit sur le serveur staff lié.
 */
export function ticketGuildChannelId(ticket: Pick<Ticket, 'mode' | 'staffServerGuildId' | 'channelId' | 'threadId'>): string | null {
  if (ticket.mode === 'DM' || ticket.staffServerGuildId) return null;
  return ticket.channelId ?? ticket.threadId;
}
