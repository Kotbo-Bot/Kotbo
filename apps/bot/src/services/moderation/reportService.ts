/**
 * Signalements des membres, regroupés en incidents.
 *
 * Plusieurs signalements contre le même membre rejoignent un incident ouvert
 * (selon `reportsGrouping`). Chaque incident a un message dans le salon staff
 * et, si activé, un fil : carte du membre, un en-tête par signalement et le
 * contexte du salon (messages supprimés compris quand le journal des messages
 * est actif). Le staff l'accepte ou le refuse d'un geste ; une sanction du
 * membre le ferme d'elle-même. Les membres du rôle de confiance peuvent poser
 * un timeout préventif de 24 h, réécrit si l'incident est accepté et levé s'il
 * est refusé. Les signalants refusés trop souvent sont marqués, bloqués ou
 * sanctionnés selon `reportsAbuseAction`.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type Client,
  type Guild,
  type GuildTextBasedChannel,
  type User,
} from 'discord.js';
import type { MemberReport, RaidProtectionConfig, ReportIncident } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { withLock } from '../../utils/keyedLock.js';
import { COLORS, truncate } from '../../utils/embeds.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { notify } from '../notifications/notifyService.js';
import { getRaidProtectionConfig } from './raidProtectionService.js';
import { getChannelSnipes } from './messageSnipeCache.js';
import {
  ABUSE_ACTIONS,
  GROUPING_MODES,
  NOTIFY_LEVELS,
  PREVENTIVE_TIMEOUT_MS,
  REFUSAL_NOTE_MAX,
  REPORT_CATEGORIES,
  cleanReason,
  pickIncidentToMerge,
  pickOne,
  planLegacyDecision,
  reporterAbuseVerdict,
  type ReportCategory,
} from './reportIncidentPolicy.js';

/** Préfixe des raisons de timeout préventif : la fermeture auto et le modlog public l'ignorent. */
export const PREVENTIVE_REASON_PREFIX = '[Signalement]';

const reportCooldowns = new Map<string, number>(); // `${guildId}:${userId}` -> timestamp du dernier report
const CONTEXT_MESSAGES = 8;
const ABUSE_TIMEOUT_MS = 3600 * 1000;

export type CreateReportResult =
  | { ok: true; report: MemberReport; incident: ReportIncident; merged: boolean; preventive: boolean }
  | { ok: false; error: 'DISABLED' | 'NO_CHANNEL' | 'COOLDOWN' | 'SELF_REPORT' | 'BLOCKED'; retryInSec?: number };

type Outcome = 'ACCEPTED' | 'REFUSED' | 'CLOSED';

/** Vrai si le membre a le rôle de confiance des signalements. */
export async function isTrustedReporter(guild: Guild, userId: string, config: RaidProtectionConfig | null): Promise<boolean> {
  if (!config?.reportsTrustedRoleId) return false;
  const member = await guild.members.fetch(userId).catch(() => null);
  return member?.roles.cache.has(config.reportsTrustedRoleId) ?? false;
}

