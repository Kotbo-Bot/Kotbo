import { type Client, ChannelType, type TextChannel, type CategoryChannel } from 'discord.js';
import type { Prisma } from '@prisma/client';
import prisma, { prismaRead } from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { getDateKey } from './analyticsService.js';
import { BucketZoner } from './zonedBuckets.js';
import { resolveGuildTimezone } from '../../utils/timezone.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { parseArchivedOverwrites, restorableOverwrites, serializeOverwrites } from './channelArchiveSnapshot.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { kotboEventBus } from '@kotbo/core';

// ============================================================================
// TYPES
// ============================================================================

export type ChannelHealthStatus = 'HEALTHY' | 'OVERLOADED' | 'UNDERUSED' | 'DEAD';

export interface ChannelHealthReport {
  channelId: string;
  channelName: string;
  status: ChannelHealthStatus;
  avgMsgPerHour: number;
  avgMsgPerDay: number;
  uniqueUsersAvg: number;
  totalMessages: number;
  peakHour: number | null;
  confidence: number;
  trend: 'UP' | 'DOWN' | 'STABLE';
}

export interface GuildHealthSummary {
  guildId: string;
  analysisDate: string;
  periodDays: number;
  channels: ChannelHealthReport[];
  overloaded: ChannelHealthReport[];
  underused: ChannelHealthReport[];
  dead: ChannelHealthReport[];
  healthy: ChannelHealthReport[];
}

// ============================================================================
// ANALYSIS
// ============================================================================

