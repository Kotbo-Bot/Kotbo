/**
 * Transparence de la modération.
 *
 * - Récap périodique : chaque semaine (7 derniers jours) ou chaque mois (mois
 *   écoulé), publié à l'heure locale du serveur ; `/modrecap` le montre à la demande.
 * - Modlog public : chaque sanction publiée dans un salon public, filtrée par
 *   type et par source. Jamais de preuve ni de donnée privée : la raison n'est
 *   montrée que si le serveur l'a choisi, et seulement pour une sanction manuelle.
 *
 * L'abonnement à `sanction:applied` ferme aussi les incidents de signalement
 * ouverts contre le membre sanctionné.
 */
import { ChannelType, EmbedBuilder, PermissionFlagsBits, type Client, type Guild } from 'discord.js';
import type { SanctionAppliedEvent } from '@kotbo/core';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { COLORS } from '../../utils/embeds.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import { resolveGuildTimezone, zonedTimeToInstant } from '../../utils/timezone.js';
import * as m from '../../lib/paraglide/messages.js';
import { BucketZoner } from '../analytics/zonedBuckets.js';
import { computeNextRun, reportRange } from '../analytics/analyticsReportService.js';
import { classifySanctionSource, matchesModlogFilters, publicReason, type SanctionSource } from './modTransparencyPolicy.js';
import { PREVENTIVE_REASON_PREFIX, closeIncidentsOnSanction } from './reportService.js';

type Frequency = 'weekly' | 'monthly';
const frequencyOf = (value: string | null | undefined): Frequency => (value === 'monthly' ? 'monthly' : 'weekly');

const typeLabel = (type: string, locale: BotLocale) => {
  const key = `mtr_type_${type}` as keyof typeof m;
  return typeof m[key] === 'function' ? (m[key] as (i: object, o: { locale: BotLocale }) => string)({}, { locale }) : type;
};
const sourceLabel = (source: SanctionSource, locale: BotLocale) =>
  (m[`mtr_src_${source}` as keyof typeof m] as (i: object, o: { locale: BotLocale }) => string)({}, { locale });

/** Bornes de la dernière période complète, à l'heure locale du serveur. */
export function lastPeriod(frequency: Frequency, timezone: string, now: Date) {
  const range = reportRange(frequency, new BucketZoner(timezone).fromDate(now).dateKey);
  const instant = (key: string, addDay = 0) => {
    const [y, mo, d] = key.split('-').map(Number) as [number, number, number];
    return zonedTimeToInstant(Date.UTC(y, mo - 1, d + addDay), timezone);
  };
  return { startKey: range.start, endKey: range.end, start: instant(range.start), end: instant(range.end, 1) };
}

export async function buildRecapEmbed(client: Client, guildId: string, frequency: Frequency, now = new Date()): Promise<EmbedBuilder> {
  const [timezone, locale] = await Promise.all([resolveGuildTimezone(guildId), resolveGuildLocale(guildId)]);
  const period = lastPeriod(frequency, timezone, now);
  const inRange = { gte: period.start, lt: period.end };

  const [sanctions, received, accepted, refused] = await Promise.all([
    prisma.sanction.findMany({ where: { guildId, createdAt: inRange }, select: { type: true, moderatorUserId: true, reason: true }, take: 20_000 }),
    prisma.memberReport.count({ where: { guildId, createdAt: inRange } }),
    prisma.memberReport.count({ where: { guildId, status: 'RESOLVED', handledAt: inRange } }),
    prisma.memberReport.count({ where: { guildId, status: 'DISMISSED', handledAt: inRange } }),
  ]);

  const byType = new Map<string, number>();
  const bySource = new Map<SanctionSource, number>();
  for (const s of sanctions) {
    byType.set(s.type, (byType.get(s.type) ?? 0) + 1);
    const source = classifySanctionSource(s.moderatorUserId, client.user?.id, s.reason);
    bySource.set(source, (bySource.get(source) ?? 0) + 1);
  }
  const lines = <K>(map: Map<K, number>, label: (k: K) => string) =>
    [...map.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `**${n}** · ${label(k)}`).join('\n') || m.mtr_none({}, { locale });

  const fmt = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { dateStyle: 'medium', timeZone: 'UTC' });
  const day = (key: string) => fmt.format(new Date(`${key}T12:00:00Z`));
  const guildName = client.guilds.cache.get(guildId)?.name;

  return new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(m.mtr_recap_title({ period: frequency === 'monthly' ? m.mtr_period_monthly({}, { locale }) : m.mtr_period_weekly({}, { locale }) }, { locale }))
    .setDescription(m.mtr_recap_range({ start: day(period.startKey), end: day(period.endKey) }, { locale }))
    .addFields(
      { name: m.mtr_field_sanctions({ count: sanctions.length }, { locale }), value: lines(byType, (t) => typeLabel(t, locale)), inline: true },
      { name: m.mtr_field_sources({}, { locale }), value: lines(bySource, (s) => sourceLabel(s, locale)), inline: true },
      { name: m.mtr_field_reports({}, { locale }), value: m.mtr_reports_line({ received, accepted, refused }, { locale }) },
    )
    .setFooter(guildName ? { text: guildName } : null)
    .setTimestamp(now);
}

