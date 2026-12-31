import {
  EmbedBuilder,
  PermissionFlagsBits,
  type Guild,
  type GuildBasedChannel,
  type Message,
  type SendableChannels,
} from 'discord.js';
import type { Confession, ConfessionReply, Prisma } from '@prisma/client';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { cache, getCachedGuild } from '../../utils/cache.js';
import { COLORS } from '../../utils/embeds.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import { logger } from '../../utils/logger.js';
import * as m from '../../lib/paraglide/messages.js';
import {
  NO_PING,
  confessionMessage,
  journalMessage,
  replyMessage,
  type ConfessionTarget,
  type JournalEntry,
  type JournalState,
} from './confessionMessages.js';
import { lookupNetworkLink, resolveDataGuild } from '../network/networkScope.js';
import { punishForbiddenWords } from './confessionModeration.js';
import {
  CONFESSION_DEFAULT_COOLDOWN_SECONDS,
  checkConfession,
  maskName,
  pickMask,
  type ConfessionRefusal,
} from './confessionPolicy.js';

export const CONFESSION_MODULE = 'confessions';

export interface ConfessionConfig {
  channelId: string | null;
  logChannelId: string | null;
  cooldownSeconds: number;
  replyCooldownSeconds: number;
  showAuthor: boolean;
  reviewEnabled: boolean;
}

export interface ConfessionDraft {
  content: string;
  repliesOpen: boolean;
  sensitive: boolean;
  notifyReplies: boolean;
  /** Le formulaire annonçait-il que le staff verrait le nom ? Sinon il reste caché, même si le réglage a changé depuis. */
  authorNotified: boolean;
}

export type ConfessionFailure = {
  ok: false;
  reason: ConfessionRefusal | 'blocked' | 'not_configured' | 'review_unavailable' | 'send_failed' | 'closed';
  retryInSeconds?: number;
};
export type ConfessionResult = { ok: true; number: number; pending: boolean } | ConfessionFailure;
export type ConfessionReplyResult = { ok: true; mask: string } | ConfessionFailure;

/** Code Discord d'un message ou d'un salon déjà supprimé : le but est atteint. */
const ALREADY_GONE = new Set([10003, 10008]);

export async function loadConfessionConfig(guildId: string): Promise<ConfessionConfig> {
  const guild = await getCachedGuild(guildId);
  return {
    channelId: guild?.funConfessionChannelId ?? null,
    logChannelId: guild?.funConfessionLogChannelId ?? null,
    cooldownSeconds: guild?.funConfessionCooldownSeconds ?? CONFESSION_DEFAULT_COOLDOWN_SECONDS,
    replyCooldownSeconds: guild?.confessionReplyCooldownSeconds ?? CONFESSION_DEFAULT_COOLDOWN_SECONDS,
    showAuthor: guild?.confessionShowAuthor ?? false,
    reviewEnabled: guild?.confessionReviewEnabled ?? false,
  };
}

async function fetchChannel(guild: Guild, channelId: string | null): Promise<(GuildBasedChannel & SendableChannels) | null> {
  if (!channelId) return null;
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  return channel?.isSendable() ? channel : null;
}

/** Le journal peut porter un nom ou un texte non publié : ni salon public, ni salon des confessions. */
export function isPrivateLogChannel(guild: Guild, channel: GuildBasedChannel, confessionChannelId: string | null): boolean {
  return channel.id !== confessionChannelId
    && channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel) === false;
}

async function privateLogChannel(guild: Guild, config: ConfessionConfig) {
  const channel = await fetchChannel(guild, config.logChannelId);
  return channel && isPrivateLogChannel(guild, channel, config.channelId) ? channel : null;
}

/** Nomme un membre du staff : jamais dans un salon public ni dans celui des confessions. */
async function postStaffLog(guild: Guild, config: ConfessionConfig, message: string): Promise<void> {
  const channel = await privateLogChannel(guild, config);
  await channel
    ?.send({ embeds: [new EmbedBuilder().setColor(COLORS.warning).setDescription(message.slice(0, 4096))], ...NO_PING })
    .catch((err) => logger.warn('Confession', `Journal staff injoignable sur ${guild.id}`, err));
}