export async function analyzeGuildChannelHealth(
  client: Client,
  guildId: string,
): Promise<GuildHealthSummary | null> {
  const config = await prismaRead.channelHealthConfig.findUnique({
    where: { guildId },
  });

  if (!config?.enabled) return null;

  const periodDays = config.analysisPeriodDays;
  const now = new Date();
  const startDate = new Date(now);
  startDate.setDate(startDate.getDate() - periodDays);
  const startDateKey = getDateKey(startDate);

  const channelStats = await prismaRead.channelDailyStat.findMany({
    where: {
      guildId,
      dateKey: { gte: startDateKey },
    },
    orderBy: { dateKey: 'asc' },
  });

  if (channelStats.length === 0) return null;

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return null;

  const excludedIds = new Set(config.excludedChannelIds);

  const channelMap = new Map<string, { messages: number; authors: number[]; dailyCounts: number[]; name: string }>();

  for (const stat of channelStats) {
    if (excludedIds.has(stat.channelId)) continue;

    let entry = channelMap.get(stat.channelId);
    if (!entry) {
      const channel = guild.channels.cache.get(stat.channelId);
      if (!channel || channel.type !== ChannelType.GuildText) continue;
      // Un salon archivé reste un GuildText avec des stats dans la fenêtre : il
      // ressortirait DEAD et serait ré-archivé chaque nuit.
      if (config.archiveCategoryId && channel.parentId === config.archiveCategoryId) continue;
      entry = { messages: 0, authors: [], dailyCounts: [], name: channel.name };
      channelMap.set(stat.channelId, entry);
    }

    entry.messages += stat.messagesCount;
    entry.dailyCounts.push(stat.messagesCount);
    if (stat.uniqueAuthors > 0) entry.authors.push(stat.uniqueAuthors);
  }

  const hourlyStats = await prismaRead.guildHourlyStat.findMany({
    where: { guildId, dateKey: { gte: startDateKey } },
    select: { dateKey: true, hour: true, messagesCount: true },
  });

  // L'heure de pointe est destinee a un humain : elle est calculee dans le
  // fuseau du serveur, pas en UTC ou les creneaux sont stockes. Sans ca,
  // « pic a 12h » designait en realite 14h pour un serveur a Paris.
  const zoner = new BucketZoner(await resolveGuildTimezone(guildId));
  const hourlyTotals = new Array(24).fill(0);
  for (const h of hourlyStats) {
    hourlyTotals[zoner.fromKeyHour(h.dateKey, h.hour).hour] += h.messagesCount;
  }
  const globalPeakHour = hourlyTotals.indexOf(Math.max(...hourlyTotals));

  const channels: ChannelHealthReport[] = [];

  for (const [channelId, data] of channelMap) {
    const avgMsgPerDay = data.messages / periodDays;
    const avgMsgPerHour = avgMsgPerDay / 24;
    const uniqueUsersAvg = data.authors.length > 0
      ? data.authors.reduce((a, b) => a + b, 0) / data.authors.length
      : 0;

    const halfPoint = Math.floor(data.dailyCounts.length / 2);
    const firstHalf = data.dailyCounts.slice(0, halfPoint);
    const secondHalf = data.dailyCounts.slice(halfPoint);
    const firstAvg = firstHalf.length > 0 ? firstHalf.reduce((a, b) => a + b, 0) / firstHalf.length : 0;
    const secondAvg = secondHalf.length > 0 ? secondHalf.reduce((a, b) => a + b, 0) / secondHalf.length : 0;

    let trend: 'UP' | 'DOWN' | 'STABLE' = 'STABLE';
    if (secondAvg > firstAvg * 1.2) trend = 'UP';
    else if (secondAvg < firstAvg * 0.8) trend = 'DOWN';

    let status: ChannelHealthStatus = 'HEALTHY';
    let confidence = 50;

    if (avgMsgPerHour >= config.overloadMsgPerHour / 24 && uniqueUsersAvg >= config.overloadUniqueUsers) {
      status = 'OVERLOADED';
      confidence = Math.min(95, 60 + Math.round((avgMsgPerHour / (config.overloadMsgPerHour / 24)) * 15));
    } else if (avgMsgPerDay <= config.deadMsgPerWeek / 7) {
      status = 'DEAD';
      confidence = Math.min(95, 70 + Math.round((1 - avgMsgPerDay / (config.deadMsgPerWeek / 7)) * 20));
    } else if (avgMsgPerDay <= config.underusedMsgPerDay && uniqueUsersAvg <= config.underusedUniqueUsers) {
      status = 'UNDERUSED';
      confidence = Math.min(90, 50 + Math.round((1 - avgMsgPerDay / config.underusedMsgPerDay) * 30));
    }

    channels.push({
      channelId,
      channelName: data.name,
      status,
      avgMsgPerHour: Math.round(avgMsgPerHour * 100) / 100,
      avgMsgPerDay: Math.round(avgMsgPerDay * 100) / 100,
      uniqueUsersAvg: Math.round(uniqueUsersAvg * 100) / 100,
      totalMessages: data.messages,
      peakHour: globalPeakHour,
      confidence,
      trend,
    });
  }

  channels.sort((a, b) => b.totalMessages - a.totalMessages);

  return {
    guildId,
    analysisDate: getDateKey(),
    periodDays,
    channels,
    overloaded: channels.filter(c => c.status === 'OVERLOADED'),
    underused: channels.filter(c => c.status === 'UNDERUSED'),
    dead: channels.filter(c => c.status === 'DEAD'),
    healthy: channels.filter(c => c.status === 'HEALTHY'),
  };
}

// ============================================================================
// ACTIONS - SPLIT / ARCHIVE
// ============================================================================

