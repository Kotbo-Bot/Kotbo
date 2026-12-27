import { Client, Events, type Message, type PartialMessage } from 'discord.js';
import { getCachedGuild } from '../utils/cache.js';
import {
  handleCountingMessage,
  handleCountingTampered,
  handleOneWordStoryMessage,
  handleGuessNumberMessage,
  handleWordChainMessage,
  handleEmojiRiddleMessage,
  handleNeverSayMessage,
  handleEmojiOnlyMessage
} from '../services/features/funService.js';
import { runInChannelOrder } from '../services/features/funChannelQueue.js';
import { handleImageOfDayMessage } from '../services/features/imageOfDayService.js';
import { logger } from '../utils/logger.js';
import { isModuleEnabled } from '../services/core/moduleGate.js';

/**
 * Registers the message listener for Fun Channels.
 */
export function registerFunEventsListener(client: Client) {
  client.on(Events.MessageCreate, (message: Message) => {
    const guildId = message.guildId;
    
    // Ignore direct messages or messages from bots
    if (!guildId || message.author.bot) return;

    // Mise en file dès la réception, avant tout await : l'ordre d'arrivée des
    // messages est celui dans lequel ils doivent être joués.
    void runInChannelOrder(message.channelId, () => handleFunMessage(message, guildId));
  });

  client.on(Events.MessageDelete, (message) => watchLastCount(message, null));
  client.on(Events.MessageUpdate, (_before, after) => {
    if (after.content !== null) watchLastCount(after, after.content);
  });

  logger.info('System', 'Écouteur des Salons Fun enregistré.');
}

/** `content` : texte après modification, null pour une suppression. */
function watchLastCount(message: Message | PartialMessage, content: string | null) {
  const { guildId } = message;
  if (!guildId) return;
  void (async () => {
    const guild = await getCachedGuild(guildId);
    if (!guild?.funEnabled || guild.funCountingChannelId !== message.channelId) return;
    if (!(await isModuleEnabled(guildId, 'fun'))) return;
    await runInChannelOrder(message.channelId, () => handleCountingTampered(message, guildId, content));
  })().catch((error) => logger.error('FunEvents', 'Suivi du dernier nombre impossible :', error));
}

async function handleFunMessage(message: Message, guildId: string) {
  try {
    if (!(await isModuleEnabled(guildId, 'fun'))) return;

    const guild = await getCachedGuild(guildId);
    
    // Ensure the Fun module is active for the server
    if (!guild || !guild.funEnabled) return;

    const channelId = message.channelId;
    const reward = { coins: guild.funRewardCoins ?? 0, xp: guild.funRewardXp ?? 0 };

    if (guild.funCountingChannelId && channelId === guild.funCountingChannelId) {
      await handleCountingMessage(message, guildId, guild.funPunitiveMode);
    } else if (guild.funOneWordStoryChannelId && channelId === guild.funOneWordStoryChannelId) {
      await handleOneWordStoryMessage(message, guildId);
    } else if (guild.funGuessNumberChannelId && channelId === guild.funGuessNumberChannelId) {
      await handleGuessNumberMessage(message, guildId, reward);
    } else if (guild.funWordChainChannelId && channelId === guild.funWordChainChannelId) {
      await handleWordChainMessage(message, guildId, guild.funPunitiveMode);
    } else if (guild.funEmojiRiddleChannelId && channelId === guild.funEmojiRiddleChannelId) {
      await handleEmojiRiddleMessage(message, guildId, reward);
    } else if (guild.funNeverSayChannelId && channelId === guild.funNeverSayChannelId) {
      await handleNeverSayMessage(message, guildId);
    } else if (guild.funEmojiOnlyChannelId && channelId === guild.funEmojiOnlyChannelId) {
      await handleEmojiOnlyMessage(message);
    } else if (guild.funImageOfDayChannelId && channelId === guild.funImageOfDayChannelId) {
      await handleImageOfDayMessage(message, guildId);
    }
  } catch (error) {
    logger.error('FunEvents', `Error processing message in fun channels:`, error);
  }
}