async function postJournalEntry(guild: Guild, config: ConfessionConfig, locale: BotLocale, entry: JournalEntry): Promise<boolean> {
  const privateChannel = await privateLogChannel(guild, config);
  // Un ancien réglage peut viser un salon public : les textes y passent, mais jamais dans le salon des confessions.
  const publicLogAllowed = !entry.report && entry.state !== 'pending' && config.logChannelId !== config.channelId;
  const channel = privateChannel ?? (publicLogAllowed ? await fetchChannel(guild, config.logChannelId) : null);
  if (!channel) return false;

  const authorId = privateChannel ? entry.authorId : null;
  return channel.send(journalMessage({ ...entry, authorId }, locale)).then(
    () => true,
    (err) => {
      logger.warn('Confession', `Journal staff injoignable sur ${guild.id}`, err);
      return false;
    },
  );
}

function confessionJournal(config: ConfessionConfig, confession: Confession, state: JournalState, url: string | null, locale: BotLocale): JournalEntry {
  return {
    target: { kind: 'c', id: confession.id },
    state,
    title: m.conf_title({ number: confession.number }, { locale }),
    content: confession.content,
    url,
    authorId: config.showAuthor && confession.authorNotified ? confession.authorId : null,
    sensitive: confession.sensitive,
  };
}

/**
 * Exécute `write` sous un verrou du serveur : deux envois simultanés (double
 * clic, deux instances) passent l'un après l'autre, le second voit le premier.
 * Les numéros étant communs à un réseau, le verrou porte sur le serveur qui range les confessions.
 */
async function withGuildLock<T>(guildId: string, write: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const dataGuildId = await resolveDataGuild(guildId, 'Confession', (id) => lookupNetworkLink(prisma, id));
  return prisma.$transaction(async (tx) => {
    // `$executeRaw` et non `$queryRaw` : l'adaptateur pg refuse de lire une colonne `void`.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`confession:${dataGuildId}`}))`;
    return write(tx);
  });
}