export async function createMemberReport(params: {
  client: Client;
  guild: Guild;
  reporter: User;
  targetId: string;
  reason: string;
  category?: ReportCategory;
  urgent?: boolean;
  preventive?: boolean;
  channelId?: string;
  messageId?: string;
  messageContent?: string;
}): Promise<CreateReportResult> {
  const { client, guild, reporter, targetId } = params;

  const config = await getRaidProtectionConfig(guild.id);
  if (!config?.reportsEnabled) return { ok: false, error: 'DISABLED' };
  if (!config.reportsChannelId) return { ok: false, error: 'NO_CHANNEL' };
  if (targetId === reporter.id) return { ok: false, error: 'SELF_REPORT' };

  const flag = await prisma.reportReporterFlag.findUnique({ where: { guildId_userId: { guildId: guild.id, userId: reporter.id } } });
  if (flag?.blocked) return { ok: false, error: 'BLOCKED' };

  // Anti-abus : cooldown par membre
  const cooldownKey = `${guild.id}:${reporter.id}`;
  const last = reportCooldowns.get(cooldownKey) ?? 0;
  const elapsed = (Date.now() - last) / 1000;
  if (elapsed < config.reportsCooldownSec) {
    return { ok: false, error: 'COOLDOWN', retryInSec: Math.ceil(config.reportsCooldownSec - elapsed) };
  }
  reportCooldowns.set(cooldownKey, Date.now());

  // Urgence et timeout préventif : réservés au rôle de confiance, vérifié ici et non au formulaire.
  const trusted = (params.urgent || params.preventive) && (await isTrustedReporter(guild, reporter.id, config));
  const preventive = Boolean(trusted && params.preventive);
  const urgent = Boolean(trusted && (params.urgent || preventive));
  const category = params.messageId ? 'MESSAGE' : pickOne(REPORT_CATEGORIES, params.category, 'OTHER');
  const reason = cleanReason(params.reason) || '-';

  // Deux signalements simultanés contre un membre : le second attend l'incident et le message du premier.
  return withLock<CreateReportResult>(`report:${targetId}`, async () => {
    const now = new Date();
    const candidates = await prisma.reportIncident.findMany({ where: { guildId: guild.id, targetId, status: 'OPEN' } });
    const existing = pickIncidentToMerge(pickOne(GROUPING_MODES, config.reportsGrouping, 'TARGET'), config.reportsGroupingWindowH, candidates, now);

    // Tranché entre-temps par le staff : le signalement ouvre un nouvel incident.
    const joined = existing
      ? await prisma.reportIncident.updateMany({ where: { id: existing.id, status: 'OPEN' }, data: { lastReportAt: now, ...(urgent ? { urgent } : {}) } })
      : null;
    const merged = !!joined?.count;
    const incident = merged
      ? (await prisma.reportIncident.findUnique({ where: { id: existing!.id } }))!
      : await prisma.reportIncident.create({ data: { guildId: guild.id, targetId, urgent, lastReportAt: now } });

    const report = await prisma.memberReport.create({
      data: {
        guildId: guild.id,
        reporterId: reporter.id,
        targetId,
        reason,
        category,
        urgent,
        incidentId: incident.id,
        channelId: params.channelId ?? null,
        messageId: params.messageId ?? null,
        messageContent: params.messageContent ? truncate(params.messageContent, 1000) : null,
      },
    });

    let appliedPreventive = false;
    if (preventive && !incident.preventiveSanctionId) {
      appliedPreventive = await applyPreventiveTimeout(client, guild, incident.id, targetId, reporter, reason);
    }

    const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
    await publishIncident(client, guild, config, incident.id, report, !merged, locale).catch((err) =>
      logger.error('Reports', `Impossible de publier l'incident ${incident.id}`, err),
    );

    return { ok: true, report, incident, merged, preventive: appliedPreventive };
  });
}

async function applyPreventiveTimeout(client: Client, guild: Guild, incidentId: string, targetId: string, reporter: User, reason: string): Promise<boolean> {
  const member = await guild.members.fetch(targetId).catch(() => null);
  if (!member?.moderatable) return false;
  // Un modérateur a déjà posé plus long : le préventif le raccourcirait.
  if ((member.communicationDisabledUntilTimestamp ?? 0) > Date.now() + PREVENTIVE_TIMEOUT_MS) return false;
  try {
    const { registerTimeoutSanction } = await import('./sanctionService.js');
    const sanction = await registerTimeoutSanction({
      guildId: guild.id,
      target: { id: targetId, tag: member.user.tag },
      // Posé au nom du bot : le membre de confiance n'est pas modérateur et ne doit
      // pas recevoir le rappel de rapport de sanction ; il reste nommé dans la raison.
      moderator: { id: client.user!.id, tag: client.user!.tag },
      reason: `${PREVENTIVE_REASON_PREFIX} @${reporter.username} : ${truncate(reason, 300)}`,
      durationMs: PREVENTIVE_TIMEOUT_MS,
      member,
      client,
      isSync: true,
    });
    await prisma.reportIncident.update({ where: { id: incidentId }, data: { preventiveSanctionId: sanction.id } });
    return true;
  } catch (err) {
    logger.warn('Reports', `Timeout préventif impossible sur ${targetId}: ${String(err)}`);
    return false;
  }
}

