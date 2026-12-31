/**
 * Kotbo × AegisAI : branchement sur Discord.
 *
 * Rien n'est noté ici : chaque message, édition ou pseudo devient un job de la
 * file (aegisQueue.ts), noté plus tard par aegisProcessor.ts. Le chemin de
 * `MessageCreate` ne fait qu'un tri sans appel réseau.
 *
 * Reçoit la vue du client filtrée sur le module AutoMod, dont AegisAI fait
 * partie ; `AegisConfig.enabled` est la seconde clé. Module éteint, les messages
 * partent encore si le serveur a accepté le partage pour l'entraînement.
 */
import { isChannelExempt, type ScopedChannel } from '../utils/channelExemption.js';
import {
  Events,
  PermissionFlagsBits,
  type Client,
  type GuildMember,
  type Message,
  type PartialGuildMember,
  type PartialMessage,
  type PartialUser,
  type User,
} from 'discord.js';
import { isModuleEnabled } from '../services/core/moduleGate.js';
import { membersRenamedByUserUpdate } from '../utils/memberDisplayName.js';
import { logger } from '../utils/logger.js';
import { getOrCreateAutoModConfig } from '../services/moderation/autoModService.js';
import { isAnalyticsCollectionEnabled } from '../services/analytics/analyticsConsent.js';
import { getAegisConfig, getAegisSendConfig, type AegisRuntimeConfig } from '../services/moderation/aegis/aegisConfig.js';
import { enqueueAegisJob, startAegisQueue, type AegisJob } from '../services/moderation/aegis/aegisQueue.js';
import { processAegisJob, setAegisDiscordClient } from '../services/moderation/aegis/aegisProcessor.js';
import { isTicketChannel, restoreDueSlowmodes } from '../services/moderation/aegis/aegisModules.js';
import { excerptOf, prepareText } from '../services/moderation/aegis/aegisText.js';
import { getAegisClient } from '../services/moderation/aegis/aegisClient.js';
import { startAegisHistory } from '../services/moderation/aegis/aegisHistory.js';

const MODULE_NAME = 'aegis';
const RESTORE_SWEEP_MS = 60_000;

/**
 * Membre exempté : admin, ou exempté par AutoMod ou par AegisAI. Sauf
 * `analyzeExempt` coupé, son message est noté comme les autres, mais le bot ne
 * le sanctionne jamais seul : au-dessus du seuil, il part en revue.
 */
async function isExempt(guildId: string, member: GuildMember | null, channel: ScopedChannel | null, config: AegisRuntimeConfig): Promise<boolean> {
  if (member?.permissions.has(PermissionFlagsBits.Administrator)) return true;
  const automod = await getOrCreateAutoModConfig(guildId);
  // Le salon compte même quand l'auteur est parti ou absent du cache.
  if (isChannelExempt(channel, [...automod.bypassChannels, ...config.exemptChannelIds])) return true;
  if (!member) return false;
  const roles = [...automod.bypassRoles, ...config.exemptRoleIds];
  return member.roles.cache.some((role) => roles.includes(role.id));
}

/** Membre visé : l'auteur du message auquel on répond, sinon l'unique membre mentionné. */
function targetOf(message: Message): string | null {
  const replied = message.mentions.repliedUser;
  if (replied && !replied.bot && replied.id !== message.author.id) return replied.id;
  const mentioned = message.mentions.users.filter((user) => !user.bot && user.id !== message.author.id);
  return mentioned.size === 1 ? mentioned.first()!.id : null;
}

function parentOf(message: Message): string | null {
  return message.channel.isThread() ? message.channel.parentId : null;
}

/** Portée réglée au dashboard. Un ticket suit son propre réglage, même hors portée. */
async function inScope(message: Message, config: AegisRuntimeConfig): Promise<boolean> {
  const channel = message.channel;
  if (config.analyzeMessages
    && (config.analyzeThreads || !channel.isThread())
    && (config.analyzeVoiceChats || !channel.isVoiceBased())) return true;
  return config.analyzeTickets && isTicketChannel(message.guildId!, message.channelId);
}

/** Message d'un humain dans un serveur : ni bot, ni système, ni webhook. */
export function isHumanGuildMessage(message: Message): boolean {
  return Boolean(message.guild) && !message.author.bot && !message.system && !message.webhookId;
}

/**
 * Job d'un message selon la configuration du serveur, ou null s'il n'y a rien
 * à envoyer (texte vide, hors portée, exempté sans `analyzeExempt`). Partagé
 * avec le renvoi de l'historique, qui suit ainsi les mêmes règles que le direct.
 */
export async function buildMessageJob(message: Message, config: AegisRuntimeConfig): Promise<AegisJob | null> {
  const text = prepareText(message.content);
  if (!text || !(await inScope(message, config))) return null;

  const parentId = parentOf(message);
  const exempt = await isExempt(message.guild!.id, message.member, message.channel, config);
  if (exempt && !config.analyzeExempt) return null;
  return {
    source: 'MESSAGE',
    guildId: message.guild!.id,
    channelId: message.channelId,
    statsChannelId: parentId ?? message.channelId,
    messageId: message.id,
    authorId: message.author.id,
    text,
    excerpt: excerptOf(message.content),
    targetUserId: targetOf(message),
    exempt,
    countStats: await isAnalyticsCollectionEnabled(message.guild!.id),
    enqueuedAt: Date.now(),
  };
}