async function reserveConfession(
  guildId: string,
  authorId: string,
  input: { draft: ConfessionDraft; channelId: string; cooldownSeconds: number; pending: boolean },
) {
  return withGuildLock(guildId, async (tx) => {
    const lastOfAuthor = await tx.confession.findFirst({
      where: { guildId, authorId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    const check = checkConfession({
      content: input.draft.content,
      lastSentAt: lastOfAuthor?.createdAt ?? null,
      cooldownSeconds: input.cooldownSeconds,
      now: Date.now(),
    });
    if (!check.ok) return check;

    const lastOfGuild = await tx.confession.findFirst({
      where: { guildId },
      orderBy: { number: 'desc' },
      select: { number: true },
    });
    const confession = await tx.confession.create({
      data: {
        guildId,
        authorId,
        content: check.content,
        channelId: input.channelId,
        number: (lastOfGuild?.number ?? 0) + 1,
        repliesOpen: input.draft.repliesOpen,
        sensitive: input.draft.sensitive,
        notifyReplies: input.draft.repliesOpen && input.draft.notifyReplies,
        authorNotified: input.draft.authorNotified,
        status: input.pending ? 'PENDING' : 'PUBLISHED',
      },
    });
    return { ok: true as const, confession };
  });
}

/** Un message que la base ne connaît pas ne pourrait plus être retiré, et serait renvoyé à l'essai suivant. */
async function trackMessage<T>(sent: Message, saved: Promise<T>): Promise<T> {
  try {
    return await saved;
  } catch (err) {
    await sent.delete().catch(() => undefined);
    throw err;
  }
}

async function publishConfession(guild: Guild, confession: Confession, locale: BotLocale): Promise<string | null> {
  const channel = await fetchChannel(guild, confession.channelId);
  if (!channel) return null;
  try {
    const sent = await channel.send(confessionMessage(confession, locale));
    const saved = await trackMessage(sent, prisma.confession.update({ where: { id: confession.id }, data: { messageId: sent.id } }));
    // Retirée pendant l'envoi : le retrait ne connaissait pas encore ce message.
    if (saved.deletedAt) {
      await sent.delete().catch((err) => logger.warn('Confession', `Message non supprimé sur ${guild.id}`, err));
      return null;
    }
    // L'auteur ne part jamais sur le bus : un workflow ne doit pas pouvoir le révéler.
    kotboEventBus.publish('confession:posted', {
      guildId: guild.id,
      channelId: channel.id,
      messageId: sent.id,
      number: confession.number,
      content: confession.content,
      timestamp: Date.now(),
    });
    return messageUrl(guild.id, channel.id, sent.id);
  } catch (err) {
    logger.warn('Confession', `Envoi impossible sur ${guild.id}`, err);
    return null;
  }
}

const messageUrl = (guildId: string, channelId: string, messageId: string) =>
  `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;

export async function submitConfession(
  guild: Guild,
  config: ConfessionConfig,
  authorId: string,
  draft: ConfessionDraft,
): Promise<ConfessionResult> {
  if (!config.channelId || !(await fetchChannel(guild, config.channelId))) return { ok: false, reason: 'not_configured' };
  const pending = config.reviewEnabled;
  if (pending && !(await privateLogChannel(guild, config))) return { ok: false, reason: 'review_unavailable' };
  if (await punishForbiddenWords(guild, authorId, draft.content)) return { ok: false, reason: 'blocked' };

  const reserved = await reserveConfession(guild.id, authorId, {
    draft,
    channelId: config.channelId,
    cooldownSeconds: config.cooldownSeconds,
    pending,
  });
  if (!reserved.ok) return reserved;
  const { confession } = reserved;

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const url = pending ? null : await publishConfession(guild, confession, locale);
  const logged = pending || url
    ? await postJournalEntry(guild, config, locale, confessionJournal(config, confession, pending ? 'pending' : 'published', url, locale))
    : false;

  // Rien n'est parti : la confession ne doit ni compter dans le délai, ni attendre un avis impossible.
  if (pending ? !logged : !url) {
    await prisma.confession.delete({ where: { id: confession.id } }).catch(() => undefined);
    return { ok: false, reason: 'send_failed' };
  }
  return { ok: true, number: confession.number, pending };
}

export type ReviewResult =
  | { outcome: 'approved' | 'refused'; journal: ReturnType<typeof journalMessage> }
  | { outcome: 'already_decided' | 'send_failed' };

/** `journalChannelId` : salon de la ligne de journal cliquée, que l'appelant va réécrire. */
export async function reviewConfession(guild: Guild, confessionId: string, approve: boolean, staffId: string, journalChannelId: string): Promise<ReviewResult> {
  const claimed = await prisma.confession.updateMany({
    where: { id: confessionId, guildId: guild.id, status: 'PENDING', deletedAt: null },
    data: { status: approve ? 'PUBLISHED' : 'REJECTED' },
  });
  if (claimed.count === 0) return { outcome: 'already_decided' };

  const confession = await prisma.confession.findUniqueOrThrow({ where: { id: confessionId } });
  const [locale, config] = await Promise.all([resolveGuildLocale(guild.id, guild.preferredLocale), loadConfessionConfig(guild.id)]);
  const { number } = confession;
  const url = approve ? await publishConfession(guild, confession, locale) : null;
  if (approve && !url) {
    const { count } = await prisma.confession.updateMany({ where: { id: confessionId, deletedAt: null }, data: { status: 'PENDING' } });
    return { outcome: count ? 'send_failed' : 'already_decided' };
  }

  await postStaffLog(guild, config, approve
    ? m.conf_log_approved({ number, staff: `<@${staffId}>` }, { locale })
    : m.conf_log_refused({ number, staff: `<@${staffId}>` }, { locale }));
  const text = approve
    ? m.conf_dm_approved({ number, server: guild.name }, { locale })
    : m.conf_dm_refused({ number, server: guild.name }, { locale });
  await guild.client.users.send(confession.authorId, { content: text, ...NO_PING }).catch(() => undefined);

  const entry = confessionJournal(config, confession, approve ? 'published' : 'refused', url, locale);
  // Le journal a pu changer de salon : le nom ne s'écrit que dans le journal privé actuel.
  const authorId = (await privateLogChannel(guild, config))?.id === journalChannelId ? entry.authorId : null;
  return { outcome: approve ? 'approved' : 'refused', journal: journalMessage({ ...entry, authorId }, locale) };
}

async function reserveReply(guildId: string, authorId: string, confessionId: string, input: {
  content: string;
  cooldownSeconds: number;
}) {
  return withGuildLock(guildId, async (tx) => {
    const confession = await tx.confession.findFirst({ where: { id: confessionId, guildId } });
    if (!confession?.messageId || !confession.repliesOpen || confession.deletedAt) {
      return { ok: false as const, reason: 'closed' as const };
    }
    const last = await tx.confessionReply.findFirst({
      where: { guildId, authorId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    const check = checkConfession({
      content: input.content,
      lastSentAt: last?.createdAt ?? null,
      cooldownSeconds: input.cooldownSeconds,
      now: Date.now(),
    });
    if (!check.ok) return check;

    let mask: number | null = null;
    if (confession.authorId !== authorId) {
      const worn = await tx.confessionReply.findMany({
        where: { confessionId, mask: { not: null } },
        distinct: ['authorId'],
        select: { authorId: true, mask: true },
      });
      mask = worn.find((entry) => entry.authorId === authorId)?.mask
        ?? pickMask(worn.map((entry) => entry.mask as number));
    }
    const reply = await tx.confessionReply.create({ data: { guildId, confessionId, authorId, mask, content: check.content } });
    return { ok: true as const, confession, reply };
  });
}

async function confessionThread(guild: Guild, config: ConfessionConfig, confession: Confession, locale: BotLocale) {
  if (!confession.messageId) return null;
  // Le fil ouvert sur un message porte l'identifiant de ce message.
  const existing = await guild.channels.fetch(confession.messageId).catch(() => null);
  if (existing?.isThread()) return existing;

  // Les confessions antérieures au suivi du salon visent le salon actuel.
  const channel = await fetchChannel(guild, confession.channelId ?? config.channelId);
  const message = await channel?.messages.fetch(confession.messageId).catch(() => null);
  if (!message) return null;
  const thread = await message
    .startThread({ name: m.conf_title({ number: confession.number }, { locale }), autoArchiveDuration: 1440 })
    .catch(async (err) => {
      // Une autre réponse vient d'ouvrir ce fil : on le reprend.
      const opened = await guild.channels.fetch(message.id).catch(() => null);
      if (opened?.isThread()) return opened;
      throw err;
    });
  // Verrouillé : une réponse tapée directement dans le fil porterait le nom du membre.
  await thread.setLocked(true).catch((err) => logger.warn('Confession', `Fil non verrouillé sur ${guild.id}`, err));
  return thread;
}

const REPLY_NOTICE_INTERVAL_MS = 10 * 60 * 1000;

/** Prévient l'auteur qui l'a demandé, au plus une fois toutes les dix minutes. Le texte reste sur le serveur. */
async function notifyAuthor(guild: Guild, confession: Confession, locale: BotLocale): Promise<void> {
  try {
    const now = new Date();
    const claimed = await prisma.confession.updateMany({
      where: {
        id: confession.id,
        notifyReplies: true,
        OR: [{ replyNotifiedAt: null }, { replyNotifiedAt: { lt: new Date(now.getTime() - REPLY_NOTICE_INTERVAL_MS) } }],
      },
      data: { replyNotifiedAt: now },
    });
    if (claimed.count === 0 || !confession.messageId) return;
    const content = m.conf_dm_reply({
      number: confession.number,
      server: guild.name,
      url: `https://discord.com/channels/${guild.id}/${confession.messageId}`,
    }, { locale });
    await guild.client.users.send(confession.authorId, { content, ...NO_PING });
  } catch (err) {
    logger.debug('Confession', `Auteur non prévenu d'une réponse sur ${guild.id}`, err);
  }
}

