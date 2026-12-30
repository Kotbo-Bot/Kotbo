/**
 * Message de panneau tenu a jour par le bot : edite s'il existe encore, poste
 * sinon. Partage par les panneaux de recrutement et la liste du staff.
 */
import type { Client, MessageCreateOptions, MessageEditOptions } from 'discord.js';
import { getClient } from './client.js';
import { LocalizedError } from './userFacingError.js';
import * as m from '../lib/paraglide/messages.js';

/** Rend l'identifiant du message, nouveau si l'ancien a disparu. */
export async function upsertPanelMessage(
  channelId: string,
  messageId: string | null,
  payload: MessageCreateOptions & MessageEditOptions,
): Promise<string> {
  const channel = await getClient().channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased() || !channel.isSendable()) {
    throw new LocalizedError((locale) => m.x11_panelmessage_channel_unavailable({}, { locale }));
  }

  if (messageId) {
    const message = await channel.messages.fetch(messageId).catch(() => null);
    if (message) {
      await message.edit(payload);
      return message.id;
    }
  }
  return (await channel.send(payload)).id;
}

export async function deletePanelMessage(channelId: string, messageId: string | null): Promise<void> {
  if (!messageId) return;
  const channel = await getClient().channels.fetch(channelId).catch(() => null);
  if (channel?.isTextBased()) await channel.messages.delete(messageId).catch(() => null);
}

/** Le salon existe-t-il sur ce serveur ? Valide un salon choisi au dashboard. */
export async function isGuildChannel(guildId: string, channelId: string): Promise<boolean> {
  if (!/^\d{15,25}$/.test(channelId)) return false;
  const channel = await getClient().channels.fetch(channelId).catch(() => null);
  return !!channel && 'guildId' in channel && channel.guildId === guildId;
}

/**
 * Salon d'un serveur précis ou de son réseau, ou `null` : un identifiant de salon venu d'un
 * réglage ne doit jamais atteindre un serveur étranger. Le réseau compte, car une ligne partagée
 * porte l'identifiant du serveur principal même quand son salon est sur un serveur rattaché.
 */
export async function fetchGuildChannel(client: Client, guildId: string, channelId: string | null | undefined) {
  if (!channelId) return null;
  const own = await client.guilds?.cache.get(guildId)?.channels.fetch(channelId).catch(() => null);
  if (own) return own;

  const elsewhere = await client.channels?.fetch(channelId).catch(() => null);
  if (!elsewhere || elsewhere.isDMBased() || elsewhere.guildId === guildId) return null;
  const { default: prisma } = await import('./db.js');
  const sameNetwork = await prisma.guildNetworkMember.findFirst({
    where: { guildId, network: { members: { some: { guildId: elsewhere.guildId } } } },
    select: { guildId: true },
  }).catch(() => null);
  return sameNetwork ? elsewhere : null;
}

/**
 * Serveur où se trouve vraiment un salon : celui de la ligne, ou un serveur rattaché de son réseau.
 * shortcut: salon supprimé ou Discord muet = serveur de la ligne ; enregistrer le serveur d'origine si cela arrive.
 */
export async function channelHomeGuild(client: Client, guildId: string, channelId: string | null | undefined): Promise<string> {
  return (await fetchGuildChannel(client, guildId, channelId))?.guildId ?? guildId;
}