export async function createSplitChannel(
  client: Client,
  guildId: string,
  sourceChannelId: string,
): Promise<string | null> {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return null;

  const source = guild.channels.cache.get(sourceChannelId) as TextChannel | undefined;
  if (!source || source.type !== ChannelType.GuildText) return null;

  const config = await prisma.channelHealthConfig.findUnique({ where: { guildId } });
  if (!config) return null;

  const existingSplits = guild.channels.cache.filter(
    c => c.type === ChannelType.GuildText && c.name.startsWith(`${source.name}-`),
  );
  const nextNumber = existingSplits.size + 2;

  const name = config.splitNameTemplate
    .replace('{name}', source.name)
    .replace('{number}', String(nextNumber));

  try {
    const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
    const newChannel = await guild.channels.create({
      name,
      type: ChannelType.GuildText,
      parent: source.parent,
      permissionOverwrites: source.permissionOverwrites.cache.map(o => ({
        id: o.id,
        allow: o.allow,
        deny: o.deny,
        type: o.type,
      })),
      topic: m.x3_chealth_split_topic({ name: source.name }, { locale }),
      reason: m.x3_chealth_split_reason({}, { locale }),
    });

    return newChannel.id;
  } catch (error) {
    logger.error('ChannelHealth', `Erreur lors du split de ${source.name}:`, error);
    return null;
  }
}

export async function archiveChannel(
  client: Client,
  guildId: string,
  channelId: string,
): Promise<boolean> {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return false;

  const channel = guild.channels.cache.get(channelId) as TextChannel | undefined;
  if (!channel || channel.type !== ChannelType.GuildText) return false;

  const config = await prisma.channelHealthConfig.findUnique({ where: { guildId } });
  if (!config) return false;

  let snapshotSaved = false;
  let moved = false;
  try {
    const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
    let archiveCategory: CategoryChannel | null = null;
    if (config.archiveCategoryId) {
      archiveCategory = guild.channels.cache.get(config.archiveCategoryId) as CategoryChannel | undefined ?? null;
    }

    if (!archiveCategory) {
      const existing = guild.channels.cache.find(
        c => c.type === ChannelType.GuildCategory && c.name.toLowerCase().includes('archives'),
      ) as CategoryChannel | undefined;

      if (existing) {
        archiveCategory = existing;
      } else {
        archiveCategory = await guild.channels.create({
          name: m.x3_chealth_archive_category_name({}, { locale }),
          type: ChannelType.GuildCategory,
          reason: m.x3_chealth_archive_category_reason({}, { locale }),
        });
        await prisma.channelHealthConfig.update({
          where: { guildId },
          data: { archiveCategoryId: archiveCategory.id },
        });
      }
    }

    // Déjà dans les archives : relever son état écraserait celui d'origine.
    if (channel.parentId === archiveCategory.id) return true;

    // Relevé avant le déplacement : `setParent` aligne les permissions du
    // salon sur celles de la catégorie d'archivage. Enregistré d'abord, pour
    // qu'un salon déplacé ait toujours de quoi être restauré.
    const snapshot = {
      channelName: channel.name,
      previousParentId: channel.parentId,
      // Rang parmi les salons de sa catégorie, celui qu'attend `setPosition`.
      previousPosition: channel.position,
      permissionOverwrites: serializeOverwrites(channel.permissionOverwrites.cache.values()),
      archivedAt: new Date(),
      restoredAt: null,
      restoredBy: null,
    };

    await prisma.channelHealthArchive.upsert({
      where: { guildId_channelId: { guildId, channelId } },
      create: { guildId, channelId, ...snapshot },
      update: snapshot,
    });
    snapshotSaved = true;

    await channel.setParent(archiveCategory.id, { reason: m.x3_chealth_archive_reason({}, { locale }) });
    moved = true;

    await channel.permissionOverwrites.edit(guild.roles.everyone, {
      SendMessages: false,
    });

    await channel.send({
      content: m.x3_chealth_archive_notice({}, { locale }),
    });

    return true;
  } catch (error) {
    logger.error('ChannelHealth', `Erreur lors de l'archivage de ${channel.name}:`, error);
    // Resté à sa place : il ne doit pas figurer parmi les salons archivés.
    if (snapshotSaved && !moved) {
      await prisma.channelHealthArchive.deleteMany({ where: { guildId, channelId } }).catch(() => undefined);
    }
    return false;
  }
}

export type RestoreArchivedChannelResult = 'restored' | 'not_found' | 'channel_gone' | 'failed';

