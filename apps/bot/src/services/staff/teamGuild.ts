/**
 * L'équipe vit sur le serveur principal. Sur un serveur staff lié, les commandes
 * d'équipe lisent et écrivent donc les données du principal.
 */
import { PermissionFlagsBits, type Client } from 'discord.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { getStaffLinksForGuild } from './staffServerService.js';

export async function resolveTeamGuildId(client: Client, guildId: string): Promise<string> {
  const link = (await getStaffLinksForGuild(guildId)).find((entry) => entry.staffGuildId === guildId);
  // shortcut: le principal doit être sur le même fragment, sinon on reste sur le
  // serveur courant ; passer par broadcastEval quand le bot sera fragmenté.
  if (!link || !client.guilds.cache.has(link.mainGuildId)) return guildId;
  return (await isModuleEnabled(link.mainGuildId, 'staff_server')) ? link.mainGuildId : guildId;
}

/**
 * Droits sur le serveur de l'équipe : être administrateur du serveur staff ne
 * donne rien sur les données du principal.
 */
export async function resolveTeamContext(client: Client, guildId: string, userId: string) {
  const teamGuildId = await resolveTeamGuildId(client, guildId);
  const guild = client.guilds.cache.get(teamGuildId);
  const member = await guild?.members.fetch(userId).catch(() => null);
  const isAdmin = guild?.ownerId === userId || Boolean(member?.permissions.has(PermissionFlagsBits.Administrator));
  return { guildId: teamGuildId, ownerId: guild?.ownerId ?? null, isAdmin };
}