const CATEGORY_LABEL: Record<string, (locale: BotLocale) => string> = {
  MESSAGE: (locale) => m.rpi_cat_message({}, { locale }),
  PROFILE: (locale) => m.rpi_cat_profile({}, { locale }),
  VOICE: (locale) => m.rpi_cat_voice({}, { locale }),
  DM: (locale) => m.rpi_cat_dm({}, { locale }),
  SCAM: (locale) => m.rpi_cat_scam({}, { locale }),
  OTHER: (locale) => m.rpi_cat_other({}, { locale }),
};

export function categoryLabel(category: string, locale: BotLocale): string {
  return (CATEGORY_LABEL[category] ?? CATEGORY_LABEL.OTHER!)(locale);
}

async function buildIncidentEmbed(client: Client, incident: ReportIncident, anonymous: boolean, locale: BotLocale): Promise<EmbedBuilder> {
  const [reports, flagged] = await Promise.all([
    prisma.memberReport.findMany({ where: { incidentId: incident.id }, orderBy: { createdAt: 'desc' }, take: 25 }),
    prisma.reportReporterFlag.findMany({ where: { guildId: incident.guildId }, select: { userId: true } }),
  ]);
  const flaggedIds = new Set(flagged.map((f) => f.userId));
  const reporters = [...new Set(reports.map((r) => r.reporterId))];
  const reporterText = anonymous
    ? m.rpi_anonymous({ count: reporters.length }, { locale })
    : reporters.slice(0, 10).map((id) => `<@${id}>${flaggedIds.has(id) ? ' ⚠️' : ''}`).join(', ');

  const embed = new EmbedBuilder()
    .setColor(incident.urgent ? COLORS.danger : COLORS.warning)
    .setTitle(m.rpi_incident_title({ count: reports.length }, { locale }))
    .addFields(
      { name: m.rpi_field_target({}, { locale }), value: `<@${incident.targetId}> (\`${incident.targetId}\`)`, inline: true },
      { name: m.rpi_field_reporters({}, { locale }), value: reporterText || '-', inline: true },
      {
        name: m.rpi_field_reasons({}, { locale }),
        value: truncate(reports.slice(0, 5).map((r) => `• **${categoryLabel(r.category, locale)}** : ${truncate(r.reason, 180)}`).join('\n'), 1024) || '-',
      },
    )
    .setFooter({ text: `Incident ${incident.id}` })
    .setTimestamp(incident.createdAt);

  if (incident.urgent) embed.setDescription(m.rpi_urgent_banner({}, { locale }));
  if (incident.preventiveSanctionId) embed.addFields({ name: m.rpi_field_preventive({}, { locale }), value: m.rpi_preventive_applied({}, { locale }) });
  if (!anonymous && reporters.some((id) => flaggedIds.has(id))) embed.addFields({ name: '⚠️', value: m.rpi_flagged_note({}, { locale }) });

  const withMessage = reports.find((r) => r.messageId && r.channelId);
  if (withMessage) {
    // En réseau, l'incident porte le serveur principal, pas celui du message.
    const channel = client.channels.cache.get(withMessage.channelId!);
    const messageGuildId = channel && 'guildId' in channel && channel.guildId ? channel.guildId : incident.guildId;
    embed.addFields({
      name: m.rpi_field_message({}, { locale }),
      value: `[${m.rpi_jump({}, { locale })}](https://discord.com/channels/${messageGuildId}/${withMessage.channelId}/${withMessage.messageId})${withMessage.messageContent ? `\n>>> ${truncate(withMessage.messageContent, 400)}` : ''}`,
    });
  }
  return embed;
}