/**
 * Remet un salon archivé par Kotbo dans sa catégorie d'origine, à sa place,
 * avec les permissions qu'il avait avant. Sa catégorie supprimée entre-temps,
 * il revient hors catégorie.
 */
export async function restoreArchivedChannel(
  client: Client,
  guildId: string,
  channelId: string,
  userId: string,
): Promise<RestoreArchivedChannelResult> {
  const archive = await prisma.channelHealthArchive.findFirst({
    where: { guildId, channelId, restoredAt: null },
  });
  if (!archive) return 'not_found';

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return 'failed';

  const channel = guild.channels.cache.get(channelId) as TextChannel | undefined;
  if (!channel) {
    await prisma.channelHealthArchive.deleteMany({ where: { guildId, channelId } });
    return 'channel_gone';
  }

  const parentId = archive.previousParentId;
  const parent = parentId && guild.channels.cache.get(parentId)?.type === ChannelType.GuildCategory ? parentId : null;

  try {
    // Sans `position` ici : discord.js la réglerait avant le changement de
    // catégorie, donc parmi les salons des archives.
    await channel.edit({
      parent,
      lockPermissions: false,
      permissionOverwrites: restorableOverwrites(
        parseArchivedOverwrites(archive.permissionOverwrites),
        (roleId) => guild.roles.cache.has(roleId),
      ),
      reason: 'Channel Health Monitor: restauration du salon archivé',
    });
  } catch (error) {
    logger.error('ChannelHealth', `Erreur lors de la restauration de ${channel.name}:`, error);
    return 'failed';
  }

  // Le salon est revenu ; une place approximative ne vaut pas un échec.
  await channel.setPosition(archive.previousPosition, { reason: 'Channel Health Monitor: restauration du salon archivé' })
    .catch((error) => logger.warn('ChannelHealth', `Place de ${channel.name} non rétablie:`, error));

  await prisma.channelHealthArchive.updateMany({
    where: { guildId, channelId },
    data: { restoredAt: new Date(), restoredBy: userId },
  });

  const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
  await channel.send({ content: m.chealth_restored_notice({}, { locale }) }).catch(() => undefined);

  return 'restored';
}

// ============================================================================
// CRON JOB - ANALYSE PÉRIODIQUE
// ============================================================================

/** Une alerte vient d'être créée : le déclencheur « Alerte de santé des salons » part sur elle. */
function publishHealthAlert(
  guildId: string,
  ch: ChannelHealthReport,
  status: 'OVERLOADED' | 'UNDERUSED' | 'DEAD',
  reason: string | null,
  applied: boolean,
): void {
  kotboEventBus.publish('channel:health-alert', {
    guildId,
    channelId: ch.channelId,
    status,
    reason: reason ?? '',
    messagesPerDay: Math.round(ch.avgMsgPerDay * 10) / 10,
    applied,
    timestamp: Date.now(),
  });
}

