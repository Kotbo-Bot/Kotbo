import {
  AttachmentBuilder,
  AuditLogEvent,
  EmbedBuilder,
  Events,
  Guild,
  StickerFormatType,
  type Client,
  type GuildBasedChannel,
  type GuildMember,
  type Message,
  type PartialMessage,
  type Role,
  type VoiceState,
  ChannelType,
} from 'discord.js';
import type { LogExecutor } from '../utils/logExecutor.js';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../utils/db.js';
import { upsertRetryingRace } from '../utils/upsertRetry.js';
import { logger } from '../utils/logger.js';
import { getLogSettings, isLogEventEnabled, isLogIgnoredChannel, sendLogEmbed } from '../utils/logDispatch.js';
import { activeTimeout } from './memberUpdateReading.js';
import { auditExecutor, awaitAuditEntry, pushAuditEntry, recentAuditEntries, type AuditEntry } from './auditFeed.js';
import { changedLinesBlock, fitsWhole, textAttachment } from '../utils/logDiff.js';
import { buildLogEntityRow, logRows } from '../services/moderation/logEntityCards.js';
import { queueAuditLog } from '../utils/auditLogger.js';
import { prendreIntentionVocale } from '../services/moderation/voiceIntentRegistry.js';
import { recordStaffActivity, syncStaffHierarchyMembership } from '../services/staff/staffManagementService.js';
import { resolveOnlineMembersCount } from '../services/core/presenceDetectionService.js';
import { isAnalyticsCollectionEnabled } from '../services/analytics/analyticsConsent.js';
import { syncGuildInvites, syncInvite, markInviteAsDeleted, recordInvitedMemberLeave } from '../services/analytics/inviteService.js';
import { applyInviteRulesOnJoin } from '../services/moderation/inviteControlService.js';
import { inheritSharedProfileFields } from '../services/progression/memberProfileSync.js';
import {
  buildMemberCaseActionRow,
  touchMemberJoin,
  touchMemberLeave,
  touchMemberMessageActivity,
  touchMemberProfileFromMember,
  touchMemberVoiceJoin,
  touchMemberVoiceLeave,
  touchSanctionTargetIdentity,
} from '../services/moderation/memberCaseService.js';
import * as dcDetectionService from '../services/moderation/dcDetectionService.js';
import { getKnownGuildNames, guildTagBadgeUrl } from '../services/core/serverTagService.js';
import { recordMemberIdentityChange } from '../services/moderation/memberHistoryService.js';
import { pronounsFromRoles } from '../api/shared/pronouns.js';
import { attribuerLot, creerRegroupeurLots, type ReleveAudit } from './voiceAuditAttribution.js';
import { plainMessage, resolveGuildLocale, type BotLocale, type PlainMessageKey } from '../utils/i18n.js';
import * as m from '../lib/paraglide/messages.js';

type MessageSnapshot = {
  guildId: string;
  channelId: string;
  authorId: string;
  authorTag: string;
  content: string;
  attachments: string[];
  /** De quoi recopier les pièces jointes si le message est supprimé. */
  files?: Array<{ name: string; url: string; size: number }>;
  stickers: StickerSnapshot[];
  createdAt: number;
};

/**
 * Un autocollant n'est ni du texte ni une piece jointe : sans lui, la
 * suppression d'un message qui n'en contient qu'un se journalise entierement
 * vide (issue #266).
 */
type StickerSnapshot = {
  name: string;
  url: string;
  /** Les autocollants Lottie servent du JSON, que Discord ne peut pas afficher. */
  renderable: boolean;
};

type VoiceSession = {
  joinedAt: number;
  channelId: string;
};


type InviteSnapshot = {
  code: string;
  uses: number;
  inviterId: string | null;
  inviterTag: string | null;
  /** Invitation créée par un bot (Kotbo compris) : elle ne désigne aucun parrain humain. */
  inviterIsBot: boolean;
  /** 0 = illimité. */
  maxUses: number;
  expiresAt: number | null;
  /** Supprimée côté Discord (InviteDelete) : sert encore à attribuer l'arrivée qui l'a épuisée. */
  goneAt?: number;
};

type MemberInviteUsage = {
  code: string;
  inviterId: string | null;
  inviterTag: string | null;
  joinedAt: number;
};

const messageSnapshotStore = new Map<string, MessageSnapshot>();
const voiceSessionStore = new Map<string, VoiceSession>();
const inviteUsageCache = new Map<string, Map<string, InviteSnapshot>>();
const EXHAUSTED_INVITE_WINDOW_MS = 15_000;
const memberInviteUsageCache = new Map<string, MemberInviteUsage>();

/**
 * Plafond commun de la mémoire des messages. Chaque serveur choisit sa durée
 * (1 à 24 h, `logMessageCacheHours`), vérifiée à la lecture ; ce plafond et la
 * taille maximale bornent la mémoire du processus quoi qu'il arrive.
 */
const MESSAGE_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
const MESSAGE_SNAPSHOT_MAX_SIZE = Number.parseInt(process.env.MESSAGE_SNAPSHOT_MAX_SIZE ?? '30000', 10);
const AUDIT_LOOKBACK_MS = 12_000;
/** Taille maximale recopiée par log (limite d'envoi d'un bot sur un serveur sans boost). */
const ATTACHMENT_COPY_MAX_BYTES = 10 * 1024 * 1024;
const ATTACHMENT_COPY_MAX_FILES = 4;
const MAX_BULK_AUTHOR_PREVIEW = 8;
// Un champ d'embed s'arrête à 1024 caractères et une mention de rôle en compte
// jusqu'à 24 : au-delà de ce nombre, les deux listes ne tiendraient plus.
const MAX_ROLE_MENTIONS_PREVIEW = 15;
const advancedLogsRegisteredClients = new WeakSet<Client>();

function getDateKey(date = new Date()): string {
  // Use UTC to be consistent with dashboard analytics which uses .toISOString().split('T')[0]
  return date.toISOString().split('T')[0];
}



async function incrementGuildDailyJoin(guildId: string): Promise<void> {
  if (!(await isAnalyticsCollectionEnabled(guildId))) return;
  const dateKey = getDateKey();
  await prisma.guildDailyStat.upsert({
    where: { guildId_dateKey: { guildId, dateKey } },
    create: { guildId, dateKey, membersJoined: 1 },
    update: { membersJoined: { increment: 1 } },
  }).catch((error) => {
    logger.debug('Analytics', `Guild daily stat join error: ${String(error)}`);
  });
}

async function incrementGuildDailyLeave(guildId: string): Promise<void> {
  if (!(await isAnalyticsCollectionEnabled(guildId))) return;
  const dateKey = getDateKey();
  await prisma.guildDailyStat.upsert({
    where: { guildId_dateKey: { guildId, dateKey } },
    create: { guildId, dateKey, membersLeft: 1 },
    update: { membersLeft: { increment: 1 } },
  }).catch((error) => {
    logger.debug('Analytics', `Guild daily stat leave error: ${String(error)}`);
  });
}

async function persistMemberInvite(guildId: string, userId: string, invite: InviteSnapshot | null): Promise<void> {
  await prisma.memberInvite.create({
    data: {
      guildId,
      userId,
      inviteCode: invite?.code ?? null,
      inviterId: invite?.inviterId ?? null,
      inviterTag: invite?.inviterTag ?? null,
    },
  }).catch((error) => {
    logger.debug('Analytics', `Member invite persist error: ${String(error)}`);
  });
}

async function incrementGuildHourlyStat(guildId: string, type: 'voice' | 'join' | 'leave' | 'reaction' | 'thread', value = 1): Promise<void> {
  if (!(await isAnalyticsCollectionEnabled(guildId))) return;
  const now = new Date();
  const dateKey = getDateKey(now);
  const hour = now.getUTCHours();

  await prisma.guildHourlyStat.upsert({
    where: { guildId_dateKey_hour: { guildId, dateKey, hour } },
    update: {
      voiceMinutes: type === 'voice' ? { increment: value } : undefined,
      joinsCount: type === 'join' ? { increment: value } : undefined,
      leavesCount: type === 'leave' ? { increment: value } : undefined,
      reactionsCount: type === 'reaction' ? { increment: value } : undefined,
      threadsCount: type === 'thread' ? { increment: value } : undefined,
    },
    create: {
      guildId,
      dateKey,
      hour,
      messagesCount: 0,
      voiceMinutes: type === 'voice' ? value : 0,
      joinsCount: type === 'join' ? value : 0,
      leavesCount: type === 'leave' ? value : 0,
      reactionsCount: type === 'reaction' ? value : 0,
      threadsCount: type === 'thread' ? value : 0,
      activeMembers: 0,
    },
  }).catch((error) => {
    logger.debug('Analytics', `Guild hourly stat error: ${String(error)}`);
  });
}


type PresenceBreakdown = {
  online: number;
  idle: number;
  dnd: number;
  bots: number;
};

/**
 * Au-dela de ce nombre de membres en cache, on n'inspecte qu'un membre sur N
 * et on extrapole. Desactive par defaut (0) : le balayage ci-dessous n'alloue
 * plus rien, et echantillonner degraderait les compteurs de presence des plus
 * gros serveurs — ceux dont les graphiques sont justement les plus regardes.
 */
const PRESENCE_SAMPLE_THRESHOLD =
  Number.parseInt(process.env.ANALYTICS_PRESENCE_SAMPLE_THRESHOLD ?? '0', 10) || 0;

/**
 * Quatre `.filter()` successifs allouaient quatre Collections de la taille du
 * cache pour n'en retenir que la taille. Un seul passage avec des compteurs
 * donne les memes chiffres sans allocation.
 */
function collectPresenceBreakdown(guild: Guild): PresenceBreakdown {
  const members = guild.members.cache;
  const stride = PRESENCE_SAMPLE_THRESHOLD > 0 && members.size > PRESENCE_SAMPLE_THRESHOLD
    ? Math.ceil(members.size / PRESENCE_SAMPLE_THRESHOLD)
    : 1;

  let online = 0;
  let idle = 0;
  let dnd = 0;
  let bots = 0;
  let scanned = 0;
  let index = 0;

  for (const member of members.values()) {
    if (index++ % stride !== 0) continue;
    scanned++;

    if (member.user.bot) bots++;

    const status = member.presence?.status;
    if (!status || status === 'offline') continue;
    online++;
    if (status === 'idle') idle++;
    else if (status === 'dnd') dnd++;
  }

  if (stride === 1) return { online, idle, dnd, bots };

  const factor = members.size / Math.max(scanned, 1);
  return {
    online: Math.round(online * factor),
    idle: Math.round(idle * factor),
    dnd: Math.round(dnd * factor),
    bots: Math.round(bots * factor),
  };
}