function decisionRow(incidentId: string, locale: BotLocale) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`rprot:incident_accept:${incidentId}`).setLabel(m.rpi_btn_accept({}, { locale })).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`rprot:incident_refuse:${incidentId}`).setLabel(m.rpi_btn_refuse({}, { locale })).setStyle(ButtonStyle.Secondary),
  );
}

async function fetchTextChannel(guild: Guild, channelId: string | null): Promise<GuildTextBasedChannel | null> {
  if (!channelId) return null;
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  return channel?.isTextBased() ? channel : null;
}

/** Salon ou fil de l'incident : en réseau, il peut être sur un autre serveur que celui de la demande. */
async function fetchIncidentChannel(client: Client, channelId: string | null): Promise<GuildTextBasedChannel | null> {
  if (!channelId) return null;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  return channel && !channel.isDMBased() && channel.isTextBased() ? channel : null;
}

async function publishIncident(
  client: Client,
  guild: Guild,
  config: RaidProtectionConfig,
  incidentId: string,
  report: MemberReport,
  isNew: boolean,
  locale: BotLocale,
): Promise<void> {
  const incident = await prisma.reportIncident.findUnique({ where: { id: incidentId } });
  if (!incident) return;
  const embed = await buildIncidentEmbed(client, incident, config.reportsAnonymous, locale);
  const pingRole = report.urgent && config.reportsModRoleId ? config.reportsModRoleId : null;
  const ping = pingRole ? { content: `<@&${pingRole}> ${m.rpi_urgent_ping({}, { locale })}`, allowedMentions: { roles: [pingRole] } } : null;

  let thread = await fetchIncidentChannel(client, incident.threadId);

  if (isNew || !incident.messageId) {
    const channel = await fetchTextChannel(guild, config.reportsChannelId);
    if (!channel) return;
    const message = await channel.send({
      content: ping?.content,
      embeds: [embed],
      components: [decisionRow(incident.id, locale)],
      allowedMentions: ping?.allowedMentions ?? { parse: [] },
    });
    let threadId: string | null = null;
    if (config.reportsThreads) {
      const target = await client.users.fetch(incident.targetId).catch(() => null);
      const created = await message
        .startThread({ name: truncate(m.rpi_thread_name({ user: target?.username ?? incident.targetId }, { locale }), 100), autoArchiveDuration: 10080 })
        .catch(() => null);
      if (created) {
        threadId = created.id;
        thread = created;
        await created.send({ embeds: [await buildMemberCard(client, guild, incident.targetId, locale)], allowedMentions: { parse: [] } }).catch(() => null);
      }
    }
    await prisma.reportIncident.update({ where: { id: incident.id }, data: { channelId: channel.id, messageId: message.id, threadId } });
  } else {
    const channel = await fetchIncidentChannel(client, incident.channelId);
    const message = channel ? await channel.messages.fetch(incident.messageId).catch(() => null) : null;
    // Les boutons sont renvoyés avec le contenu : une modification les effacerait sinon.
    await message?.edit({ embeds: [embed], components: incident.status === 'OPEN' ? [decisionRow(incident.id, locale)] : [] }).catch(() => null);
    // Signalement urgent sur un incident existant : le rôle de modération est re-mentionné.
    if (ping) await (thread ?? channel)?.send({ ...ping }).catch(() => null);
  }

  if (thread) {
    await thread.send({ content: await reportHeader(report, config.reportsAnonymous, locale), allowedMentions: { parse: [] } }).catch(() => null);
    const context = await contextLines(guild, report, locale);
    if (context) await thread.send({ content: context, allowedMentions: { parse: [] } }).catch(() => null);
  }
}

async function reportHeader(report: MemberReport, anonymous: boolean, locale: BotLocale): Promise<string> {
  const who = anonymous ? m.rpi_someone({}, { locale }) : `<@${report.reporterId}>`;
  const urgent = report.urgent ? ' 🚨' : '';
  return truncate(`### ${m.rpi_header({ who, category: categoryLabel(report.category, locale) }, { locale })}${urgent}\n> ${truncate(report.reason, 900)}`, 2000);
}