/** Cron : publie les récaps arrivés à échéance. */
export async function runModerationRecaps(client: Client, now = new Date()): Promise<void> {
  const due = await prisma.modTransparencyConfig.findMany({
    where: { recapEnabled: true, recapChannelId: { not: null }, OR: [{ recapNextRunAt: null }, { recapNextRunAt: { lte: now } }] },
    take: 200,
  });
  for (const config of due) {
    const guild = client.guilds.cache.get(config.guildId);
    if (!guild) continue;
    try {
      const timing = { frequency: frequencyOf(config.recapFrequency), weekday: config.recapWeekday, monthDay: config.recapMonthDay, hour: config.recapHour };
      const timezone = await resolveGuildTimezone(config.guildId);
      // Première activation : on attend la prochaine échéance au lieu de publier tout de suite.
      const firstRun = !config.recapNextRunAt;
      // La date suivante est posée avant l'envoi : un échec ne renvoie pas le récap en boucle.
      await prisma.modTransparencyConfig.update({ where: { guildId: config.guildId }, data: { recapNextRunAt: computeNextRun(timing, timezone, now) } });
      if (firstRun) continue;
      const channel = await guild.channels.fetch(config.recapChannelId!).catch(() => null);
      if (!channel?.isTextBased()) continue;
      await channel.send({ embeds: [await buildRecapEmbed(client, config.guildId, timing.frequency, now)], allowedMentions: { parse: [] } });
    } catch (err) {
      logger.error('ModTransparency', `Récap impossible pour ${config.guildId} :`, err);
    }
  }
}

/** Échéance à recalculer après un changement de calendrier. */
export async function nextRecapRun(guildId: string, timing: { frequency: string; weekday: number; monthDay: number; hour: number }): Promise<Date> {
  return computeNextRun({ ...timing, frequency: frequencyOf(timing.frequency) }, await resolveGuildTimezone(guildId), new Date());
}

function durationLabel(seconds: number, locale: BotLocale): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const min = Math.floor((seconds % 3600) / 60);
  const parts = [d && `${d} ${locale === 'fr' ? 'j' : 'd'}`, h && `${h} h`, min && `${min} min`].filter(Boolean);
  return parts.join(' ') || `${seconds} s`;
}

/** Publie une sanction dans le modlog public si le serveur l'a activé et qu'elle passe les filtres. */
export async function publishModlogEntry(client: Client, event: Pick<SanctionAppliedEvent, 'guildId' | 'targetId' | 'targetTag' | 'moderatorId' | 'moderatorTag' | 'type' | 'reason' | 'duration'>): Promise<void> {
  if (event.reason?.startsWith(PREVENTIVE_REASON_PREFIX)) return;
  const config = await prisma.modTransparencyConfig.findUnique({ where: { guildId: event.guildId } });
  if (!config?.modlogEnabled || !config.modlogChannelId) return;
  const source = classifySanctionSource(event.moderatorId, client.user?.id, event.reason);
  if (!matchesModlogFilters(config.modlogTypes, config.modlogSources, event.type, source)) return;

  const guild = client.guilds.cache.get(event.guildId);
  const channel = guild ? await guild.channels.fetch(config.modlogChannelId).catch(() => null) : null;
  if (!channel?.isTextBased()) return;

  const locale = await resolveGuildLocale(event.guildId, guild?.preferredLocale);
  const embed = new EmbedBuilder()
    .setColor(event.type === 'WARN' ? COLORS.warning : COLORS.danger)
    .setTitle(typeLabel(event.type, locale))
    .addFields(
      { name: m.mtr_modlog_member({}, { locale }), value: `<@${event.targetId}>${event.targetTag ? ` · ${event.targetTag}` : ''}`, inline: true },
      { name: m.mtr_modlog_source({}, { locale }), value: sourceLabel(source, locale), inline: true },
    )
    .setTimestamp();
  if (event.duration) embed.addFields({ name: m.mtr_modlog_duration({}, { locale }), value: durationLabel(event.duration, locale), inline: true });
  if (config.modlogShowModerator && source === 'MANUAL') {
    embed.addFields({ name: m.mtr_modlog_moderator({}, { locale }), value: `<@${event.moderatorId}>`, inline: true });
  }
  const reason = config.modlogShowReason ? publicReason(source, event.reason) : null;
  if (reason) embed.addFields({ name: m.mtr_modlog_reason({}, { locale }), value: reason });

  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
}

/**
 * Crée en un clic un salon en lecture seule pour le modlog ou le récap : seul
 * Kotbo y écrit, tout le monde le lit.
 */
export async function createReadOnlyChannel(guild: Guild): Promise<string> {
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const me = guild.members.me ?? (await guild.members.fetchMe());
  const channel = await guild.channels.create({
    name: m.mtr_channel_name({}, { locale }),
    type: ChannelType.GuildText,
    topic: m.mtr_channel_topic({}, { locale }),
    permissionOverwrites: [
      {
        id: guild.roles.everyone.id,
        deny: [
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.SendMessagesInThreads,
          PermissionFlagsBits.CreatePublicThreads,
          PermissionFlagsBits.CreatePrivateThreads,
          PermissionFlagsBits.AddReactions,
        ],
      },
      { id: me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks] },
    ],
    reason: 'Kotbo : salon de transparence de la modération',
  });
  return channel.id;
}

/** Modlog public et fermeture des incidents de signalement à chaque sanction. */
export function registerModTransparencySubscribers(client: Client): void {
  kotboEventBus.subscribe(
    'sanction:applied',
    async (event) => {
      await publishModlogEntry(client, event).catch((err) => logger.warn('ModTransparency', `Modlog public en échec : ${String(err)}`));
      await closeIncidentsOnSanction(client, event).catch((err) => logger.warn('Reports', `Fermeture des incidents en échec : ${String(err)}`));
    },
    'mod-transparency',
  );
}