export async function runActivitySnapshot(client: Client): Promise<void> {
  const now = new Date();
  const dateKey = getDateKey(now);
  const hour = now.getUTCHours();

  const guilds = [...client.guilds.cache.values()];
  if (guilds.length === 0) return;

  // Smoothing over 9 minutes (540,000 ms) to keep a buffer for the next 10min cycle
  const totalSmoothingMs = 9 * 60 * 1000;
  const intervalMs = Math.floor(totalSmoothingMs / guilds.length);

  logger.info('Analytics', `Starting smoothed activity snapshot for ${guilds.length} guilds (interval: ${intervalMs}ms)`);

  for (const guild of guilds) {
    try {
      await processSingleGuildSnapshot(guild, dateKey, hour);
    } catch (error) {
      logger.debug('Analytics', `Activity snapshot error for guild ${guild.id}: ${String(error)}`);
    }

    if (guilds.length > 1) {
      await new Promise(resolve => setTimeout(resolve, intervalMs));
    }
  }
}

async function processSingleGuildSnapshot(guild: Guild, dateKey: string, hour: number): Promise<void> {
  try {
    // Ensure the guild exists in our database before recording stats
    await upsertRetryingRace(() => prisma.guild.upsert({
      where: { id: guild.id },
      update: {},
      create: { id: guild.id }
    }));
    if (!(await isAnalyticsCollectionEnabled(guild.id))) return;

    // 1. Gather counts
    const totalMembers = guild.memberCount;

    // Attempt to get more accurate counts via fetch if the cache seems incomplete
    // GuildPresences intent should keep cache updated, but for large guilds or on startup it might be off.
    const breakdown = collectPresenceBreakdown(guild);
    let onlineMembers = breakdown.online;
    const voiceMembers = guild.voiceStates.cache.size;

    // If we have 0 online members in cache but the guild has many members, something is likely wrong with the cache
    onlineMembers = await resolveOnlineMembersCount({
      totalMembers,
      onlineMembersFromCache: onlineMembers,
      fetchApproximatePresenceCount: async () => {
        try {
          const fetchedGuild = await guild.client.guilds.fetch({ guild: guild.id, withCounts: true, force: true });
          return fetchedGuild.approximatePresenceCount;
        } catch (e) {
          logger.debug('Analytics', `Failed to fetch approximate counts for ${guild.id}: ${String(e)}`);
          return null;
        }
      },
    });

    const idleMembers = breakdown.idle;
    const dndMembers = breakdown.dnd;
    const offlineMembers = totalMembers - onlineMembers;

    const totalBots = breakdown.bots;
    const totalHumans = totalMembers - totalBots;

    logger.info('Analytics', `Snapshot [${guild.name}]: ${onlineMembers} online (cache: ${guild.members.cache.size}/${totalMembers}), ${voiceMembers} vocal`);

    // Calculate active members for today (people who sent messages or were in voice).
    // Les deux comptages parcourent le meme index (guildId, dateKey) : un
    // FILTER les ramene a un seul aller-retour et un seul parcours.
    const [activity] = await prisma.$queryRaw<Array<{ active: bigint; activeVoice: bigint }>>`
      SELECT COUNT(*) AS active,
             COUNT(*) FILTER (WHERE "voiceMinutes" > 0) AS "activeVoice"
      FROM member_daily_stats
      WHERE "guildId" = ${guild.id} AND "dateKey" = ${dateKey}
        AND ("messagesCount" > 0 OR "voiceMinutes" > 0)
    `;
    const activeMembersCount = Number(activity?.active ?? 0);
    const activeVoiceMembersCount = Number(activity?.activeVoice ?? 0);

    // 2. Update Daily Stats (for overview charts and peaks)
    await prisma.guildDailyStat.upsert({
      where: { guildId_dateKey: { guildId: guild.id, dateKey } },
      create: {
        guildId: guild.id,
        dateKey,
        totalMembers,
        onlineMembers,
        idleMembers,
        dndMembers,
        offlineMembers,
        totalBots,
        totalHumans,
        activeMembers: activeMembersCount,
        activeVoiceMembers: activeVoiceMembersCount,
        peakOnline: onlineMembers,
        peakVoice: voiceMembers,
      },
      update: {
        totalMembers,
        onlineMembers,
        idleMembers,
        dndMembers,
        offlineMembers,
        totalBots,
        totalHumans,
        activeMembers: activeMembersCount,
        activeVoiceMembers: activeVoiceMembersCount,
      },
    });

    // Update peaks using GREATEST to ensure we keep the highest value seen today
    await prisma.$executeRawUnsafe(
      `UPDATE guild_daily_stats SET "peakOnline" = GREATEST("peakOnline", $1), "peakVoice" = GREATEST("peakVoice", $2) WHERE "guildId" = $3 AND "dateKey" = $4`,
      onlineMembers, voiceMembers, guild.id, dateKey
    );

    // 3. Update Hourly Stats (specifically for the heatmap)
    await prisma.guildHourlyStat.upsert({
      where: { guildId_dateKey_hour: { guildId: guild.id, dateKey, hour } },
      update: {
        onlineMembers,
        voiceMembers,
      },
      create: {
        guildId: guild.id,
        dateKey,
        hour,
        onlineMembers,
        voiceMembers,
        activeMembers: onlineMembers,
      },
    });

    // Update activeMembers (peak within the hour) using GREATEST
    await prisma.$executeRawUnsafe(
      `UPDATE guild_hourly_stats SET "activeMembers" = GREATEST("activeMembers", $1) WHERE "guildId" = $2 AND "dateKey" = $3 AND "hour" = $4`,
      onlineMembers, guild.id, dateKey, hour
    );

  } catch (error) {
    logger.debug('Analytics', `Activity snapshot error for guild ${guild.id}: ${String(error)}`);
  }
}



// 📊 Per-member daily stats
// 📊 Per-member daily stats (handled by queueMemberDailyMessage and flushMemberDailyMessages)




function truncate(value: string, max = 1000): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

function formatUser(id: string, tag: string): string {
  return `${tag} (<@${id}>)`;
}

function parseTimestamp(value: string | number | Date | null): number | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isNaN(time) ? null : time;
}

function safeTag(member: { user?: { tag?: string; username?: string } } | null, id: string, locale: BotLocale): string {
  return member?.user?.tag ?? member?.user?.username ?? m.y5_advancedLogs_user_fallback({ id: id }, { locale });
}

function formatDurationUntil(untilTimestamp: number | null, locale: BotLocale): string {
  if (!untilTimestamp) return m.y5_advancedLogs_no_duration({}, { locale });
  return `<t:${Math.floor(untilTimestamp / 1000)}:F> (<t:${Math.floor(untilTimestamp / 1000)}:R>)`;
}

function formatChannelName(channel: GuildBasedChannel): string {
  return `<#${channel.id}> (${channel.name})`;
}

function isGuildNamedChannel(channel: unknown): channel is GuildBasedChannel {
  if (!channel || typeof channel !== 'object') return false;
  const candidate = channel as { guild?: unknown; name?: unknown };
  return !!candidate.guild && typeof candidate.name === 'string';
}

function isFullGuild(guild: unknown): guild is Guild {
  return guild instanceof Guild;
}

function voiceSessionKey(guildId: string, userId: string): string {
  return `${guildId}:${userId}`;
}

function memberInviteKey(guildId: string, userId: string): string {
  return `${guildId}:${userId}`;
}