export async function runChannelHealthAnalysis(client: Client): Promise<void> {
  const configs = await prismaRead.channelHealthConfig.findMany({
    where: { enabled: true },
    select: { guildId: true },
  });

  for (const { guildId } of configs) {
    try {
      if (!(await isModuleEnabled(guildId, 'channel_health'))) continue;

      const summary = await analyzeGuildChannelHealth(client, guildId);
      if (!summary) continue;

      const config = await prismaRead.channelHealthConfig.findUnique({ where: { guildId } });
      if (!config) continue;
      const locale = await resolveGuildLocale(guildId, client.guilds.cache.get(guildId)?.preferredLocale);

      // Une action AUTO crée son alerte déjà APPLIED : une APPLIED récente
      // bloque, comme une PENDING, le temps d'une période d'analyse.
      const recentCutoff = new Date(Date.now() - config.analysisPeriodDays * 24 * 60 * 60 * 1000);
      const pendingOrRecent: Prisma.ChannelHealthAlertWhereInput[] = [
        { status: 'PENDING' },
        { status: 'APPLIED', createdAt: { gte: recentCutoff } },
      ];

      // Un salon restauré a été jugé utile par le staff : il n'est pas
      // reproposé à l'archivage avant une période d'analyse complète.
      const recentlyRestored = new Set(
        (await prismaRead.channelHealthArchive.findMany({
          where: { guildId, restoredAt: { gte: recentCutoff } },
          select: { channelId: true },
        })).map((archive) => archive.channelId),
      );

      for (const ch of summary.overloaded) {
        const existing = await prismaRead.channelHealthAlert.findFirst({
          where: {
            guildId,
            channelId: ch.channelId,
            type: { in: ['SPLIT_SUGGESTED', 'SPLIT_AUTO'] },
            OR: pendingOrRecent,
          },
        });
        if (existing) continue;

        const alertType = config.splitMode === 'AUTO' ? 'SPLIT_AUTO' : 'SPLIT_SUGGESTED';

        let resultChannelId: string | null = null;
        if (alertType === 'SPLIT_AUTO') {
          resultChannelId = await createSplitChannel(client, guildId, ch.channelId);
        }

        const alert = await prisma.channelHealthAlert.create({
          data: {
            guildId,
            channelId: ch.channelId,
            channelName: ch.channelName,
            type: alertType,
            status: resultChannelId ? 'APPLIED' : 'PENDING',
            avgMsgPerHour: ch.avgMsgPerHour,
            avgMsgPerDay: ch.avgMsgPerDay,
            uniqueUsersAvg: ch.uniqueUsersAvg,
            peakHour: ch.peakHour,
            analysisPeriod: summary.periodDays,
            confidence: ch.confidence,
            reason: m.x3_chealth_reason_overloaded({ perDay: ch.avgMsgPerDay.toFixed(0), users: ch.uniqueUsersAvg.toFixed(0) }, { locale }),
            resultChannelId,
            resolvedAt: resultChannelId ? new Date() : undefined,
          },
        });
        publishHealthAlert(guildId, ch, 'OVERLOADED', alert.reason, Boolean(resultChannelId));
      }

      for (const ch of [...summary.dead, ...summary.underused]) {
        if (recentlyRestored.has(ch.channelId)) continue;

        const existing = await prismaRead.channelHealthAlert.findFirst({
          where: {
            guildId,
            channelId: ch.channelId,
            type: { in: ['ARCHIVE_SUGGESTED', 'ARCHIVE_AUTO', 'MERGE_SUGGESTED'] },
            OR: pendingOrRecent,
          },
        });
        if (existing) continue;

        const isDead = ch.status === 'DEAD';
        const alertType = isDead && config.archiveMode === 'AUTO' ? 'ARCHIVE_AUTO' : 'ARCHIVE_SUGGESTED';

        let applied = false;
        if (alertType === 'ARCHIVE_AUTO') {
          applied = await archiveChannel(client, guildId, ch.channelId);
        }

        const alert = await prisma.channelHealthAlert.create({
          data: {
            guildId,
            channelId: ch.channelId,
            channelName: ch.channelName,
            type: alertType,
            status: applied ? 'APPLIED' : 'PENDING',
            avgMsgPerHour: ch.avgMsgPerHour,
            avgMsgPerDay: ch.avgMsgPerDay,
            uniqueUsersAvg: ch.uniqueUsersAvg,
            peakHour: ch.peakHour,
            analysisPeriod: summary.periodDays,
            confidence: ch.confidence,
            reason: isDead
              ? m.x3_chealth_reason_dead({ perDay: ch.avgMsgPerDay.toFixed(1), days: summary.periodDays }, { locale })
              : m.x3_chealth_reason_underused({ perDay: ch.avgMsgPerDay.toFixed(1), users: ch.uniqueUsersAvg.toFixed(0) }, { locale }),
            resolvedAt: applied ? new Date() : undefined,
          },
        });
        publishHealthAlert(guildId, ch, isDead ? 'DEAD' : 'UNDERUSED', alert.reason, applied);
      }

      // L'analyse tourne chaque nuit, le récap seulement le jour choisi, dans
      // le fuseau du serveur.
      const today = new BucketZoner(await resolveGuildTimezone(guildId)).fromDate(new Date()).weekday;
      if (config.alertChannelId && config.weeklyDigestEnabled && config.weeklyDigestDay === today) {
        await sendHealthDigest(client, guildId, summary, config.alertChannelId);
      }

      logger.info('ChannelHealth', `Analyse terminée pour ${guildId}: ${summary.overloaded.length} surchargés, ${summary.underused.length} sous-utilisés, ${summary.dead.length} morts`);
    } catch (error) {
      logger.error('ChannelHealth', `Erreur analyse pour guild ${guildId}:`, error);
    }
  }
}

