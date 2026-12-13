import { Events, type Client, type Message, type PartialMessage } from 'discord.js';
import { getCachedGuild } from '../utils/cache.js';
import { logger } from '../utils/logger.js';
import { hasOptedOutOfPresenceTracking } from '../services/core/presencePrivacyService.js';
import { recordSnipe } from '../services/moderation/messageSnipeCache.js';

/**
 * Seul un message que discord.js avait encore en cache porte son contenu : un
 * message partiel (trop ancien, ou d'avant le démarrage) ne laisse rien à garder.
 */
async function cacheable(message: Message | PartialMessage): Promise<Message | null> {
  if (message.partial || !message.guildId || !message.author || message.author.bot) return null;
  if (!message.content && message.attachments.size === 0) return null;
  const config = await getCachedGuild(message.guildId);
  if (!config?.messageCacheEnabled) return null;
  if (await hasOptedOutOfPresenceTracking(message.guildId, message.author.id)) return null;
  return message;
}

async function onDelete(raw: Message | PartialMessage): Promise<void> {
  const message = await cacheable(raw);
  if (!message?.guildId) return;
  recordSnipe({
    kind: 'deleted',
    guildId: message.guildId,
    channelId: message.channelId,
    messageId: message.id,
    authorId: message.author.id,
    authorTag: message.author.tag,
    content: message.content,
    attachmentCount: message.attachments.size,
    at: Date.now(),
  });
}

async function onUpdate(before: Message | PartialMessage, after: Message | PartialMessage): Promise<void> {
  const message = await cacheable(before);
  if (!message?.guildId || after.partial || after.content === message.content) return;
  recordSnipe({
    kind: 'edited',
    guildId: message.guildId,
    channelId: message.channelId,
    messageId: message.id,
    authorId: message.author.id,
    authorTag: message.author.tag,
    content: after.content,
    previousContent: message.content,
    attachmentCount: message.attachments.size,
    at: Date.now(),
  });
}

export function registerMessageSnipeListener(client: Client): void {
  client.on(Events.MessageDelete, (message) => {
    void onDelete(message).catch((err) => logger.error('MessageSnipe', 'Mise en cache d\'un message supprimé impossible', err));
  });
  client.on(Events.MessageUpdate, (before, after) => {
    void onUpdate(before, after).catch((err) => logger.error('MessageSnipe', 'Mise en cache d\'un message modifié impossible', err));
  });
}