export type ReportOutcome = 'reported' | 'already_reported' | 'not_found' | 'unavailable';

/** Transmet un signalement au journal privé du staff, une fois par membre et par message. */
export async function reportTarget(guild: Guild, target: ConfessionTarget, reporterId: string, reason: string): Promise<ReportOutcome> {
  const [loaded, config] = await Promise.all([loadConfessionTarget(guild.id, target), loadConfessionConfig(guild.id)]);
  const messageId = loaded?.entry.messageId;
  if (!loaded || !messageId || loaded.entry.deletedAt) return 'not_found';
  if (!(await privateLogChannel(guild, config))) return 'unavailable';

  const { confession, entry } = loaded;
  const created = await prisma.confessionReport.createMany({
    data: [{
      guildId: guild.id,
      confessionId: confession.id,
      replyId: loaded.kind === 'r' ? entry.id : null,
      targetId: entry.id,
      reporterId,
      reason,
    }],
    skipDuplicates: true,
  });
  if (created.count === 0) return 'already_reported';

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const channelId = loaded.kind === 'c' ? confession.channelId ?? config.channelId : confession.messageId;
  const logged = await postJournalEntry(guild, config, locale, {
    target,
    state: 'reported',
    title: targetLabel(loaded, locale),
    content: entry.content,
    url: channelId ? messageUrl(guild.id, channelId, messageId) : null,
    authorId: null,
    sensitive: loaded.kind === 'c' && confession.sensitive,
    report: { reporterId, reason },
  });
  if (logged) return 'reported';
  await prisma.confessionReport.deleteMany({ where: { targetId: entry.id, reporterId } });
  return 'unavailable';
}