/**
 * Derniers messages du salon signalé (supprimés compris si le journal des
 * messages est actif), ou du membre signalé pour un signalement de profil.
 */
async function contextLines(guild: Guild, report: MemberReport, locale: BotLocale): Promise<string | null> {
  const where = report.channelId
    ? { guildId: guild.id, channelId: report.channelId, createdAt: { lte: report.createdAt } }
    : { guildId: guild.id, authorId: report.targetId };
  const logged = await prisma.messageLog
    .findMany({ where, orderBy: { createdAt: 'desc' }, take: CONTEXT_MESSAGES, select: { authorName: true, content: true, createdAt: true, deletedAt: true } })
    .catch(() => []);

  let lines = logged.reverse().map((row) => ({ author: row.authorName, content: row.content, at: row.createdAt, deleted: Boolean(row.deletedAt) }));
  if (lines.length === 0 && report.channelId) {
    // Sans journal, seuls les messages encore présents sont lisibles.
    const channel = await fetchTextChannel(guild, report.channelId);
    const live = channel ? await channel.messages.fetch({ limit: CONTEXT_MESSAGES }).catch(() => null) : null;
    lines = live ? [...live.values()].reverse().map((msg) => ({ author: msg.author.username, content: msg.content, at: msg.createdAt, deleted: false })) : [];
    // Le cache en mémoire (opt-in) garde les messages supprimés des 30 dernières minutes.
    const deleted = getChannelSnipes(report.channelId, 'deleted').map((e) => ({ author: e.authorTag, content: e.content, at: new Date(e.at), deleted: true }));
    lines = [...lines, ...deleted].sort((a, b) => a.at.getTime() - b.at.getTime()).slice(-CONTEXT_MESSAGES);
  }
  if (lines.length === 0) return null;

  const body = lines
    .map((line) => `${line.deleted ? '🗑️ ' : ''}<t:${Math.floor(line.at.getTime() / 1000)}:t> **${truncate(line.author, 32)}** : ${truncate(line.content.replace(/\s+/g, ' '), 160) || '*…*'}`)
    .join('\n');
  return truncate(`**${report.channelId ? m.rpi_context_channel({}, { locale }) : m.rpi_context_member({}, { locale })}**\n${body}`, 2000);
}

async function buildMemberCard(client: Client, guild: Guild, targetId: string, locale: BotLocale): Promise<EmbedBuilder> {
  const [user, member, sanctions, pastIncidents] = await Promise.all([
    client.users.fetch(targetId).catch(() => null),
    guild.members.fetch(targetId).catch(() => null),
    prisma.sanction.count({ where: { guildId: guild.id, targetUserId: targetId, archivedAt: null } }),
    prisma.reportIncident.count({ where: { guildId: guild.id, targetId, status: { in: ['ACCEPTED', 'CLOSED'] } } }),
  ]);
  const ts = (d: Date | null | undefined) => (d ? `<t:${Math.floor(d.getTime() / 1000)}:R>` : '-');
  const embed = new EmbedBuilder()
    .setColor(COLORS.info)
    .setTitle(m.rpi_card_title({}, { locale }))
    .setDescription(`<@${targetId}> · ${user ? `@${user.username}` : targetId}`)
    .addFields(
      { name: m.rpi_card_created({}, { locale }), value: ts(user?.createdAt), inline: true },
      { name: m.rpi_card_joined({}, { locale }), value: member ? ts(member.joinedAt) : m.rpi_card_left({}, { locale }), inline: true },
      { name: m.rpi_card_sanctions({}, { locale }), value: String(sanctions), inline: true },
      { name: m.rpi_card_past({}, { locale }), value: String(pastIncidents), inline: true },
    );
  if (user) embed.setThumbnail(user.displayAvatarURL({ size: 128 }));
  return embed;
}