// ============================================================================
// NOTIFICATION
// ============================================================================

async function sendHealthDigest(
  client: Client,
  guildId: string,
  summary: GuildHealthSummary,
  channelId: string,
): Promise<void> {
  if (summary.overloaded.length === 0 && summary.underused.length === 0 && summary.dead.length === 0) return;

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  const channel = guild.channels.cache.get(channelId) as TextChannel | undefined;
  if (!channel) return;

  const { EmbedBuilder } = await import('discord.js');
  const locale = await resolveGuildLocale(guildId, guild.preferredLocale);

  const embed = new EmbedBuilder()
    .setTitle(m.x3_chealth_digest_title({}, { locale }))
    .setColor(0x5865f2)
    .setTimestamp()
    .setFooter({ text: m.x3_chealth_digest_footer({ days: summary.periodDays }, { locale }) });

  if (summary.overloaded.length > 0) {
    embed.addFields({
      name: m.x3_chealth_digest_overloaded({ count: summary.overloaded.length }, { locale }),
      value: summary.overloaded
        .slice(0, 5)
        .map(c => m.x3_chealth_digest_overloaded_line({ name: c.channelName, perDay: c.avgMsgPerDay.toFixed(0), users: c.uniqueUsersAvg.toFixed(0), confidence: c.confidence }, { locale }))
        .join('\n'),
    });
  }

  if (summary.underused.length > 0) {
    embed.addFields({
      name: m.x3_chealth_digest_underused({ count: summary.underused.length }, { locale }),
      value: summary.underused
        .slice(0, 5)
        .map(c => m.x3_chealth_digest_underused_line({ name: c.channelName, perDay: c.avgMsgPerDay.toFixed(1), users: c.uniqueUsersAvg.toFixed(0) }, { locale }))
        .join('\n'),
    });
  }

  if (summary.dead.length > 0) {
    embed.addFields({
      name: m.x3_chealth_digest_dead({ count: summary.dead.length }, { locale }),
      value: summary.dead
        .slice(0, 5)
        .map(c => m.x3_chealth_digest_dead_line({ name: c.channelName, perDay: c.avgMsgPerDay.toFixed(2) }, { locale }))
        .join('\n'),
    });
  }

  embed.addFields({
    name: m.x3_chealth_digest_healthy_name({}, { locale }),
    value: m.x3_chealth_digest_healthy_value({ count: summary.healthy.length }, { locale }),
    inline: true,
  });

  try {
    await channel.send({ embeds: [embed] });
  } catch (error) {
    // Salon fermé au bot : un réglage du serveur, pas une panne à suivre.
    const code = (error as { code?: number }).code;
    logger[code === 50001 || code === 50013 ? 'warn' : 'error']('ChannelHealth', 'Erreur envoi digest:', error);
  }
}

// ============================================================================
// DASHBOARD DATA
// ============================================================================