export async function submitReply(
  guild: Guild,
  config: ConfessionConfig,
  authorId: string,
  confessionId: string,
  draft: Pick<ConfessionDraft, 'content' | 'authorNotified'>,
): Promise<ConfessionReplyResult> {
  if (await punishForbiddenWords(guild, authorId, draft.content)) return { ok: false, reason: 'blocked' };
  const reserved = await reserveReply(guild.id, authorId, confessionId, {
    content: draft.content,
    cooldownSeconds: config.replyCooldownSeconds,
  });
  if (!reserved.ok) return reserved;
  const { confession, reply } = reserved;

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const mask = reply.mask === null ? m.conf_mask_author({}, { locale }) : maskName(reply.mask, locale);
  try {
    const thread = await confessionThread(guild, config, confession, locale);
    if (!thread) {
      await prisma.confessionReply.delete({ where: { id: reply.id } });
      return { ok: false, reason: 'send_failed' };
    }
    if (thread.archived) await thread.setArchived(false);
    const sent = await thread.send(replyMessage(reply, mask, locale));
    await trackMessage(sent, prisma.confessionReply.update({ where: { id: reply.id }, data: { messageId: sent.id } }));
    await postJournalEntry(guild, config, locale, {
      target: { kind: 'r', id: reply.id },
      state: 'published',
      title: m.conf_log_reply_title({ number: confession.number, mask }, { locale }),
      content: reply.content,
      url: messageUrl(guild.id, thread.id, sent.id),
      authorId: config.showAuthor && draft.authorNotified ? authorId : null,
      sensitive: false,
    });
    if (confession.authorId !== authorId) await notifyAuthor(guild, confession, locale);
    return { ok: true, mask };
  } catch (err) {
    logger.warn('Confession', `Réponse impossible sur ${guild.id}`, err);
    const saved = await prisma.confessionReply.findUnique({ where: { id: reply.id }, select: { messageId: true } });
    if (saved?.messageId) return { ok: true, mask };
    await prisma.confessionReply.delete({ where: { id: reply.id } }).catch(() => undefined);
    return { ok: false, reason: 'send_failed' };
  }
}

type LoadedTarget =
  | { kind: 'c'; entry: Confession; confession: Confession }
  | { kind: 'r'; entry: ConfessionReply; confession: Confession };

export async function loadConfessionTarget(guildId: string, target: ConfessionTarget): Promise<LoadedTarget | null> {
  if (target.kind === 'c') {
    const confession = await prisma.confession.findFirst({ where: { id: target.id, guildId } });
    return confession && { kind: 'c', entry: confession, confession };
  }
  const found = await prisma.confessionReply.findFirst({ where: { id: target.id, guildId }, include: { confession: true } });
  return found && { kind: 'r', entry: found, confession: found.confession };
}

export async function findConfessionByNumber(guildId: string, number: number): Promise<ConfessionTarget | null> {
  const confession = await prisma.confession.findUnique({ where: { guildId_number: { guildId, number } }, select: { id: true } });
  return confession && { kind: 'c', id: confession.id };
}

function targetLabel(loaded: LoadedTarget, locale: BotLocale): string {
  const { number } = loaded.confession;
  return loaded.kind === 'c' ? m.conf_label_confession({ number }, { locale }) : m.conf_label_reply({ number }, { locale });
}

/** Révèle l'auteur au seul administrateur ; chaque révélation est gardée en base et notée dans le journal. */
export async function revealAuthor(
  guild: Guild,
  target: ConfessionTarget,
  revealedBy: string,
  reason: string | null,
): Promise<{ authorId: string; content: string } | null> {
  const loaded = await loadConfessionTarget(guild.id, target);
  if (!loaded) return null;
  const { confession, entry } = loaded;

  await prisma.confessionReveal.create({
    data: { guildId: guild.id, confessionId: confession.id, replyId: loaded.kind === 'r' ? entry.id : null, revealedBy, reason },
  });
  if (loaded.kind === 'c') {
    await prisma.confession.update({ where: { id: confession.id }, data: { revealedAt: new Date(), revealedBy } });
  }

  const [locale, config] = await Promise.all([resolveGuildLocale(guild.id, guild.preferredLocale), loadConfessionConfig(guild.id)]);
  const line = m.conf_log_revealed({ target: targetLabel(loaded, locale), staff: `<@${revealedBy}>` }, { locale });
  await postStaffLog(guild, config, reason ? `${line}\n> ${reason.replace(/\s+/g, ' ')}` : line);
  return { authorId: entry.authorId, content: entry.content };
}