/**
 * Traite un incident : accepté ou refusé par le staff, ou fermé par une
 * sanction du membre. Rend null si l'incident n'était plus ouvert.
 */
export async function settleIncident(params: {
  client: Client;
  guildId: string;
  incidentId: string;
  outcome: Outcome;
  moderator: { id: string; tag: string };
  note?: string | null;
  sanctionId?: string;
}): Promise<ReportIncident | null> {
  const { client, guildId, incidentId, outcome, moderator } = params;
  const note = params.note ? cleanReason(params.note, REFUSAL_NOTE_MAX) : null;
  const now = new Date();

  // Transition gardée par le statut : deux modérateurs qui cliquent ensemble ne traitent qu'une fois.
  const claimed = await prisma.reportIncident.updateMany({
    where: { id: incidentId, guildId, status: 'OPEN' },
    data: { status: outcome, handledById: moderator.id, handledAt: now, note, closedBySanctionId: params.sanctionId ?? null },
  });
  if (claimed.count === 0) return null;
  const incident = (await prisma.reportIncident.findUnique({ where: { id: incidentId } }))!;
  const accepted = outcome !== 'REFUSED';

  await prisma.memberReport.updateMany({
    where: { incidentId, status: 'PENDING' },
    data: { status: accepted ? 'RESOLVED' : 'DISMISSED', handledById: moderator.id, handledAt: now },
  });

  const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId).catch(() => null));
  const config = await getRaidProtectionConfig(guildId);
  const locale = await resolveGuildLocale(guildId, guild?.preferredLocale);

  if (incident.preventiveSanctionId) {
    await settlePreventive(client, incident, accepted, moderator, locale).catch((err) => logger.warn('Reports', `Sanction préventive ${incident.preventiveSanctionId}: ${String(err)}`));
  }
  await freezeIncidentMessage(client, incident, config?.reportsAnonymous ?? false, locale).catch(() => null);

  const reporters = await prisma.memberReport.findMany({ where: { incidentId }, distinct: ['reporterId'], select: { reporterId: true } });
  const level = pickOne(NOTIFY_LEVELS, config?.reportsNotifyReporter, 'VERDICT');
  if (level !== 'OFF') {
    const message = reporterNotice(level, accepted, note, guild?.name ?? guildId, locale);
    await Promise.allSettled(
      reporters.map(({ reporterId }) =>
        notify({
          guildId,
          userId: reporterId,
          kind: 'moderation.report_update',
          title: m.rpi_dm_title({}, { locale }),
          message,
          severity: 'INFO',
        }),
      ),
    );
  }

  if (!accepted && guild && config) {
    for (const { reporterId } of reporters) {
      await checkReporterAbuse(client, guild, config, reporterId).catch((err) => logger.warn('Reports', `Contrôle du signalant ${reporterId}: ${String(err)}`));
    }
  }

  return incident;
}

export function reporterNotice(level: string, accepted: boolean, note: string | null, guildName: string, locale: BotLocale): string {
  if (level === 'HANDLED') return m.rpi_dm_handled({ guild: guildName }, { locale });
  const verdict = accepted ? m.rpi_dm_accepted({ guild: guildName }, { locale }) : m.rpi_dm_refused({ guild: guildName }, { locale });
  return level === 'DETAILED' && !accepted && note ? `${verdict}\n${m.rpi_dm_note({ note }, { locale })}` : verdict;
}