export async function getChannelHealthDashboardData(guildId: string) {
  const [config, alerts, recentAlerts, archives] = await Promise.all([
    prismaRead.channelHealthConfig.findUnique({ where: { guildId } }),
    prismaRead.channelHealthAlert.findMany({
      where: { guildId, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    prismaRead.channelHealthAlert.findMany({
      where: { guildId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    prismaRead.channelHealthArchive.findMany({
      where: { guildId, restoredAt: null },
      orderBy: { archivedAt: 'desc' },
      take: 100,
      select: { channelId: true, channelName: true, archivedAt: true },
    }),
  ]);

  return { config, pendingAlerts: alerts, history: recentAlerts, archives };
}

export async function resolveHealthAlert(
  guildId: string,
  alertId: string,
  action: 'APPLIED' | 'DISMISSED',
  userId: string,
  note?: string,
): Promise<boolean> {
  try {
    // Le serveur fait partie du filtre : l'alerte d'un autre serveur se résolvait sinon en
    // connaissant son identifiant.
    const { count } = await prisma.channelHealthAlert.updateMany({
      where: { id: alertId, guildId },
      data: {
        status: action,
        resolvedBy: userId,
        resolvedAt: new Date(),
        resolvedNote: note,
      },
    });
    return count > 0;
  } catch {
    return false;
  }
}

export type ApplyHealthAlertResult = 'applied' | 'not_found' | 'not_pending' | 'failed';

/**
 * « Appliquer » une alerte en attente : archive ou découpe vraiment le salon,
 * puis la marque appliquée. L'alerte est réservée avant l'action, pour qu'un
 * double clic ne découpe pas deux fois ; si l'action échoue, elle redevient à
 * traiter.
 */
export async function applyHealthAlert(
  client: Client,
  guildId: string,
  alertId: string,
  userId: string,
  note?: string,
): Promise<ApplyHealthAlertResult> {
  const alert = await prisma.channelHealthAlert.findFirst({ where: { id: alertId, guildId } });
  if (!alert) return 'not_found';

  const { count } = await prisma.channelHealthAlert.updateMany({
    where: { id: alertId, guildId, status: 'PENDING' },
    data: { status: 'APPLIED', resolvedBy: userId, resolvedAt: new Date(), resolvedNote: note },
  });
  if (count === 0) return 'not_pending';

  let done = true;
  let resultChannelId: string | null = null;
  try {
    if (alert.type === 'ARCHIVE_SUGGESTED') {
      done = await archiveChannel(client, guildId, alert.channelId);
    } else if (alert.type === 'SPLIT_SUGGESTED') {
      resultChannelId = await createSplitChannel(client, guildId, alert.channelId);
      done = resultChannelId !== null;
    }
  } catch (error) {
    logger.error('ChannelHealth', `Erreur en appliquant l'alerte ${alertId}:`, error);
    done = false;
  }

  if (!done) {
    await prisma.channelHealthAlert.updateMany({
      where: { id: alertId, guildId },
      data: { status: 'PENDING', resolvedBy: null, resolvedAt: null, resolvedNote: null },
    });
    return 'failed';
  }

  if (resultChannelId) {
    await prisma.channelHealthAlert.updateMany({ where: { id: alertId, guildId }, data: { resultChannelId } });
  }
  return 'applied';
}

export async function upsertChannelHealthConfig(
  guildId: string,
  data: Record<string, unknown>,
) {
  const create: Record<string, unknown> = { guildId, ...data };

  if (!Array.isArray(create.excludedChannelIds)) {
    // Le honeypot est volontairement désert : sans exclusion il ressortirait
    // toujours en DEAD. L'admin peut le retirer de la liste s'il le souhaite.
    const honeypotChannelId = (await prismaRead.guild.findUnique({
      where: { id: guildId },
      select: { honeypotChannelId: true },
    }))?.honeypotChannelId;
    if (honeypotChannelId) create.excludedChannelIds = [honeypotChannelId];
  }

  return prisma.channelHealthConfig.upsert({
    where: { guildId },
    create: create as Prisma.ChannelHealthConfigUncheckedCreateInput,
    update: data as Prisma.ChannelHealthConfigUncheckedUpdateInput,
  });
}