export type RemovalOutcome = 'deleted' | 'message_kept' | 'not_found' | 'already_deleted';

/**
 * Retire le message Discord ; la ligne reste (contenu et auteur) pour garder la
 * trace. `message_kept` signale un message que le bot n'a pas pu supprimer.
 */
export async function removeConfessionTarget(guild: Guild, target: ConfessionTarget, deletedBy: string): Promise<RemovalOutcome> {
  const loaded = await loadConfessionTarget(guild.id, target);
  if (!loaded) return 'not_found';
  const { confession, entry } = loaded;
  if (entry.deletedAt) return 'already_deleted';

  const config = await loadConfessionConfig(guild.id);
  const data = { deletedAt: new Date(), deletedBy };
  // `messageId` relu à l'écriture : la publication a pu aboutir depuis la première lecture.
  const { messageId } = loaded.kind === 'c'
    ? await prisma.confession.update({ where: { id: entry.id }, data })
    : await prisma.confessionReply.update({ where: { id: entry.id }, data });

  // Les confessions antérieures au suivi du salon visent le salon actuel.
  const channelId = loaded.kind === 'c' ? confession.channelId ?? config.channelId : confession.messageId;
  const removed = !messageId || await removeMessage(guild, channelId, messageId);
  if (loaded.kind === 'c' && messageId) {
    const thread = await guild.channels.fetch(messageId).catch(() => null);
    if (thread?.isThread()) await thread.delete().catch((err) => logger.warn('Confession', `Fil non supprimé sur ${guild.id}`, err));
  }

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const label = targetLabel(loaded, locale);
  // Nommer l'auteur qui retire son propre texte reviendrait à le révéler.
  await postStaffLog(guild, config, deletedBy === entry.authorId
    ? m.conf_log_withdrawn({ target: label }, { locale })
    : m.conf_log_deleted({ target: label, staff: `<@${deletedBy}>` }, { locale }));
  return removed ? 'deleted' : 'message_kept';
}

async function removeMessage(guild: Guild, channelId: string | null, messageId: string): Promise<boolean> {
  if (!channelId) return false;
  try {
    const channel = await guild.channels.fetch(channelId);
    if (!channel?.isTextBased()) return false;
    if (channel.isThread() && channel.archived) await channel.setArchived(false).catch(() => undefined);
    await channel.messages.delete(messageId);
    return true;
  } catch (err) {
    return ALREADY_GONE.has((err as { code?: number }).code ?? 0);
  }
}

export async function setRepliesOpen(guild: Guild, confessionId: string, authorId: string, open: boolean): Promise<boolean> {
  const updated = await prisma.confession.updateMany({
    where: { id: confessionId, guildId: guild.id, authorId, deletedAt: null },
    data: { repliesOpen: open },
  });
  if (updated.count === 0) return false;

  const confession = await prisma.confession.findUniqueOrThrow({ where: { id: confessionId } });
  const channel = await fetchChannel(guild, confession.channelId ?? (await loadConfessionConfig(guild.id)).channelId);
  if (channel && confession.messageId) {
    const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
    await channel.messages.edit(confession.messageId, confessionMessage(confession, locale))
      .catch((err) => logger.warn('Confession', `Boutons non mis à jour sur ${guild.id}`, err));
  }
  return true;
}

export type ConfessionSettingsError = 'channel_unavailable' | 'log_unavailable' | 'log_not_private' | 'log_required';

export async function checkConfessionSettings(guild: Guild, config: ConfessionConfig): Promise<ConfessionSettingsError | null> {
  if (config.channelId && !(await fetchChannel(guild, config.channelId))) return 'channel_unavailable';
  if (!config.logChannelId) return config.reviewEnabled || config.showAuthor ? 'log_required' : null;
  const log = await fetchChannel(guild, config.logChannelId);
  if (!log) return 'log_unavailable';
  return isPrivateLogChannel(guild, log, config.channelId) ? null : 'log_not_private';
}

export async function saveConfessionConfig(guildId: string, config: ConfessionConfig): Promise<void> {
  await prisma.guild.update({
    where: { id: guildId },
    data: {
      funConfessionChannelId: config.channelId,
      funConfessionLogChannelId: config.logChannelId,
      funConfessionCooldownSeconds: config.cooldownSeconds,
      confessionReplyCooldownSeconds: config.replyCooldownSeconds,
      confessionShowAuthor: config.showAuthor,
      confessionReviewEnabled: config.reviewEnabled,
    },
  });
  await cache.invalidateGuild(guildId);
}