async function settlePreventive(
  client: Client,
  incident: ReportIncident,
  accepted: boolean,
  moderator: { id: string; tag: string },
  locale: BotLocale,
): Promise<void> {
  const sanctionId = incident.preventiveSanctionId!;
  const sanction = await prisma.sanction.findUnique({ where: { id: sanctionId } });
  if (!sanction) return;
  if (accepted) {
    // Réécrite : elle devient la sanction du modérateur qui a validé l'incident,
    // et rejoint alors le modlog public qu'elle avait sauté.
    const updated = await prisma.sanction.update({
      where: { id: sanctionId },
      data: {
        moderatorUserId: moderator.id,
        moderatorTag: moderator.tag,
        reason: sanction.reason.replace(PREVENTIVE_REASON_PREFIX, m.rpi_preventive_confirmed({}, { locale })).slice(0, 1000),
      },
    });
    const { publishModlogEntry } = await import('./modTransparencyService.js');
    await publishModlogEntry(client, {
      guildId: updated.guildId,
      targetId: updated.targetUserId,
      targetTag: updated.targetTag ?? '',
      moderatorId: updated.moderatorUserId,
      moderatorTag: updated.moderatorTag ?? '',
      type: updated.type,
      reason: updated.reason,
      duration: updated.durationSeconds,
    }).catch(() => null);
    return;
  }
  // Posé sur le serveur du signalement, qui n'est pas toujours celui de la décision.
  const guild = client.guilds.cache.get(sanction.originGuildId ?? sanction.guildId);
  const member = await guild?.members.fetch(incident.targetId).catch(() => null);
  // Un modérateur a pu poser plus long depuis : on ne lève que le préventif.
  const preventiveEnd = sanction.createdAt.getTime() + PREVENTIVE_TIMEOUT_MS + 60_000;
  if (member?.isCommunicationDisabled() && member.communicationDisabledUntilTimestamp <= preventiveEnd) await member.timeout(null, m.rpi_preventive_lifted({}, { locale })).catch(() => null);
  await prisma.sanction.update({
    where: { id: sanctionId },
    data: {
      status: 'RESOLVED',
      resolvedAt: new Date(),
      nextActionAt: null,
      resolutionNote: m.rpi_preventive_lifted({}, { locale }),
      archivedAt: new Date(),
      archivedByUserId: moderator.id,
      archiveReason: m.rpi_preventive_lifted({}, { locale }),
    },
  });
}

async function freezeIncidentMessage(client: Client, incident: ReportIncident, anonymous: boolean, locale: BotLocale): Promise<void> {
  const verdict =
    incident.status === 'ACCEPTED'
      ? m.rpi_verdict_accepted({ mod: `<@${incident.handledById}>` }, { locale })
      : incident.status === 'REFUSED'
        ? m.rpi_verdict_refused({ mod: `<@${incident.handledById}>` }, { locale })
        : m.rpi_verdict_closed({ mod: `<@${incident.handledById}>` }, { locale });
  const text = incident.note ? `${verdict}\n> ${truncate(incident.note, 500)}` : verdict;

  const channel = await fetchIncidentChannel(client, incident.channelId);
  const message = channel && incident.messageId ? await channel.messages.fetch(incident.messageId).catch(() => null) : null;
  if (message) {
    const embed = (await buildIncidentEmbed(client, incident, anonymous, locale))
      .setColor(incident.status === 'REFUSED' ? COLORS.dark : COLORS.success)
      .addFields({ name: m.rpi_field_decision({}, { locale }), value: text });
    await message.edit({ embeds: [embed], components: [] }).catch(() => null);
  }
  const thread = await fetchIncidentChannel(client, incident.threadId);
  if (thread?.isThread()) {
    await thread.send({ content: text, allowedMentions: { parse: [] } }).catch(() => null);
    await thread.setArchived(true).catch(() => null);
  }
}

