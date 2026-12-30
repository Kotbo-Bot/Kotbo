/**
 * Serveurs dont ce processus s'occupe dans ses tâches de fond.
 *
 * Kotbo et chaque bot personnalisé lisent la même base, et chaque shard ne voit
 * que ses serveurs : une tâche qui balaie toute la base publierait pour un
 * serveur qu'elle ne peut pas joindre, et consommerait son tour à la place du bon.
 */
import type { Client } from 'discord.js';
import { servesGuild } from './guildOwnership.js';
import { getInstanceId, isWhiteLabelInstance } from './instanceContext.js';

/** Serveurs vus par ce processus, hors ceux que Discord dit momentanément indisponibles. */
export function reachableGuildIds(client: Client): string[] {
  return [...client.guilds.cache].filter(([, guild]) => guild.available !== false).map(([id]) => id);
}

/** Serveurs vus par ce processus et rattachés à son instance. */
export function servedGuildIds(client: Client): string[] {
  const instance = { id: getInstanceId(), isDefault: !isWhiteLabelInstance() };
  return reachableGuildIds(client).filter((guildId) => servesGuild(guildId, instance));
}