async function onMessage(message: Message): Promise<void> {
  if (!isHumanGuildMessage(message) || !prepareText(message.content)) return;
  const config = await getAegisSendConfig(message.guild!.id);
  if (!config || !getAegisClient().configured) return;
  const job = await buildMessageJob(message, config);
  if (job) await enqueueAegisJob(job);
}

async function onMessageUpdate(oldMessage: Message | PartialMessage, newMessage: Message | PartialMessage): Promise<void> {
  if (!newMessage.guild) return;
  const config = await getAegisConfig(newMessage.guild.id);
  if (!config?.analyzeEdits || !getAegisClient().configured) return;
  const message = newMessage.partial ? await newMessage.fetch().catch(() => null) : newMessage;
  if (!message || message.author.bot || message.webhookId) return;
  // Intégration de lien, épinglage : le texte n'a pas bougé.
  if (!oldMessage.partial && oldMessage.content === message.content) return;
  const text = prepareText(message.content);
  if (!text) return;
  if (!(await inScope(message, config))) return;
  const parentId = parentOf(message);
  const exempt = await isExempt(message.guild!.id, message.member, message.channel, config);
  if (exempt && !config.analyzeExempt) return;

  await enqueueAegisJob({
    source: 'EDIT',
    guildId: message.guild!.id,
    channelId: message.channelId,
    statsChannelId: parentId ?? message.channelId,
    messageId: message.id,
    authorId: message.author.id,
    text,
    excerpt: excerptOf(message.content),
    targetUserId: targetOf(message),
    exempt,
    countStats: false,
    enqueuedAt: Date.now(),
  });
}

async function checkNickname(member: GuildMember): Promise<void> {
  if (member.user.bot) return;
  const config = await getAegisConfig(member.guild.id);
  if (!config?.analyzeNicknames || !getAegisClient().configured) return;
  const name = member.nickname ?? member.user.globalName ?? member.user.username;
  const text = prepareText(name);
  if (!text) return;
  const exempt = await isExempt(member.guild.id, member, null, config);
  if (exempt && !config.analyzeExempt) return;

  await enqueueAegisJob({
    source: 'NICKNAME',
    guildId: member.guild.id,
    channelId: '',
    statsChannelId: '',
    messageId: null,
    authorId: member.id,
    text,
    excerpt: excerptOf(name, 100),
    targetUserId: null,
    exempt,
    countStats: false,
    enqueuedAt: Date.now(),
  });
}

async function onMemberUpdate(oldMember: GuildMember | PartialGuildMember, newMember: GuildMember): Promise<void> {
  const before = oldMember.partial ? null : oldMember.nickname ?? oldMember.user.globalName;
  const after = newMember.nickname ?? newMember.user.globalName;
  if (before === after) return;
  await checkNickname(newMember);
}

/** Nouveau nom d'affichage Discord. L'événement ne porte aucun serveur : le module se vérifie ici. */
async function onUserUpdate(client: Client, oldUser: User | PartialUser, newUser: User): Promise<void> {
  for (const member of membersRenamedByUserUpdate(client, oldUser, newUser)) {
    if (await isModuleEnabled(member.guild.id, 'automod')) await checkNickname(member);
  }
}

/**
 * @param client  client brut : la file et la levée des modes lents tournent
 *                pour tous les serveurs.
 * @param scoped  vue filtrée sur le module AutoMod, pour les écouteurs.
 */
export async function registerAegisModule(client: Client, scoped: Client): Promise<void> {
  setAegisDiscordClient(client);
  await startAegisQueue(processAegisJob);

  const guard = (label: string, run: () => Promise<void>) => {
    run().catch((err) => logger.error(`[EventBus:${MODULE_NAME}]`, `Erreur ${label} :`, err));
  };
  scoped.on(Events.MessageCreate, (message: Message) => guard('MessageCreate', () => onMessage(message)));
  scoped.on(Events.MessageUpdate, (oldMessage: Message | PartialMessage, newMessage: Message | PartialMessage) =>
    guard('MessageUpdate', () => onMessageUpdate(oldMessage, newMessage)));
  scoped.on(Events.GuildMemberAdd, (member: GuildMember) => guard('GuildMemberAdd', () => checkNickname(member)));
  scoped.on(Events.GuildMemberUpdate, (oldMember: GuildMember | PartialGuildMember, newMember: GuildMember) =>
    guard('GuildMemberUpdate', () => onMemberUpdate(oldMember, newMember)));
  scoped.on(Events.UserUpdate, (oldUser: User | PartialUser, newUser: User) =>
    guard('UserUpdate', () => onUserUpdate(client, oldUser, newUser)));

  const sweep = () => void restoreDueSlowmodes(client).catch((err) => logger.warn('AegisAI', 'Levée des modes lents :', err));
  sweep();
  const timer = setInterval(sweep, RESTORE_SWEEP_MS);
  if (typeof timer.unref === 'function') timer.unref();

  if (getAegisClient().configured) startAegisHistory(client);

  if (!getAegisClient().configured) {
    logger.warn('Modules', 'AEGISAI_API_KEY absente : le module AegisAI reste inactif.');
  }
  logger.info('Modules', `Module "${MODULE_NAME}" enregistré.`);
}