/** Après un refus : marque, bloque ou sanctionne le signalant selon le réglage du serveur. */
async function checkReporterAbuse(client: Client, guild: Guild, config: RaidProtectionConfig, reporterId: string): Promise<void> {
  const action = pickOne(ABUSE_ACTIONS, config.reportsAbuseAction, 'OFF');
  if (action === 'OFF') return;
  const since = new Date(Date.now() - Math.max(1, config.reportsAbuseWindowDays) * 24 * 3600 * 1000);
  const refused = await prisma.memberReport.count({ where: { guildId: guild.id, reporterId, status: 'DISMISSED', handledAt: { gte: since } } });
  const verdict = reporterAbuseVerdict(action, config.reportsAbuseThreshold, refused);
  if (!verdict.act) return;

  await prisma.reportReporterFlag.upsert({
    where: { guildId_userId: { guildId: guild.id, userId: reporterId } },
    create: { guildId: guild.id, userId: reporterId, blocked: verdict.block, refused },
    update: { blocked: verdict.block || undefined, refused, flaggedAt: new Date() },
  });
  if (!verdict.sanction || !client.user) return;

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const reason = m.rpi_abuse_reason({ count: refused }, { locale });
  const moderator = { id: client.user.id, tag: client.user.tag };
  const user = await client.users.fetch(reporterId).catch(() => null);
  const target = { id: reporterId, tag: user?.tag ?? reporterId };
  const { registerWarnSanction, registerTimeoutSanction } = await import('./sanctionService.js');
  if (verdict.sanction === 'WARN') {
    await registerWarnSanction({ guildId: guild.id, target, moderator, reason, client });
    return;
  }
  const member = await guild.members.fetch(reporterId).catch(() => null);
  if (member?.moderatable) await registerTimeoutSanction({ guildId: guild.id, target, moderator, reason, durationMs: ABUSE_TIMEOUT_MS, member, client });
}

/**
 * Une sanction (hors timeout préventif) ferme les incidents ouverts contre le
 * membre : le staff a tranché, les signalants sont prévenus.
 */
export async function closeIncidentsOnSanction(
  client: Client,
  payload: { guildId: string; targetId: string; moderatorId: string; moderatorTag: string; reason: string | null; sanctionId: string | null },
): Promise<void> {
  if (payload.reason?.startsWith(PREVENTIVE_REASON_PREFIX)) return;
  const open = await prisma.reportIncident.findMany({ where: { guildId: payload.guildId, targetId: payload.targetId, status: 'OPEN' }, select: { id: true } });
  for (const { id } of open) {
    await settleIncident({
      client,
      guildId: payload.guildId,
      incidentId: id,
      outcome: 'CLOSED',
      moderator: { id: payload.moderatorId, tag: payload.moderatorTag },
      sanctionId: payload.sanctionId ?? undefined,
    });
  }
}

/**
 * Ancien bouton par signalement : règle l'incident qui le contient, comme les
 * boutons de l'incident (tous ses signalements en attente suivent). Sans incident
 * (signalement d'avant les incidents), seul le signalement est mis à jour.
 * Rend null si le signalement ou son incident était déjà traité.
 */
export async function handleReportDecision(
  client: Client,
  guildId: string,
  reportId: string,
  moderator: { id: string; tag: string },
  resolved: boolean,
): Promise<MemberReport | null> {
  const report = await prisma.memberReport.findFirst({ where: { id: reportId, guildId } });
  if (!report) return null;
  const plan = planLegacyDecision(report, resolved);
  if (plan.kind === 'SKIP') return null;

  if (plan.kind === 'INCIDENT') {
    const incident = await settleIncident({ client, guildId, incidentId: report.incidentId!, outcome: plan.outcome, moderator });
    if (!incident) return null;
    return prisma.memberReport.findFirst({ where: { id: reportId, guildId } });
  }

  const handledById = moderator.id;
  return prisma.memberReport.update({
    where: { id: reportId },
    data: {
      status: resolved ? 'RESOLVED' : 'DISMISSED',
      handledById,
      handledAt: new Date(),
    },
  });
}

/** Statistiques rapides pour l'affichage staff. */
export async function getReportStats(guildId: string): Promise<{ pending: number; resolved: number; dismissed: number }> {
  const grouped = await prisma.memberReport.groupBy({
    by: ['status'],
    where: { guildId },
    _count: { _all: true },
  });
  const byStatus = Object.fromEntries(grouped.map((g) => [g.status, g._count._all]));
  return {
    pending: byStatus.PENDING ?? 0,
    resolved: byStatus.RESOLVED ?? 0,
    dismissed: byStatus.DISMISSED ?? 0,
  };
}