function formatDurationMs(value: number): string {
  const totalSeconds = Math.max(0, Math.floor(value / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`;
  }

  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }

  return `${seconds}s`;
}

/**
 * Range un message en fin de mémoire. La `Map` garde l'ordre d'insertion et
 * chaque écriture repasse en dernier : les plus anciens sont toujours en tête.
 * Le ménage s'arrête au premier message encore valide, au lieu de parcourir
 * (et trier) toute la mémoire à chaque message reçu.
 */
function rememberMessage(messageId: string, snapshot: MessageSnapshot): void {
  messageSnapshotStore.delete(messageId);
  messageSnapshotStore.set(messageId, snapshot);
  const now = Date.now();
  for (const [id, entry] of messageSnapshotStore) {
    if (messageSnapshotStore.size <= MESSAGE_SNAPSHOT_MAX_SIZE && now - entry.createdAt <= MESSAGE_SNAPSHOT_TTL_MS) break;
    messageSnapshotStore.delete(id);
  }
}

/**
 * Message gardé en mémoire, sinon dans le cache de discord.js. `null` passé la
 * durée choisie par le serveur, quel que soit celui des deux qui l'a encore.
 */
async function recallMessage(message: Message | PartialMessage, guildId: string): Promise<MessageSnapshot | null> {
  const snapshot = messageSnapshotStore.get(message.id);
  const { messageCacheHours } = await getLogSettings(guildId);
  if (Date.now() - (snapshot?.createdAt ?? message.createdTimestamp) > messageCacheHours * 3_600_000) {
    messageSnapshotStore.delete(message.id);
    return null;
  }
  return snapshot ?? snapshotFromMessage(message);
}

async function recordMessageAudit(message: Message | PartialMessage): Promise<void> {
  if (!message.guildId || !message.author || message.author.bot) return;
  // Sans ce filtre, le contenu des messages d'un salon exclu continuerait
  // d'arriver dans le journal du dashboard.
  if (message.guild && await isLogIgnoredChannel(message.guild, [message.channelId])) return;

  queueAuditLog({
    guildId: message.guildId,
    channelId: message.channelId,
    user: formatUser(message.author.id, message.author.tag ?? message.author.username ?? `Utilisateur ${message.author.id}`),
    action: 'Message envoyé',
    context: message.guild?.name ?? `Serveur ${message.guildId}`,
    module: 'Messages',
    eventType: 'Discord',
    details: truncate([
      `ID: ${message.id}`,
      `Contenu: ${message.content?.trim() || '_vide_'}`,
      message.mentions.repliedUser ? `Réponse à: <@${message.mentions.repliedUser.id}>` : null,
      message.attachments.size > 0 ? `Pièces jointes: ${[...message.attachments.values()].slice(0, 5).map((a) => a.url).join(' | ')}` : null,
    ].filter(Boolean).join(' | '), 900),
  });
}

async function fetchGuildInviteSnapshot(guild: Guild): Promise<Map<string, InviteSnapshot> | null> {
  const invites = await guild.invites.fetch().catch(() => null);
  if (!invites) return null;

  const snapshot = new Map<string, InviteSnapshot>();
  for (const invite of invites.values()) {
    snapshot.set(invite.code, {
      code: invite.code,
      uses: invite.uses ?? 0,
      inviterId: invite.inviter?.id ?? null,
      inviterTag: invite.inviter?.tag ?? invite.inviter?.username ?? null,
      inviterIsBot: invite.inviter?.bot ?? false,
      maxUses: invite.maxUses ?? 0,
      expiresAt: invite.expiresTimestamp ?? null,
    });
  }
  return snapshot;
}

async function refreshGuildInviteCache(guild: Guild): Promise<void> {
  const snapshot = await fetchGuildInviteSnapshot(guild);
  if (!snapshot) return;
  inviteUsageCache.set(guild.id, snapshot);
}

async function resolveUsedInviteOnJoin(guild: Guild): Promise<InviteSnapshot | null> {
  const previous = inviteUsageCache.get(guild.id) ?? new Map<string, InviteSnapshot>();
  const current = await fetchGuildInviteSnapshot(guild);
  if (!current) return null;

  let usedInvite: InviteSnapshot | null = null;

  for (const [code, currentInvite] of current.entries()) {
    const previousUses = previous.get(code)?.uses ?? 0;
    if (currentInvite.uses > previousUses) {
      usedInvite = currentInvite;
      break;
    }
  }

  // Une invitation épuisée par cette arrivée disparaît de la liste Discord :
  // c'est celle à qui il ne manquait qu'un usage. Plusieurs candidates = on ne
  // devine pas (une invitation réservée expulserait la mauvaise personne).
  if (!usedInvite) {
    const now = Date.now();
    const exhausted = [...previous.values()].filter((invite) =>
      !current.has(invite.code)
      && invite.maxUses > 0
      && invite.uses + 1 >= invite.maxUses
      && (invite.expiresAt === null || invite.expiresAt > now)
      && (invite.goneAt === undefined || now - invite.goneAt < EXHAUSTED_INVITE_WINDOW_MS));
    if (exhausted.length === 1) usedInvite = { ...exhausted[0]!, uses: exhausted[0]!.uses + 1 };
  }

  inviteUsageCache.set(guild.id, current);
  return usedInvite;
}

function formatInviteCreator(invite: { inviterId: string | null; inviterTag: string | null }, locale: BotLocale): string {
  if (!invite.inviterId) return m.y5_advancedLogs_unknown({}, { locale });
  const tag = invite.inviterTag ?? m.y5_advancedLogs_user_fallback({ id: invite.inviterId }, { locale });
  return `${tag} (<@${invite.inviterId}>)`;
}

async function resolveUserTag(client: Client, userId: string, locale: BotLocale): Promise<string> {
  const user = await client.users.fetch(userId).catch(() => null);
  return user?.tag ?? user?.username ?? m.y5_advancedLogs_user_fallback({ id: userId }, { locale });
}

function snapshotStickers(message: Message | PartialMessage): StickerSnapshot[] {
  return [...(message.stickers?.values() ?? [])].map((sticker) => ({
    name: sticker.name,
    url: sticker.url,
    renderable: sticker.format !== StickerFormatType.Lottie,
  }));
}

function snapshotAttachments(message: Message | PartialMessage): Pick<MessageSnapshot, 'attachments' | 'files'> {
  const all = [...message.attachments.values()];
  return {
    attachments: all.map((attachment) => attachment.url),
    files: all.map((attachment) => ({ name: attachment.name, url: attachment.proxyURL || attachment.url, size: attachment.size })),
  };
}

function snapshotFromMessage(message: Message | PartialMessage): MessageSnapshot | null {
  if (!message.guildId || !message.channelId || !message.author) return null;

  return {
    guildId: message.guildId,
    channelId: message.channelId,
    authorId: message.author.id,
    authorTag: message.author.tag,
    content: message.content ?? '',
    ...snapshotAttachments(message),
    stickers: snapshotStickers(message),
    createdAt: Date.now(),
  };
}

function shouldIgnoreMessage(message: Message | PartialMessage): boolean {
  return !message.guildId || !!message.author?.bot;
}

/**
 * Auteur d'une action que l'evenement Discord ne nomme pas.
 *
 * `ChannelCreate`, `GuildRoleUpdate` & co. ne portent pas d'auteur : seul le
 * journal d'audit le sait. On ne regarde que les entrees recentes (meme fenetre
 * que pour les suppressions de messages) : au-dela, ce serait une action
 * anterieure qu'on attribuerait a tort a l'evenement du moment.
 *
 * Rend un nom lisible, pas une mention : la valeur alimente le pied de page des
 * embeds, ou Discord n'en resout aucune.
 */
async function resolveAuditEntry(
  guild: Guild,
  type: AuditLogEvent,
  targetId?: string | null,
  where?: (entry: AuditEntry) => boolean,
): Promise<{ tag: string; id: string; reason: string | null } | null> {
  // Lu dans le flux de la passerelle (voir `auditFeed.ts`) : aucun appel à
  // l'API. Journal d'audit fermé (permission « Voir les logs du serveur »
  // absente) : le log part sans auteur plutôt que d'en inventer un.
  return auditExecutor(await awaitAuditEntry(guild, type, { targetId, where }));
}

/** Auteur d'une action de salon, de rôle ou de membre, sans la raison. */
function resolveAuditExecutorName(guild: Guild, type: AuditLogEvent, targetId?: string | null) {
  return resolveAuditEntry(guild, type, targetId);
}

type TypeAuditVocal = AuditLogEvent.MemberMove | AuditLogEvent.MemberDisconnect;
type DemandeAuditVocale = { guild: Guild; type: TypeAuditVocal; salonId: string | null; botId: string | undefined };

const relevesAuditVocal = new Map<string, ReleveAudit>();

/**
 * Une seule lecture du journal d'audit par rafale d'événements, une fois le
 * calme revenu : Discord écrit l'entrée un peu après l'événement vocal, et des
 * événements jugés séparément se prendraient les hausses des uns des autres.
 */
const lireAuteursAuditVocal = creerRegroupeurLots<DemandeAuditVocale, string | null>(async (cle, demandes) => {
  const { guild, type, botId } = demandes[0];
  const audit = await guild.fetchAuditLogs({ type, limit: 10 }).catch(() => null);
  if (!audit) {
    // Les hausses de ce lot ne seront jamais lues : pas de relevé périmé.
    relevesAuditVocal.delete(cle);
    return demandes.map(() => null);
  }
  const entrees = [...audit.entries.values()].map((e) => {
    const extra = e.extra as { count?: number; channel?: { id: string } } | null;
    return { id: e.id, createdTimestamp: e.createdTimestamp, executorId: e.executorId, count: extra?.count ?? 1, channelId: extra?.channel?.id ?? null };
  });
  const { auteurs, releve } = attribuerLot(entrees, relevesAuditVocal.get(cle), demandes.map((d) => d.salonId), botId, Date.now(), AUDIT_LOOKBACK_MS);
  relevesAuditVocal.set(cle, releve);
  return auteurs;
}, { calmeMs: 3_000, plafondMs: 10_000 });

/**
 * Champ « Déplacé par » / « Déconnecté par » et nom du pied de page, d'après le
 * journal d'audit (`salonId` = salon d'arrivée d'un déplacement). `null` quand
 * rien ne désigne un modérateur. Aucune lecture si ce log est désactivé.
 */
async function auteurAuditVocal(
  client: Client,
  guild: Guild,
  type: TypeAuditVocal,
  salonId: string | null,
  eventType: 'voice_leave' | 'voice_move',
): Promise<{ valeur: string; nom: string } | null> {
  const cle = `${guild.id}:${type}`;
  if (!(await isLogEventEnabled(guild.id, eventType))) {
    // Log coupé : les hausses à venir ne seront pas lues, le relevé périmerait.
    relevesAuditVocal.delete(cle);
    return null;
  }
  const auteurId = await lireAuteursAuditVocal(cle, { guild, type, salonId, botId: client.user?.id });
  if (!auteurId) return null;
  const tag = await resolveUserTag(client, auteurId, await resolveGuildLocale(guild.id, guild.preferredLocale));
  return { valeur: formatUser(auteurId, tag), nom: tag };
}


/**
 * Qui a supprime le message : `display` pour le champ de l'embed (mention
 * cliquable), `name` pour le pied de page, ou Discord ne resout aucune mention.
 */
type LogActor = { display: string; name: string | null; id: string | null; reason?: string | null };

async function resolveMessageDeleteActor(
  guild: Guild,
  message: Message | PartialMessage,
  snapshot: MessageSnapshot | null,
  locale: BotLocale,
): Promise<LogActor> {
  const authorId = snapshot?.authorId ?? message.author?.id;
  const authorTag = snapshot?.authorTag ?? message.author?.tag;

  if (!authorId || !authorTag) {
    return { display: m.y5_advancedLogs_unknown({}, { locale }), name: null, id: null };
  }

  // Aucune entree d'audit : personne d'autre que l'auteur n'a touche au message.
  const selfDelete: LogActor = { display: formatUser(authorId, authorTag), name: authorTag, id: authorId };
  const channelId = snapshot?.channelId ?? message.channelId;
  const sameChannel = (entry: AuditEntry) => {
    const extraChannelId = (entry.extra as { channel?: { id?: string } } | null)?.channel?.id;
    return !extraChannelId || extraChannelId === channelId;
  };
  const actorOf = (entry: AuditEntry): LogActor => {
    const executor = auditExecutor(entry);
    return executor ? { display: formatUser(executor.id, executor.tag), name: executor.tag, id: executor.id, reason: executor.reason } : selfDelete;
  };

  // 1. Une nouvelle entrée arrive par la passerelle : un modérateur vient de
  // supprimer. Une entrée déjà attribuée ne compte plus.
  const fresh = await awaitAuditEntry(guild, AuditLogEvent.MessageDelete, {
    targetId: authorId,
    where: (entry) => sameChannel(entry) && !attributedDeleteCounts.has(entry.id),
    timeoutMs: 1_500,
  });
  if (fresh) {
    rememberDeleteCount(fresh.id, deleteCountOf(fresh));
    return actorOf(fresh);
  }

  // 2. Discord fusionne les suppressions répétées du même modérateur sur le
  // même auteur : il incrémente l'entrée existante sans en créer de nouvelle.
  // Sans entrée récente pour cet auteur, c'est l'auteur lui-même : aucun appel.
  const candidates = recentAuditEntries(guild.id, AuditLogEvent.MessageDelete).filter((entry) => entry.targetId === authorId && sameChannel(entry));
  if (candidates.length === 0) return selfDelete;

  const audit = await guild.fetchAuditLogs({ type: AuditLogEvent.MessageDelete, limit: 10 }).catch(() => null);
  if (!audit) return selfDelete;
  for (const candidate of candidates) {
    const current = audit.entries.get(candidate.id);
    if (!current) continue;
    const count = deleteCountOf(current);
    const known = attributedDeleteCounts.get(candidate.id) ?? deleteCountOf(candidate);
    if (count > known) {
      rememberDeleteCount(candidate.id, count);
      return actorOf(current);
    }
  }
  return selfDelete;
}

/** Compteur de suppressions d'une entrée déjà attribué à un log. */
const attributedDeleteCounts = new Map<string, number>();

function deleteCountOf(entry: AuditEntry): number {
  return (entry.extra as { count?: number } | null)?.count ?? 1;
}

function rememberDeleteCount(entryId: string, count: number): void {
  attributedDeleteCounts.delete(entryId);
  attributedDeleteCounts.set(entryId, count);
  if (attributedDeleteCounts.size > 1_000) {
    const oldest = attributedDeleteCounts.keys().next().value;
    if (oldest) attributedDeleteCounts.delete(oldest);
  }
}

/** Auteur d'un log tiré d'un `LogActor` : identifiant compris quand il est connu. */
function logActor(actor: LogActor): LogExecutor {
  if (!actor.name) return null;
  return actor.id ? { tag: actor.name, id: actor.id, reason: actor.reason } : actor.name;
}

async function resolveBulkDeleteActor(
  guild: Guild,
  channelId: string,
  deletedCount: number,
  locale: BotLocale,
): Promise<LogActor> {
  // La cible d'une suppression en masse est le salon.
  const executor = await resolveAuditEntry(guild, AuditLogEvent.MessageBulkDelete, channelId, (entry) => {
    const extraCount = (entry.extra as { count?: number } | null)?.count;
    return typeof extraCount !== 'number' || extraCount === deletedCount;
  });
  if (!executor) return { display: m.y5_advancedLogs_unknown({}, { locale }), name: null, id: null };
  return { display: formatUser(executor.id, executor.tag), name: executor.tag, id: executor.id, reason: executor.reason };
}

function buildBulkDeleteEmbed(
  channelId: string,
  deletedCount: number,
  deletedBy: string,
  authorPreview: string,
  o: { locale: BotLocale },
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0xbc4749)
    .setTitle(m.y5_advancedLogs_bulk_title({}, o))
    .addFields(
      { name: m.y5_advancedLogs_channel({}, o), value: `<#${channelId}>`, inline: true },
      { name: m.y5_advancedLogs_deleted_count({}, o), value: `${deletedCount}`, inline: true },
      { name: m.y5_advancedLogs_deleted_by({}, o), value: deletedBy, inline: true },
      { name: m.y5_advancedLogs_estimated_authors({}, o), value: authorPreview, inline: false },
    )
    .setTimestamp();
}

function buildMessageDeleteEmbed(
  snapshot: MessageSnapshot,
  deletedBy: string,
  o: { locale: BotLocale },
): EmbedBuilder {
  const content = snapshot.content.trim().length > 0 ? truncate(snapshot.content, 1000) : m.y5_advancedLogs_no_text({}, o);
  const attachments = snapshot.attachments.length > 0
    ? truncate(snapshot.attachments.slice(0, 5).map((url) => `• ${url}`).join('\n'), 1000)
    : m.y5_advancedLogs_no_attachment({}, o);

  const embed = new EmbedBuilder()
    .setColor(0xe63946)
    .setTitle(m.y5_advancedLogs_delete_title({}, o))
    .addFields(
      { name: m.y5_advancedLogs_channel({}, o), value: `<#${snapshot.channelId}>`, inline: true },
      { name: m.y5_advancedLogs_author({}, o), value: formatUser(snapshot.authorId, snapshot.authorTag), inline: true },
      { name: m.y5_advancedLogs_deleted_by({}, o), value: deletedBy, inline: true },
      { name: m.y5_advancedLogs_content({}, o), value: content, inline: false },
      { name: m.y5_advancedLogs_attachments({}, o), value: attachments, inline: false },
    )
    .setTimestamp();

  // Le champ n'apparait que s'il y a lieu : un message sur mille porte un
  // autocollant, l'afficher vide a chaque suppression alourdirait le log.
  const stickers = snapshot.stickers ?? [];
  if (stickers.length > 0) {
    embed.addFields({
      name: stickers.length > 1 ? m.y5_advancedLogs_stickers({}, o) : m.y5_advancedLogs_sticker({}, o),
      value: stickers.slice(0, 5).map((sticker) => `• [${sticker.name}](${sticker.url})`).join('\n'),
      inline: false,
    });

    // Un message ne peut porter qu'un autocollant, mais on reste tolerant.
    // Les Lottie servent du JSON : Discord ne saurait pas les afficher.
    const preview = stickers.find((sticker) => sticker.renderable);
    if (preview) embed.setThumbnail(preview.url);
  }

  return embed;
}

function buildMessageEditEmbed(
  beforeContent: string,
  afterContent: string,
  channelId: string,
  authorId: string,
  authorTag: string,
  o: { locale: BotLocale },
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(0xf4a261)
    .setTitle(m.y5_advancedLogs_edit_title({}, o))
    .addFields(
      { name: m.y5_advancedLogs_channel({}, o), value: `<#${channelId}>`, inline: true },
      { name: m.y5_advancedLogs_author({}, o), value: formatUser(authorId, authorTag), inline: true },
    )
    .setTimestamp();

  // Long message : seulement les lignes changées ; le texte complet suit en `.txt`.
  if (!fitsWhole(beforeContent, afterContent)) {
    return embed.addFields({ name: m.y5_advancedLogs_changed_lines({}, o), value: changedLinesBlock(beforeContent, afterContent, 1024, o.locale), inline: false });
  }

  const before = beforeContent.trim().length > 0 ? truncate(beforeContent, 900) : m.y5_advancedLogs_no_text({}, o);
  const after = afterContent.trim().length > 0 ? truncate(afterContent, 900) : m.y5_advancedLogs_no_text({}, o);
  return embed.addFields(
    { name: m.y5_advancedLogs_before({}, o), value: before, inline: false },
    { name: m.y5_advancedLogs_after({}, o), value: after, inline: false },
  );
}

/**
 * Pièces jointes d'un message supprimé, retéléchargées pour le log. Discord
 * efface le fichier avec le message, mais le relais média le sert encore
 * quelques instants : au mieux, sans bloquer le log si c'est trop tard.
 */
async function copyDeletedAttachments(snapshot: MessageSnapshot): Promise<AttachmentBuilder[]> {
  const copies: AttachmentBuilder[] = [];
  let total = 0;
  for (const file of (snapshot.files ?? []).slice(0, ATTACHMENT_COPY_MAX_FILES)) {
    if (total + file.size > ATTACHMENT_COPY_MAX_BYTES) continue;
    const response = await fetch(file.url, { signal: AbortSignal.timeout(5_000) }).catch(() => null);
    if (!response?.ok) continue;
    const data = Buffer.from(await response.arrayBuffer());
    total += data.length;
    copies.push(new AttachmentBuilder(data, { name: file.name }));
  }
  return copies;
}

function buildVoiceEmbed(
  actionTitle: string,
  member: GuildMember | null,
  userId: string,
  fields: Array<{ name: string; value: string; inline?: boolean }>,
  o: { locale: BotLocale },
): EmbedBuilder {
  const userTag = member?.user.tag ?? m.y5_advancedLogs_user_fallback({ id: userId }, o);

  return new EmbedBuilder()
    .setColor(0x457b9d)
    .setTitle(actionTitle)
    .setDescription(formatUser(userId, userTag))
    .addFields(fields)
    .setTimestamp();
}

function buildMemberEmbed(
  title: string,
  color: number,
  member: { id: string; user: { tag: string; createdTimestamp: number }; guild: Guild },
  o: { locale: BotLocale },
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(formatUser(member.id, member.user.tag))
    .addFields(
      { name: m.y5_advancedLogs_account_created({}, o), value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>`, inline: true },
      { name: m.y5_advancedLogs_member({}, o), value: `${member.guild.memberCount}`, inline: true },
    )
    .setTimestamp();
}

const CHANNEL_TYPE_KEYS: Partial<Record<ChannelType, PlainMessageKey>> = {
  [ChannelType.GuildText]: 'y5_advancedLogs_type_text',
  [ChannelType.GuildVoice]: 'y5_advancedLogs_type_voice',
  [ChannelType.GuildCategory]: 'y5_advancedLogs_category',
  [ChannelType.GuildAnnouncement]: 'y5_advancedLogs_type_announcement',
  [ChannelType.GuildStageVoice]: 'y5_advancedLogs_type_stage',
  [ChannelType.GuildForum]: 'y5_advancedLogs_type_forum',
  [ChannelType.GuildMedia]: 'y5_advancedLogs_type_media',
};

function channelTypeLine(type: ChannelType, o: { locale: BotLocale }): string {
  const typeKey = CHANNEL_TYPE_KEYS[type];
  return m.y5_advancedLogs_type_line({ type: typeKey ? plainMessage(typeKey)({}, o) : String(type) }, o);
}

const CHANNEL_TITLE_KEYS = {
  created: ['y5_advancedLogs_category_created', 'y5_advancedLogs_channel_created'],
  deleted: ['y5_advancedLogs_category_deleted', 'y5_advancedLogs_channel_deleted'],
  updated: ['y5_advancedLogs_category_updated', 'y5_advancedLogs_channel_updated'],
} as const satisfies Record<string, readonly PlainMessageKey[]>;

function buildChannelEventEmbed(icon: string, action: 'created' | 'deleted' | 'updated', color: number, channel: GuildBasedChannel, details: string, o: { locale: BotLocale }): EmbedBuilder {
  // Une catégorie n'est pas un salon, et sa mention `<#id>` ne mène nulle part.
  const isCategory = channel.type === ChannelType.GuildCategory;
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(`${icon} ${plainMessage(CHANNEL_TITLE_KEYS[action][isCategory ? 0 : 1])({}, o)}`)
    .addFields(
      { name: isCategory ? m.y5_advancedLogs_category({}, o) : m.y5_advancedLogs_channel({}, o), value: isCategory ? channel.name : formatChannelName(channel), inline: false },
      // EmbedBuilder lève une exception au-delà de 1024 caractères.
      { name: m.y5_advancedLogs_details({}, o), value: truncate(details, 1024), inline: false },
    )
    .setTimestamp();
}

function buildRoleEventEmbed(title: string, color: number, role: Role, details: string, o: { locale: BotLocale }): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .addFields(
      { name: m.y5_advancedLogs_role({}, o), value: `<@&${role.id}> (${role.name})`, inline: false },
      { name: m.y5_advancedLogs_details({}, o), value: details, inline: false },
    )
    .setTimestamp();
}

function summarizePermissionChanges(previous: string[], current: string[], o: { locale: BotLocale }): string {
  const previousSet = new Set(previous);
  const currentSet = new Set(current);

  const added: string[] = [];
  const removed: string[] = [];

  for (const permission of currentSet) {
    if (!previousSet.has(permission)) added.push(permission);
  }
  for (const permission of previousSet) {
    if (!currentSet.has(permission)) removed.push(permission);
  }

  const addedPreview = added.length > 0 ? added.slice(0, 12).join(', ') : m.y5_advancedLogs_none_f({}, o);
  const removedPreview = removed.length > 0 ? removed.slice(0, 12).join(', ') : m.y5_advancedLogs_none_f({}, o);
  return m.y5_advancedLogs_permission_changes({ added: addedPreview, removed: removedPreview }, o);
}

function summarizeMemberRoleChanges(oldMember: GuildMember, newMember: GuildMember, o: { locale: BotLocale }): string | null {
  const oldRoleIds = new Set(oldMember.roles.cache.keys());
  const newRoleIds = new Set(newMember.roles.cache.keys());

  const added = [...newMember.roles.cache.values()].filter((role) => !oldRoleIds.has(role.id));
  const removed = [...oldMember.roles.cache.values()].filter((role) => !newRoleIds.has(role.id));

  if (added.length === 0 && removed.length === 0) return null;

  return m.y5_advancedLogs_role_changes({ added: formatRoleMentions(added, o), removed: formatRoleMentions(removed, o) }, o);
}

function formatRoleMentions(roles: Role[], o: { locale: BotLocale }): string {
  if (roles.length === 0) return m.y5_advancedLogs_none_m({}, o);
  const shown = roles.slice(0, MAX_ROLE_MENTIONS_PREVIEW).map((role) => `<@&${role.id}>`).join(', ');
  const hidden = roles.length - MAX_ROLE_MENTIONS_PREVIEW;
  if (hidden <= 0) return shown;
  return hidden > 1
    ? m.y5_advancedLogs_more_many({ shown, count: hidden }, o)
    : m.y5_advancedLogs_more_one({ shown, count: hidden }, o);
}

function buildModerationEmbed(
  title: string,
  color: number,
  targetId: string,
  targetTag: string,
  moderatorId: string,
  moderatorTag: string,
  reason: string,
  extraFields: Array<{ name: string; value: string; inline?: boolean }>,
  o: { locale: BotLocale },
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .addFields(
      { name: m.y5_advancedLogs_target_member({}, o), value: formatUser(targetId, targetTag), inline: true },
      { name: m.y5_advancedLogs_moderator({}, o), value: formatUser(moderatorId, moderatorTag), inline: true },
      { name: m.y5_advancedLogs_reason({}, o), value: reason.trim() || m.y5_advancedLogs_no_reason({}, o), inline: false },
      ...extraFields,
    )
    .setTimestamp();
}

export function registerAdvancedLogsListener(client: Client): void {
  if (advancedLogsRegisteredClients.has(client)) {
    logger.warn('Logs', 'Écouteur de logs avancés déjà enregistré, double enregistrement ignoré.');
    return;
  }
  advancedLogsRegisteredClients.add(client);

  client.on(Events.MessageCreate, (message) => {
    if (shouldIgnoreMessage(message)) return;

    const snapshot = snapshotFromMessage(message);
    if (!snapshot) return;

    void recordMessageAudit(message);

    rememberMessage(message.id, snapshot);
    void touchMemberMessageActivity({
      guildId: snapshot.guildId,
      user: message.author,
      channelId: message.channelId,
      displayName: message.member?.displayName ?? message.author.globalName ?? message.author.username,
    }).catch((error) => {
      logger.warn('Casier', `Impossible de mettre à jour l'activité message de ${message.author.id}: ${String(error)}`);
    });

    // 📊 Tracking d'activité staff
    void recordStaffActivity(snapshot.guildId, message.author.id, new Date(), 1, 0).catch((error) => {
      logger.debug('StaffManagement', `Staff activity tracking: ${String(error)}`);
    });
  });

  client.on(Events.MessageDelete, async (message) => {
    if (shouldIgnoreMessage(message)) return;
    if (!message.guild) return;

    const snapshot = await recallMessage(message, message.guild.id);
    if (!snapshot) return;

    messageSnapshotStore.delete(message.id);

    const o = { locale: await resolveGuildLocale(message.guild.id, message.guild.preferredLocale) };
    const deletedBy = await resolveMessageDeleteActor(message.guild, message, snapshot, o.locale);
    const embed = buildMessageDeleteEmbed(snapshot, deletedBy.display, o);
    const components = [buildMemberCaseActionRow(snapshot.authorId, o.locale)];
    const files: AttachmentBuilder[] = [];
    // Texte long : l'embed le coupe, le `.txt` le garde en entier.
    if (snapshot.content.length > 1000) files.push(textAttachment('message-supprime.txt', snapshot.content));
    if ((await getLogSettings(message.guild.id)).attachmentCopy && (snapshot.files?.length ?? 0) > 0) {
      const copies = await copyDeletedAttachments(snapshot);
      if (copies.length > 0) {
        files.push(...copies);
        embed.addFields({ name: m.y5_advancedLogs_copies_name({}, o), value: m.y5_advancedLogs_copies_value({ count: copies.length }, o), inline: false });
      }
    }
    await sendLogEmbed(message.guild, embed, 'message_delete', components, logActor(deletedBy), [message.channelId], undefined, files.length > 0 ? files : undefined);
  });

  client.on(Events.MessageUpdate, async (oldMessage, newMessage) => {
    if (shouldIgnoreMessage(newMessage)) return;
    if (!newMessage.guild) return;

    const snapshot = await recallMessage(oldMessage, newMessage.guild.id);
    if (!snapshot) return;

    const newContent = newMessage.content ?? '';
    const previousContent = snapshot.content ?? '';
    if (newContent === previousContent) {
      return;
    }

    const o = { locale: await resolveGuildLocale(newMessage.guild.id, newMessage.guild.preferredLocale) };
    const embed = buildMessageEditEmbed(
      previousContent,
      newContent,
      snapshot.channelId,
      snapshot.authorId,
      snapshot.authorTag,
      o,
    );

    rememberMessage(newMessage.id, {
      ...snapshot,
      content: newContent,
      ...snapshotAttachments(newMessage),
      // Une edition ne touche pas aux autocollants, mais le snapshot est
      // reecrit ici : sans cette ligne, editer puis supprimer un message les
      // ferait disparaitre du log.
      stickers: snapshotStickers(newMessage),
      createdAt: Date.now(),
    });

    const files = fitsWhole(previousContent, newContent)
      ? undefined
      : [textAttachment('message-modifie.txt', `=== ${m.y5_advancedLogs_before({}, o)} ===\n${previousContent}\n\n=== ${m.y5_advancedLogs_after({}, o)} ===\n${newContent}\n`)];
    await sendLogEmbed(newMessage.guild, embed, 'message_edit', [buildMemberCaseActionRow(snapshot.authorId, o.locale)], { tag: snapshot.authorTag, id: snapshot.authorId }, [newMessage.channelId], undefined, files);
  });

  client.on(Events.MessageBulkDelete, async (messages, channel) => {
    if (!('guild' in channel) || !channel.guild) return;

    const guild = channel.guild;
    const channelId = channel.id;

    const total = messages.size;
    if (total === 0) return;

    const authorCount = new Map<string, number>();

    for (const message of messages.values()) {
      const snapshot = await recallMessage(message, guild.id);
      if (!snapshot) continue;

      const key = `${snapshot.authorTag} (${snapshot.authorId})`;
      authorCount.set(key, (authorCount.get(key) ?? 0) + 1);
      messageSnapshotStore.delete(message.id);
    }

    const preview = [...authorCount.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_BULK_AUTHOR_PREVIEW)
      .map(([author, count]) => `• ${author}: ${count}`)
      .join('\n');

    const o = { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) };
    const deletedBy = await resolveBulkDeleteActor(guild, channelId, total, o.locale);

    const embed = buildBulkDeleteEmbed(
      channelId,
      total,
      deletedBy.display,
      preview.length > 0 ? preview : m.y5_advancedLogs_bulk_unknown_author({}, o),
      o,
    );

    await sendLogEmbed(guild, embed, 'message_bulk_delete', undefined, logActor(deletedBy), [channelId]);
  });

  client.on(Events.VoiceStateUpdate, async (oldState: VoiceState, newState: VoiceState) => {
    const guild = newState.guild ?? oldState.guild;
    if (!guild) return;

    const userId = newState.id;
    const member = newState.member ?? oldState.member ?? null;
    const key = voiceSessionKey(guild.id, userId);

    if (!oldState.channelId && newState.channelId) {
      voiceSessionStore.set(key, {
        joinedAt: Date.now(),
        channelId: newState.channelId,
      });

      const o = { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) };
      const embed = buildVoiceEmbed(m.y5_advancedLogs_voice_join({}, o), member, userId, [
        { name: m.y5_advancedLogs_channel({}, o), value: `<#${newState.channelId}>`, inline: true },
      ], o);

      if (member) {
        void touchMemberVoiceJoin({
          guildId: guild.id,
          user: member.user,
          channelId: newState.channelId,
          displayName: member.displayName,
          joinedAt: new Date(),
        }).catch((error) => {
          logger.warn('Casier', `Impossible de mettre à jour l'activité vocale de ${member.id}: ${String(error)}`);
        });
      }

      await sendLogEmbed(guild, embed, 'voice_join', [buildMemberCaseActionRow(userId, o.locale)], { tag: safeTag(member, userId, o.locale), id: userId }, [newState.channelId]);
      return;
    }

    if (oldState.channelId && !newState.channelId) {
      const session = voiceSessionStore.get(key);
      voiceSessionStore.delete(key);

      const joinedAt = session?.joinedAt ?? Date.now();
      const duration = formatDurationMs(Date.now() - joinedAt);
      const previousChannelId = oldState.channelId ?? session?.channelId;
      if (!previousChannelId) return;

      const o = { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) };
      const embed = buildVoiceEmbed(m.y5_advancedLogs_voice_leave({}, o), member, userId, [
        { name: m.y5_advancedLogs_channel({}, o), value: `<#${previousChannelId}>`, inline: true },
        { name: m.y5_advancedLogs_voice_time({}, o), value: duration, inline: true },
      ], o);

      if (member) {
        void touchMemberVoiceLeave({
          guildId: guild.id,
          user: member.user,
          channelId: previousChannelId,
          displayName: member.displayName,
          joinedAt: session?.joinedAt ? new Date(session.joinedAt) : undefined,
          durationSeconds: Math.max(0, Math.floor((Date.now() - joinedAt) / 1000)),
        }).catch((error) => {
          logger.warn('Casier', `Impossible de fermer l'activité vocale de ${member.id}: ${String(error)}`);
        });

        // 📊 Tracking d'activité staff (vocal)
        const durationMinutes = Math.floor((Date.now() - joinedAt) / 60000);
        void recordStaffActivity(guild.id, member.id, new Date(), 0, durationMinutes).catch((error) => {
          logger.debug('StaffManagement', `Staff activity tracking: ${String(error)}`);
        });
      }

      // `safeTag(member, userId)` designait la personne dont l'etat vocal a
      // change, jamais qui l'a change : le pied de page annoncait « Action
      // realisee par » la victime elle-meme. Quand rien n'a ete annonce, on
      // n'affiche aucun auteur plutot qu'un faux.
      // Sinon, le journal d'audit (une déconnexion par un modérateur y laisse
      // une trace). L'intention d'abord : elle expire en 10 s.
      const auteurDepart = prendreIntentionVocale(guild.id, userId, 'disconnect');
      const qui = auteurDepart
        ? { valeur: auteurDepart.libelle, nom: auteurDepart.libelle }
        : await auteurAuditVocal(client, guild, AuditLogEvent.MemberDisconnect, null, 'voice_leave');
      if (qui) embed.addFields({ name: m.y5_advancedLogs_disconnected_by({}, o), value: qui.valeur, inline: true });
      await sendLogEmbed(guild, embed, 'voice_leave', [buildMemberCaseActionRow(userId, o.locale)], qui?.nom ?? null, [previousChannelId]);
      return;
    }

    if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId) {
      const previousSession = voiceSessionStore.get(key);
      const joinedAt = previousSession?.joinedAt ?? Date.now();
      const duration = formatDurationMs(Date.now() - joinedAt);

      voiceSessionStore.set(key, {
        joinedAt: Date.now(),
        channelId: newState.channelId,
      });

      const o = { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) };
      const embed = buildVoiceEmbed(m.y5_advancedLogs_voice_move({}, o), member, userId, [
        { name: m.y5_advancedLogs_from({}, o), value: `<#${oldState.channelId}>`, inline: true },
        { name: m.y5_advancedLogs_to({}, o), value: `<#${newState.channelId}>`, inline: true },
        { name: m.y5_advancedLogs_previous_time({}, o), value: duration, inline: false },
      ], o);

      if (member) {
        void touchMemberVoiceLeave({
          guildId: guild.id,
          user: member.user,
          channelId: oldState.channelId,
          displayName: member.displayName,
          joinedAt: previousSession?.joinedAt ? new Date(previousSession.joinedAt) : undefined,
          durationSeconds: Math.max(0, Math.floor((Date.now() - joinedAt) / 1000)),
        }).catch((error) => {
          logger.warn('Casier', `Impossible de clore l'ancien salon vocal de ${member.id}: ${String(error)}`);
        });

        void touchMemberVoiceJoin({
          guildId: guild.id,
          user: member.user,
          channelId: newState.channelId,
          displayName: member.displayName,
          joinedAt: new Date(),
        }).catch((error) => {
          logger.warn('Casier', `Impossible de démarrer la nouvelle session vocale de ${member.id}: ${String(error)}`);
        });
      }

      // Meme logique qu'au depart : Kotbo d'abord, sinon le journal d'audit,
      // sinon aucun auteur plutot qu'un faux.
      const auteurDeplacement = prendreIntentionVocale(guild.id, userId, 'move');
      const quiMove = auteurDeplacement
        ? { valeur: auteurDeplacement.libelle, nom: auteurDeplacement.libelle }
        : await auteurAuditVocal(client, guild, AuditLogEvent.MemberMove, newState.channelId, 'voice_move');
      if (quiMove) embed.addFields({ name: m.y5_advancedLogs_moved_by({}, o), value: quiMove.valeur, inline: true });
      await sendLogEmbed(guild, embed, 'voice_move', [buildMemberCaseActionRow(userId, o.locale)], quiMove?.nom ?? null, [oldState.channelId, newState.channelId]);
    }
  });

  client.on(Events.GuildMemberAdd, async (member) => {
    const usedInvite = await resolveUsedInviteOnJoin(member.guild);

    // 🛡️ Security Check: Suspension d'invitation ou de créateur
    let isInviteSuspended = false;
    let isCreatorSuspended = false;
    let suspensionReason = '';
    const o = { locale: await resolveGuildLocale(member.guild.id, member.guild.preferredLocale) };

    if (usedInvite) {
      // 1. Check if the invitation code itself is suspended
      const dbInvite = await prisma.guildInvite.findUnique({
        where: { code: usedInvite.code },
        select: { isSuspended: true }
      }).catch(() => null);

      if (dbInvite?.isSuspended) {
        isInviteSuspended = true;
        suspensionReason = m.y5_advancedLogs_invite_suspended({}, o);
      }

      // 2. Check if the inviter (creator) is globally suspended in the guild
      if (usedInvite.inviterId) {
        const dbSuspendedInviter = await prisma.suspendedInviter.findUnique({
          where: {
            guildId_userId: {
              guildId: member.guild.id,
              userId: usedInvite.inviterId
            }
          },
          select: { reason: true }
        }).catch(() => null);

        if (dbSuspendedInviter) {
          isCreatorSuspended = true;
          suspensionReason = dbSuspendedInviter.reason || m.y5_advancedLogs_inviter_suspended({}, o);
        }
      }
    }

    if (isInviteSuspended || isCreatorSuspended) {
      logger.info('Sécurité', `Expulsion automatique du membre ${member.user.tag} (${member.id}) : ${suspensionReason}`);

      const kickReason = m.y5_advancedLogs_kick_reason({ reason: suspensionReason }, o);

      // Kick member immediately
      await member.kick(kickReason).catch((error) => {
        logger.error('Sécurité', `Impossible de kicker le membre suspendu ${member.id}:`, error);
      });

      // Send a high-quality rich security embed in logs
      const embed = new EmbedBuilder()
        .setTitle(m.y5_advancedLogs_blocked_title({}, o))
        .setColor(0xd90429) // Deep crimson red
        .setThumbnail(member.user.displayAvatarURL({ size: 256 }) || null)
        .setDescription(m.y5_advancedLogs_blocked_desc({ tag: member.user.tag, id: member.id }, o))
        .addFields(
          { name: m.y5_advancedLogs_block_reason({}, o), value: suspensionReason, inline: false },
          { name: m.y5_advancedLogs_used_code({}, o), value: usedInvite?.code ? `\`${usedInvite.code}\`` : m.y5_advancedLogs_unknown({}, o), inline: true },
          { name: m.y5_advancedLogs_invite_creator({}, o), value: usedInvite ? formatInviteCreator(usedInvite, o.locale) : m.y5_advancedLogs_unknown({}, o), inline: true },
          { name: m.y5_advancedLogs_creator_id_long({}, o), value: usedInvite?.inviterId ? `\`${usedInvite.inviterId}\`` : m.y5_advancedLogs_unknown({}, o), inline: true }
        )
        .setTimestamp()
        .setFooter({ text: 'Kotbo Security Suite', iconURL: member.guild.iconURL() || undefined });

      await sendLogEmbed(member.guild, embed, 'member_join');
      return; // Stop join operations
    }

    // Invitation réservée à d'autres comptes : expulsé ; sinon ses rôles d'arrivée.
    if (usedInvite && await applyInviteRulesOnJoin(member, usedInvite.code) === 'kicked') return;

    void touchMemberJoin(member).then(() => inheritSharedProfileFields(member.id, member.guild.id)).catch((error) => {
      logger.warn('Casier', `Impossible de synchroniser l'arrivée du membre ${member.id}: ${String(error)}`);
    });

    if (usedInvite) {
      memberInviteUsageCache.set(memberInviteKey(member.guild.id, member.id), {
        code: usedInvite.code,
        inviterId: usedInvite.inviterId,
        inviterTag: usedInvite.inviterTag,
        joinedAt: Date.now(),
      });

      // La provenance est diffusee ici et nulle part ailleurs : elle se deduit
      // d'un differentiel de compteurs que `resolveUsedInviteOnJoin` vient de
      // consommer. Un second detecteur ne verrait plus rien.
      kotboEventBus.publish('member:join:invite', {
        guildId: member.guild.id,
        userId: member.id,
        userTag: member.user.tag,
        isBot: member.user.bot,
        inviteCode: usedInvite.code,
        inviterId: usedInvite.inviterId,
        timestamp: Date.now(),
      });
    }

    // 📊 Analytics: persist invite + increment daily join + hourly join
    // L'analyse DC relit les arrivées en base (retours répétés, boucles
    // d'invitation) : elle attend que celle-ci soit enregistrée. Lancée en
    // parallèle, elle voyait tantôt l'arrivée précédente, tantôt aucune.
    void persistMemberInvite(member.guild.id, member.id, usedInvite)
      .then(() => dcDetectionService.analyzeMemberJoin(member, usedInvite && {
        code: usedInvite.code,
        inviterId: usedInvite.inviterId,
        inviterIsBot: usedInvite.inviterIsBot,
      }))
      .catch((error) => {
        logger.error('DC', `Erreur lors de l'analyse DC de ${member.id}:`, error);
      });
    void incrementGuildDailyJoin(member.guild.id);
    void incrementGuildHourlyStat(member.guild.id, 'join');

    const accountAge = Date.now() - member.user.createdTimestamp;
    const accountAgeDays = Math.floor(accountAge / (1000 * 60 * 60 * 24));
    const isVeryYoung = accountAgeDays < 3; // Warning if < 3 days

    const base = buildMemberEmbed(
      isVeryYoung ? m.y5_advancedLogs_new_account_title({}, o) : m.y5_advancedLogs_joined_title({}, o),
      isVeryYoung ? 0xea4335 : 0x2a9d8f,
      member,
      o,
    );
    const inviteCode = usedInvite?.code ?? m.y5_advancedLogs_invite_undetected({}, o);
    const inviter = usedInvite ? formatInviteCreator(usedInvite, o.locale) : m.y5_advancedLogs_unknown({}, o);

    const embed = EmbedBuilder.from(base).addFields(
      { name: m.y5_advancedLogs_used_invite({}, o), value: inviteCode, inline: true },
      { name: m.y5_advancedLogs_invite_creator({}, o), value: inviter, inline: true },
      { name: m.y5_advancedLogs_account_age({}, o), value: accountAgeDays === 0 ? m.y5_advancedLogs_under_day({}, o) : m.y5_advancedLogs_days({ count: accountAgeDays }, o), inline: true },
    );

    if (isVeryYoung) {
      embed.setDescription(m.y5_advancedLogs_young_desc({ days: accountAgeDays }, o));
    }

    await sendLogEmbed(member.guild, embed, 'member_join', [buildMemberCaseActionRow(member.id, o.locale)]);
  });

  client.on(Events.GuildMemberRemove, async (member) => {
    const inviteKey = memberInviteKey(member.guild.id, member.id);
    const joinedInvite = memberInviteUsageCache.get(inviteKey) ?? null;
    memberInviteUsageCache.delete(inviteKey);

    void touchMemberLeave({
      guildId: member.guild.id,
      user: member.user,
      displayName: member.displayName,
      guildJoinedAt: member.joinedAt ?? null,
    }).catch((error) => {
      logger.warn('Casier', `Impossible de synchroniser la sortie du membre ${member.id}: ${String(error)}`);
    });

    // 📊 Analytics: increment daily leave + hourly leave
    void incrementGuildDailyLeave(member.guild.id);
    void incrementGuildHourlyStat(member.guild.id, 'leave');

    const stayDuration = member.joinedAt ? Date.now() - member.joinedAt.getTime() : null;
    const stayDurationDays = stayDuration ? Math.floor(stayDuration / (1000 * 60 * 60 * 24)) : null;
    const o = { locale: await resolveGuildLocale(member.guild.id, member.guild.preferredLocale) };
    const stayDurationFmt = stayDurationDays !== null
      ? (stayDurationDays === 0 ? m.y5_advancedLogs_under_day({}, o) : m.y5_advancedLogs_days({ count: stayDurationDays }, o))
      : m.y5_advancedLogs_unknown({}, o);

    void recordInvitedMemberLeave(member.guild.id, member.id);

    const embed = buildMemberEmbed(
      m.y5_advancedLogs_left_title({}, o),
      0x8d99ae,
      {
        id: member.id,
        user: {
          tag: member.user?.tag ?? member.user?.username ?? m.y5_advancedLogs_user_fallback({ id: member.id }, o),
          createdTimestamp: member.user?.createdTimestamp ?? Date.now(),
        },
        guild: member.guild,
      },
      o,
    ).addFields(
      {
        name: m.y5_advancedLogs_join_invite({}, o),
        value: joinedInvite?.code ?? m.y5_advancedLogs_join_invite_unknown({}, o),
        inline: true,
      },
      {
        name: m.y5_advancedLogs_invite_creator({}, o),
        value: joinedInvite
          ? formatInviteCreator({ inviterId: joinedInvite.inviterId, inviterTag: joinedInvite.inviterTag }, o.locale)
          : m.y5_advancedLogs_unknown({}, o),
        inline: true,
      },
      {
        name: m.y5_advancedLogs_stay({}, o),
        value: stayDurationFmt,
        inline: true,
      },
      {
        name: m.y5_advancedLogs_creator_id({}, o),
        value: joinedInvite?.inviterId ?? m.y5_advancedLogs_unknown({}, o),
        inline: true,
      },
    );

    await sendLogEmbed(member.guild, embed, 'member_leave', [buildMemberCaseActionRow(member.id, o.locale)]);
  });

  client.on(Events.MessageReactionAdd, async (reaction, user, reactionDetails) => {
    if (!reaction.message.guildId || user.bot) return;
    void incrementGuildHourlyStat(reaction.message.guildId, 'reaction');

    // Log the reaction interaction for the graph
    await prisma.dashboardAuditLog.create({
      data: {
        guildId: reaction.message.guildId,
        channelId: reaction.message.channelId,
        user: formatUser(user.id, user.tag ?? user.username ?? `Utilisateur ${user.id}`),
        action: 'Réaction ajoutée',
        context: reaction.message.guild?.name ?? `Serveur ${reaction.message.guildId}`,
        module: 'Interactions',
        eventType: 'Discord',
        details: truncate([
          `Emoji: ${reaction.emoji.name}`,
          `Cible: ${reaction.message.author?.tag ?? 'Inconnu'} (<@${reaction.message.author?.id ?? reactionDetails.messageAuthorId ?? '0'}>)`,
          `Message ID: ${reaction.message.id}`
        ].join(' | '), 900),
        dateIso: new Date(),
      }
    }).catch(() => null);
  });

  client.on(Events.ThreadCreate, async (thread) => {
    void incrementGuildHourlyStat(thread.guildId, 'thread');
  });

  client.on(Events.InviteCreate, async (invite) => {
    if (!isFullGuild(invite.guild)) return;
    await syncInvite(invite.guild.id, invite);
    await refreshGuildInviteCache(invite.guild);
  });

  client.on(Events.InviteDelete, async (invite) => {
    if (!isFullGuild(invite.guild)) return;
    if (invite.code) await markInviteAsDeleted(invite.code);
    // Gardée en cache, marquée : si c'est une arrivée qui l'a épuisée, le
    // GuildMemberAdd qui suit doit encore pouvoir la reconnaître.
    const cached = inviteUsageCache.get(invite.guild.id)?.get(invite.code);
    if (cached) cached.goneAt = Date.now();
  });

  client.on(Events.ChannelCreate, async (channel) => {
    if (!isGuildNamedChannel(channel)) return;

    const o = { locale: await resolveGuildLocale(channel.guild.id, channel.guild.preferredLocale) };
    const embed = buildChannelEventEmbed(
      '🧱',
      'created',
      0x2a9d8f,
      channel,
      channelTypeLine(channel.type, o),
      o,
    );
    const executor = await resolveAuditExecutorName(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
    await sendLogEmbed(channel.guild, embed, 'channel_lifecycle', logRows(buildLogEntityRow({ channelId: channel.id }, o.locale)), executor);
  });

  client.on(Events.ChannelDelete, async (channel) => {
    if (!isGuildNamedChannel(channel)) return;

    const o = { locale: await resolveGuildLocale(channel.guild.id, channel.guild.preferredLocale) };
    const embed = buildChannelEventEmbed(
      '🗑️',
      'deleted',
      0xe63946,
      channel,
      channelTypeLine(channel.type, o),
      o,
    );
    const executor = await resolveAuditExecutorName(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
    await sendLogEmbed(channel.guild, embed, 'channel_lifecycle', undefined, executor);
  });

  client.on(Events.ChannelUpdate, async (oldChannel, newChannel) => {
    if (!isGuildNamedChannel(oldChannel) || !isGuildNamedChannel(newChannel)) return;

    if (oldChannel.name === newChannel.name) {
      const oldTopic = 'topic' in oldChannel ? oldChannel.topic : null;
      const newTopic = 'topic' in newChannel ? newChannel.topic : null;
      const oldNsfw = 'nsfw' in oldChannel ? oldChannel.nsfw : null;
      const newNsfw = 'nsfw' in newChannel ? newChannel.nsfw : null;
      const oldSlow = 'rateLimitPerUser' in oldChannel ? oldChannel.rateLimitPerUser : null;
      const newSlow = 'rateLimitPerUser' in newChannel ? newChannel.rateLimitPerUser : null;

      if (oldTopic === newTopic && oldNsfw === newNsfw && oldSlow === newSlow) {
        return;
      }
    }

    const o = { locale: await resolveGuildLocale(newChannel.guild.id, newChannel.guild.preferredLocale) };
    const details: string[] = [];
    if (oldChannel.name !== newChannel.name) {
      details.push(m.y5_advancedLogs_name_change({ before: oldChannel.name, after: newChannel.name }, o));
    }

    if ('topic' in oldChannel && 'topic' in newChannel && oldChannel.topic !== newChannel.topic) {
      // Un sujet va jusqu'à 1024 caractères (4096 pour un forum) : on borne
      // chacun pour que l'ancien et le nouveau tiennent ensemble dans le champ.
      details.push(m.y5_advancedLogs_topic_change({ before: truncate(oldChannel.topic ?? m.y5_advancedLogs_none_m({}, o), 350), after: truncate(newChannel.topic ?? m.y5_advancedLogs_none_m({}, o), 350) }, o));
    }

    if ('nsfw' in oldChannel && 'nsfw' in newChannel && oldChannel.nsfw !== newChannel.nsfw) {
      details.push(`NSFW: ${oldChannel.nsfw ? m.y5_advancedLogs_yes({}, o) : m.y5_advancedLogs_no({}, o)} -> ${newChannel.nsfw ? m.y5_advancedLogs_yes({}, o) : m.y5_advancedLogs_no({}, o)}`);
    }

    if (
      'rateLimitPerUser' in oldChannel
      && 'rateLimitPerUser' in newChannel
      && oldChannel.rateLimitPerUser !== newChannel.rateLimitPerUser
    ) {
      details.push(`Slowmode: ${oldChannel.rateLimitPerUser}s -> ${newChannel.rateLimitPerUser}s`);
    }

    const embed = buildChannelEventEmbed(
      '🛠️',
      'updated',
      0xf4a261,
      newChannel,
      details.length > 0 ? details.join('\n') : m.y5_advancedLogs_change_detected({}, o),
      o,
    );

    const executor = await resolveAuditExecutorName(newChannel.guild, AuditLogEvent.ChannelUpdate, newChannel.id);
    await sendLogEmbed(newChannel.guild, embed, 'channel_lifecycle', logRows(buildLogEntityRow({ channelId: newChannel.id }, o.locale)), executor);
  });

  client.on(Events.GuildRoleCreate, async (role) => {
    const o = { locale: await resolveGuildLocale(role.guild.id, role.guild.preferredLocale) };
    const embed = buildRoleEventEmbed(m.y5_advancedLogs_role_created({}, o), 0x2a9d8f, role, m.y5_advancedLogs_color({ color: role.color.toString(16).padStart(6, '0') }, o), o);
    const executor = await resolveAuditExecutorName(role.guild, AuditLogEvent.RoleCreate, role.id);
    await sendLogEmbed(role.guild, embed, 'role_lifecycle', logRows(buildLogEntityRow({ roleId: role.id }, o.locale)), executor);
  });

  client.on(Events.GuildRoleDelete, async (role) => {
    const o = { locale: await resolveGuildLocale(role.guild.id, role.guild.preferredLocale) };
    const embed = buildRoleEventEmbed(m.y5_advancedLogs_role_deleted({}, o), 0xe63946, role, m.y5_advancedLogs_color({ color: role.color.toString(16).padStart(6, '0') }, o), o);
    const executor = await resolveAuditExecutorName(role.guild, AuditLogEvent.RoleDelete, role.id);
    await sendLogEmbed(role.guild, embed, 'role_lifecycle', undefined, executor);
  });

  client.on(Events.GuildRoleUpdate, async (oldRole, newRole) => {
    const o = { locale: await resolveGuildLocale(newRole.guild.id, newRole.guild.preferredLocale) };
    const changes: string[] = [];

    if (oldRole.name !== newRole.name) changes.push(m.y5_advancedLogs_name_change({ before: oldRole.name, after: newRole.name }, o));
    if (oldRole.color !== newRole.color) {
      changes.push(
        m.y5_advancedLogs_color_change({ before: oldRole.color.toString(16).padStart(6, '0'), after: newRole.color.toString(16).padStart(6, '0') }, o),
      );
    }
    if (oldRole.hoist !== newRole.hoist) changes.push(m.y5_advancedLogs_hoist_change({ before: oldRole.hoist ? m.y5_advancedLogs_yes({}, o) : m.y5_advancedLogs_no({}, o), after: newRole.hoist ? m.y5_advancedLogs_yes({}, o) : m.y5_advancedLogs_no({}, o) }, o));
    if (oldRole.mentionable !== newRole.mentionable) {
      changes.push(m.y5_advancedLogs_mentionable_change({ before: oldRole.mentionable ? m.y5_advancedLogs_yes({}, o) : m.y5_advancedLogs_no({}, o), after: newRole.mentionable ? m.y5_advancedLogs_yes({}, o) : m.y5_advancedLogs_no({}, o) }, o));
    }

    if (oldRole.permissions.bitfield !== newRole.permissions.bitfield) {
      changes.push(summarizePermissionChanges(oldRole.permissions.toArray(), newRole.permissions.toArray(), o));
    }

    if (changes.length === 0) return;

    const embed = buildRoleEventEmbed(m.y5_advancedLogs_role_updated({}, o), 0xf4a261, newRole, changes.join('\n'), o);
    const executor = await resolveAuditExecutorName(newRole.guild, AuditLogEvent.RoleUpdate, newRole.id);
    await sendLogEmbed(newRole.guild, embed, 'role_lifecycle', logRows(buildLogEntityRow({ roleId: newRole.id }, o.locale)), executor);
  });

  client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
    if (oldMember.partial || newMember.partial) return;

    void touchMemberProfileFromMember(newMember).catch((error) => {
      logger.warn('Casier', `Impossible de synchroniser le profil du membre ${newMember.id}: ${String(error)}`);
    });

    const o = { locale: await resolveGuildLocale(newMember.guild.id, newMember.guild.preferredLocale) };
    const roleChanges = summarizeMemberRoleChanges(oldMember, newMember, o);
    if (roleChanges) {
      const oldPronouns = pronounsFromRoles([...oldMember.roles.cache.values()]);
      const newPronouns = pronounsFromRoles([...newMember.roles.cache.values()]);
      if (oldPronouns !== newPronouns) {
        void recordMemberIdentityChange(newMember.guild.id, newMember.id, 'pronouns', oldPronouns, newPronouns).catch(() => {});
      }

      void syncStaffHierarchyMembership(newMember.guild.id, newMember.id).catch((error) => {
        logger.warn('StaffManagement', `Impossible de synchroniser l'organigramme pour ${newMember.id}: ${String(error)}`);
      });

      const memberTag = safeTag(newMember, newMember.id, o.locale);
      const embed = new EmbedBuilder()
        .setColor(0x6d597a)
        .setTitle(m.y5_advancedLogs_member_roles_title({}, o))
        .addFields(
          { name: m.y5_advancedLogs_member({}, o), value: formatUser(newMember.id, memberTag), inline: false },
          { name: m.y5_advancedLogs_changes({}, o), value: roleChanges, inline: false },
        )
        .setTimestamp();

      // La raison d'audit dit d'où vient le changement : menu de rôles par réaction,
      // sanction, ou motif saisi par le staff dans Discord.
      const roleAudit = await resolveAuditEntry(newMember.guild, AuditLogEvent.MemberRoleUpdate, newMember.id);
      if (roleAudit?.reason) embed.addFields({ name: m.y5_advancedLogs_reason({}, o), value: roleAudit.reason.slice(0, 1024), inline: false });
      await sendLogEmbed(newMember.guild, embed, 'member_roles_update', [buildMemberCaseActionRow(newMember.id, o.locale)], roleAudit);
    }

    // Discord n'efface une exclusion terminée qu'au changement suivant du membre : elle ne compte plus.
    const oldTimeout = activeTimeout(oldMember.communicationDisabledUntilTimestamp);
    const newTimeout = activeTimeout(newMember.communicationDisabledUntilTimestamp);
    if (oldTimeout !== newTimeout) {
      const memberTag = safeTag(newMember, newMember.id, o.locale);
      const title = newTimeout
        ? (oldTimeout ? m.y5_advancedLogs_timeout_changed({}, o) : m.y5_advancedLogs_timeout_applied({}, o))
        : m.y5_advancedLogs_timeout_removed({}, o);

      const embed = new EmbedBuilder()
        .setColor(newTimeout ? 0xe9c46a : 0x2a9d8f)
        .setTitle(title)
        .addFields(
          { name: m.y5_advancedLogs_member({}, o), value: formatUser(newMember.id, memberTag), inline: false },
          { name: m.y5_advancedLogs_old_deadline({}, o), value: formatDurationUntil(oldTimeout, o.locale), inline: true },
          { name: m.y5_advancedLogs_new_deadline({}, o), value: formatDurationUntil(newTimeout, o.locale), inline: true },
        )
        .setTimestamp();

      const timeoutExecutor = await resolveAuditExecutorName(newMember.guild, AuditLogEvent.MemberUpdate, newMember.id);
      await sendLogEmbed(newMember.guild, embed, 'member_timeout', [buildMemberCaseActionRow(newMember.id, o.locale)], timeoutExecutor);
    }
  });

  client.on(Events.GuildAuditLogEntryCreate, async (entry, guild) => {
    // Avant tout filtre et tout `await` : les autres logs attendent cette entrée pour nommer leur auteur.
    pushAuditEntry(guild.id, entry);
    const executorId = entry.executorId;
    const targetId = typeof entry.targetId === 'string' ? entry.targetId : null;
    if (!executorId || !targetId) return;

    // Skip bot-initiated moderation actions to prevent duplicate logs (as the bot logs its own actions directly in sanctionService)
    if (executorId === client.user?.id) {
      return;
    }

    if (
      entry.action !== AuditLogEvent.MemberKick
      && entry.action !== AuditLogEvent.MemberBanAdd
      && entry.action !== AuditLogEvent.MemberBanRemove
      && entry.action !== AuditLogEvent.MemberUpdate
    ) {
      return;
    }

    const o = { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) };
    const moderatorTag = await resolveUserTag(client, executorId, o.locale);
    const targetTag = await resolveUserTag(client, targetId, o.locale);
    const reason = entry.reason?.trim() ?? m.y5_advancedLogs_no_reason({}, o);

    void touchSanctionTargetIdentity({ guildId: guild.id, userId: targetId, userTag: targetTag }).catch(() => null);
    void touchSanctionTargetIdentity({ guildId: guild.id, userId: executorId, userTag: moderatorTag }).catch(() => null);

    if (entry.action === AuditLogEvent.MemberKick) {
      const embed = buildModerationEmbed(
        m.y5_advancedLogs_kick_title({}, o),
        0xf77f00,
        targetId,
        targetTag,
        executorId,
        moderatorTag,
        reason,
        [],
        o,
      );
      await sendLogEmbed(guild, embed, 'moderation_kick', [buildMemberCaseActionRow(targetId, o.locale), buildMemberCaseActionRow(executorId, o.locale)], { tag: moderatorTag, id: executorId });
      return;
    }

    if (entry.action === AuditLogEvent.MemberBanAdd) {
      const embed = buildModerationEmbed(
        m.y5_advancedLogs_ban_title({}, o),
        0xd62828,
        targetId,
        targetTag,
        executorId,
        moderatorTag,
        reason,
        [],
        o,
      );
      await sendLogEmbed(guild, embed, 'moderation_ban', [buildMemberCaseActionRow(targetId, o.locale), buildMemberCaseActionRow(executorId, o.locale)], { tag: moderatorTag, id: executorId });
      return;
    }

    if (entry.action === AuditLogEvent.MemberBanRemove) {
      const embed = buildModerationEmbed(
        m.y5_advancedLogs_unban_title({}, o),
        0x2a9d8f,
        targetId,
        targetTag,
        executorId,
        moderatorTag,
        reason,
        [],
        o,
      );
      await sendLogEmbed(guild, embed, 'moderation_unban', [buildMemberCaseActionRow(targetId, o.locale), buildMemberCaseActionRow(executorId, o.locale)], { tag: moderatorTag, id: executorId });
      return;
    }

    if (entry.action === AuditLogEvent.MemberUpdate) {
      // Micro coupé / sourdine imposés par un modérateur (clic droit dans Discord).
      const etat = (cle: string, oui: string, non: string) => {
        const change = entry.changes.find((c) => c.key === cle);
        return change ? (change.new ? oui : non) : null;
      };
      const micro = etat('mute', m.y5_advancedLogs_mic_muted({}, o), m.y5_advancedLogs_mic_restored({}, o));
      const casque = etat('deaf', m.y5_advancedLogs_deafened({}, o), m.y5_advancedLogs_undeafened({}, o));
      if (micro || casque) {
        const embed = buildModerationEmbed(
          m.y5_advancedLogs_voice_mod_title({}, o),
          0x457b9d,
          targetId,
          targetTag,
          executorId,
          moderatorTag,
          reason,
          [
            ...(micro ? [{ name: m.y5_advancedLogs_mic({}, o), value: micro, inline: true }] : []),
            ...(casque ? [{ name: m.y5_advancedLogs_headset({}, o), value: casque, inline: true }] : []),
          ],
          o,
        );
        // Un modérateur peut se couper le micro : Discord refuse deux `custom_id` identiques.
        const casiers = [...new Set([targetId, executorId])].map((id) => buildMemberCaseActionRow(id, o.locale));
        await sendLogEmbed(guild, embed, 'voice_moderation', casiers, { tag: moderatorTag, id: executorId });
      }

      const timeoutChange = entry.changes.find((change) => change.key === 'communication_disabled_until');
      if (!timeoutChange) return;

      const oldUntil = parseTimestamp((timeoutChange.old ?? null) as string | number | Date | null);
      const newUntil = parseTimestamp((timeoutChange.new ?? null) as string | number | Date | null);

      const timeoutTitle = newUntil && newUntil > Date.now()
        ? (oldUntil ? m.y5_advancedLogs_timeout_updated({}, o) : m.y5_advancedLogs_timeout_applied({}, o))
        : m.y5_advancedLogs_timeout_removed({}, o);

      const embed = buildModerationEmbed(
        timeoutTitle,
        0xe9c46a,
        targetId,
        targetTag,
        executorId,
        moderatorTag,
        reason,
        [
          { name: m.y5_advancedLogs_old_deadline({}, o), value: formatDurationUntil(oldUntil, o.locale), inline: true },
          { name: m.y5_advancedLogs_new_deadline({}, o), value: formatDurationUntil(newUntil, o.locale), inline: true },
        ],
        o,
      );

      await sendLogEmbed(guild, embed, 'moderation_timeout', [buildMemberCaseActionRow(targetId, o.locale), buildMemberCaseActionRow(executorId, o.locale)], { tag: moderatorTag, id: executorId });
    }
  });

  kotboEventBus.subscribe('member:tag', async (payload) => {
    const guild = client.guilds.cache.get(payload.guildId);
    if (!guild) return;
    if (payload.oldTag === payload.newTag && payload.oldGuildId === payload.newGuildId) return;

    const idsToResolve = [payload.oldGuildId, payload.newGuildId].filter((id): id is string => Boolean(id));
    const serverNames = idsToResolve.length > 0 ? await getKnownGuildNames(client, idsToResolve) : new Map<string, string>();
    const o = { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) };
    const formatTag = (tag: string | null, gId: string | null) => {
      if (!tag) return m.y5_advancedLogs_none_m({}, o);
      const serverName = gId ? (serverNames.get(gId) ?? gId) : null;
      return serverName ? `**${tag}** (${serverName})` : `**${tag}**`;
    };

    const titleLabel = !payload.oldTag && payload.newTag
      ? m.y5_advancedLogs_tag_added({}, o)
      : payload.oldTag && !payload.newTag
        ? m.y5_advancedLogs_tag_removed({}, o)
        : m.y5_advancedLogs_tag_changed({}, o);

    void queueAuditLog({
      guildId: payload.guildId,
      user: `${payload.userTag} (${payload.userId})`,
      action: titleLabel,
      context: guild.name,
      module: 'Membres',
      eventType: 'Discord',
      details: `${formatTag(payload.oldTag, payload.oldGuildId)} → ${formatTag(payload.newTag, payload.newGuildId)}`.replaceAll('**', ''),
    });

    if (!(await isLogEventEnabled(payload.guildId, 'member_tag_update'))) return;

    const color = !payload.newTag ? 0xe76f51 : payload.isOwnGuild ? 0x2a9d8f : 0x5865f2;
    const badgeUrl = guildTagBadgeUrl(payload.newGuildId, payload.newBadge)
      ?? guildTagBadgeUrl(payload.oldGuildId, payload.oldBadge);

    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(`🏷️ ${titleLabel}`)
      .setDescription(`<@${payload.userId}> (\`${payload.userId}\`)`)
      .addFields(
        { name: m.y5_advancedLogs_old_tag({}, o), value: formatTag(payload.oldTag, payload.oldGuildId), inline: true },
        { name: m.y5_advancedLogs_new_tag({}, o), value: formatTag(payload.newTag, payload.newGuildId), inline: true },
      )
      .setTimestamp();

    if (badgeUrl) embed.setThumbnail(badgeUrl);
    await sendLogEmbed(guild, embed, 'member_tag_update', [buildMemberCaseActionRow(payload.userId, o.locale)], { tag: payload.userTag, id: payload.userId });
  });

  logger.success('Logs', 'Écouteur de logs avancés enregistré');

  for (const guild of client.guilds.cache.values()) {
    void refreshGuildInviteCache(guild);
  }
  // Un serveur apres l'autre : lancees toutes ensemble, ces synchronisations
  // occupaient le pool Postgres au demarrage et ralentissaient tout le reste.
  void (async () => {
    for (const guild of client.guilds.cache.values()) {
      await syncGuildInvites(guild);
    }
  })();
}
