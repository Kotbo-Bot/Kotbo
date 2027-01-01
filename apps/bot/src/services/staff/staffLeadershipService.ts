import { errorMessage, errorStack } from '../../utils/errors.js';
import { 
  type OverwriteResolvable,
  Client, 
  ChannelType, 
  GuildScheduledEventPrivacyLevel, 
  GuildScheduledEventEntityType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
} from 'discord.js';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { absenceTransitionEvent, type AbsenceStatusName } from './absenceTransitions.js';
import { logger } from '../../utils/logger.js';
import { announceTaskCompletion } from './staffTaskCompletion.js';
import { joinFieldEntries, truncate } from '../../utils/embeds.js';
import { broadcastDashboardStateChange } from '../../api/shared/sharding.js';
import { notify, notifyMany } from '../notifications/notifyService.js';

import { getClient } from '../../utils/client.js';
import { formatGuildDateTime, formatInTimezone } from '../../utils/timezone.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { pickAbsenceSuperiors } from './absenceSuperiors.js';
import { syncDoingListItemFromTask } from './doingListTaskSync.js';
import * as m from '../../lib/paraglide/messages.js';
import { getLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';

import { fetchGuildChannel } from '../../utils/panelMessage.js';
/** Langue des messages d'équipe d'un serveur (notifications, annonces, raisons d'audit). */
const staffLocale = (guildId: string, client?: Client): Promise<BotLocale> => {
  let discord = client;
  try {
    discord ??= getClient();
  } catch {
    // Client pas encore prêt : la langue enregistrée du serveur suffit.
  }
  return resolveGuildLocale(guildId, discord?.guilds?.cache.get(guildId)?.preferredLocale);
};

type AbsenceMutableStatus = 'PENDING' | 'ACKNOWLEDGED' | 'APPROVED' | 'REJECTED' | 'CANCELED' | 'ENDED';

export const getAbsences = async (guildId: string) => {
  const absences = await prisma.staffAbsence.findMany({
    where: { guildId },
    include: { staffMember: true },
    orderBy: { startDate: 'desc' },
  });

  // Fetch unique superior IDs (Discord IDs)
  const superiorUserIds = [...new Set(absences.map(a => a.superiorUserId).filter(Boolean))] as string[];

  // Pas de requête sans supérieur, mais la forme de la réponse reste la même.
  const superiors = superiorUserIds.length === 0 ? [] : await prisma.staffMember.findMany({
    where: {
      guildId,
      userId: { in: superiorUserIds }
    }
  });

  // Attach superior info and resolve display names
  return absences.map((absence) => {
    const staff = absence.staffMember;
    const superior = absence.superiorUserId ? superiors.find(s => s.userId === absence.superiorUserId) : null;

    // Helper to resolve display name: Pseudo > Tag > Username > Discord ID
    const resolveName = (m: Record<string, unknown> | null | undefined, defaultId: string) => {
      if (!m) return defaultId;
      return m.displayName || m.userTag || m.username || m.userId || defaultId;
    };

    return {
      ...absence,
      staffMember: {
        ...staff,
        displayName: resolveName(staff, absence.staffUserId),
      },
      superior: superior
        ? {
            ...superior,
            displayName: resolveName(superior, absence.superiorUserId!),
          }
        : null,
    };
  });
};

const ABSENCE_FEATURE_KEY = 'absences';

/** Réglage par serveur, rangé dans les métadonnées du module Absences. */
export const absenceNeedsApproval = (metadata: unknown): boolean =>
  (metadata as { requireApproval?: unknown } | null)?.requireApproval === true;

export const ABSENCE_DECISION_PREFIX = 'absence:decide:';

const absenceDecisionButtons = (absenceId: string, locale: BotLocale) => [
  new ButtonBuilder().setCustomId(`${ABSENCE_DECISION_PREFIX}${absenceId}:APPROVED`).setLabel(m.y6_staff_absence_approve({}, { locale })).setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId(`${ABSENCE_DECISION_PREFIX}${absenceId}:REJECTED`).setLabel(m.y6_staff_absence_reject({}, { locale })).setStyle(ButtonStyle.Danger),
];

const getAbsenceFeatureConfig = async (guildId: string) => {
  return prisma.dashboardFeatureConfig.findUnique({
    where: {
      guildId_featureKey: {
        guildId,
        featureKey: ABSENCE_FEATURE_KEY,
      },
    },
    include: {
      notificationTargets: true,
    },
  });
};

const sendAbsenceDiscordRelay = async (params: {
  guildId: string;
  absence: {
    id: string;
    staffUserId: string;
    superiorUserId?: string | null;
    type?: string | null;
    reason?: string | null;
    message?: string | null;
    startDate: Date;
    endDate?: Date | null;
  };
  requester: Record<string, unknown> | null;
  superior: Record<string, unknown> | null;
  featureConfig: {
    enabled: boolean;
    channelId: string | null;
    notificationRoleId: string | null;
    notifyViaDiscordChannel: boolean;
    metadata?: unknown;
    notificationTargets?: Array<{
      targetType: string;
      targetId: string | null;
      enabled: boolean;
    }>;
  } | null;
}) => {
  if (!params.featureConfig?.enabled) return;

  const targetChannelIds = new Set<string>();

  if (params.featureConfig.notifyViaDiscordChannel) {
    if (params.featureConfig.channelId) {
      targetChannelIds.add(params.featureConfig.channelId);
    }

    for (const target of params.featureConfig.notificationTargets || []) {
      if (target.enabled && target.targetType === 'DISCORD_CHANNEL' && target.targetId) {
        targetChannelIds.add(target.targetId);
      }
    }
  }

  const metadata = params.featureConfig.metadata as { webhookUrl?: string } | null | undefined;
  const webhookUrl = metadata?.webhookUrl;

  if (targetChannelIds.size === 0 && !webhookUrl) return;

  const locale = await staffLocale(params.guildId);
  const none = m.y6_staff_none({}, { locale });
  const requesterName = getAbsenceDisplayName(params.requester, params.absence.staffUserId);
  const superiorName = getAbsenceDisplayName(params.superior, params.absence.superiorUserId ?? none);
  const durationLabel = formatAbsenceDuration(params.absence.startDate, params.absence.endDate ?? undefined, locale);
  const isFinite = !!params.absence.endDate;
  const roleMention = params.featureConfig.notificationRoleId ? `<@&${params.featureConfig.notificationRoleId}>` : '';

  const embed = new EmbedBuilder()
    .setTitle(m.y6_staff_relay_title({}, { locale }))
    .setDescription(
      [
        m.y6_staff_relay_staff({ user: `<@${params.absence.staffUserId}>` }, { locale }),
        m.y6_staff_relay_superior({ user: params.absence.superiorUserId ? `<@${params.absence.superiorUserId}>` : none }, { locale }),
        m.y6_staff_relay_type({ type: params.absence.type || m.y6_staff_absence_word({}, { locale }) }, { locale }),
      ].join('\n')
    )
    .addFields(
      { name: m.y6_staff_field_display_name({}, { locale }), value: requesterName, inline: true },
      { name: m.y6_staff_field_duration({}, { locale }), value: durationLabel, inline: true },
      {
        name: m.y6_staff_field_period({}, { locale }),
        value: isFinite
          ? `${formatAbsenceDate(params.absence.startDate, locale)}\n→ ${formatAbsenceDate(params.absence.endDate!, locale)}`
          : `${formatAbsenceDate(params.absence.startDate, locale)}\n→ ${m.y6_staff_indefinite({}, { locale })}`,
        inline: false,
      },
      { name: m.y6_staff_field_reason({}, { locale }), value: params.absence.reason || m.y6_staff_no_reason({}, { locale }), inline: false },
      { name: m.y6_staff_field_message({}, { locale }), value: params.absence.message || none, inline: false },
      { name: m.y6_staff_field_superior({}, { locale }), value: superiorName, inline: true },
      { name: m.y6_staff_field_reference({}, { locale }), value: params.absence.id, inline: true },
    )
    .setColor('#5865F2')
    .setTimestamp(new Date())
    .setFooter({ text: m.y6_staff_relay_footer({}, { locale }) });

  const content = roleMention ? `${m.y6_staff_relay_content({}, { locale })} ${roleMention}` : m.y6_staff_relay_content({}, { locale });

  // Send to Discord channels if configured
  if (targetChannelIds.size > 0) {
    const client = getClient();
    const guild = client.guilds.cache.get(params.guildId) ?? await client.guilds.fetch(params.guildId).catch(() => null);
    if (guild) {
      await Promise.all(Array.from(targetChannelIds).map(async (channelId) => {
        const channel = await fetchGuildChannel(client, params.guildId, channelId);
        if (!channel || !('send' in channel)) return;

        await channel.send({
          content,
          embeds: [embed],
          allowedMentions: params.featureConfig?.notificationRoleId ? { roles: [params.featureConfig.notificationRoleId] } : undefined,
        }).catch((error: unknown) => {
          logger.warn('StaffLeadership', `Impossible d'envoyer le relai Discord d'absence vers ${channelId}: ${String(error)}`);
        });
      }));
    }
  }

  // Send to Webhook if configured
  if (webhookUrl && typeof webhookUrl === 'string' && webhookUrl.startsWith('https://')) {
    fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        content,
        embeds: [embed.toJSON()],
      }),
    }).catch((err) => {
      logger.error('StaffLeadership', `Failed to send webhook for absence: ${String(err)}`);
    });
  }
};

/** Destinataires possibles d'une absence pour ce staff (voir absenceSuperiors.ts). */
export const getAbsenceSuperiorCandidates = async (guildId: string, requesterUserId: string) => {
  const guild = getClient()?.guilds.cache.get(guildId);
  const [requester, staff, roles, ownerMember] = await Promise.all([
    prisma.staffMember.findUnique({
      where: { guildId_userId: { guildId, userId: requesterUserId } },
      include: { testingPeriods: { where: { status: 'ONGOING' }, select: { mentorId: true } } },
    }),
    prisma.staffMember.findMany({
      where: { guildId, suspendedAt: null, blacklistEntries: { none: { isActive: true } } },
      include: { testingPeriods: { where: { status: 'ONGOING' }, select: { id: true } } },
    }),
    prisma.staffRole.findMany({ where: { guildId, enabled: true }, select: { name: true, sortOrder: true } }),
    guild ? guild.fetchOwner().catch(() => null) : Promise.resolve(null),
  ]);

  return pickAbsenceSuperiors({
    requesterUserId,
    requesterGrade: requester?.grade ?? null,
    mentorIds: (requester?.testingPeriods ?? []).map((t) => t.mentorId).filter((id): id is string => !!id),
    staff: staff.map((s) => ({
      id: s.id,
      userId: s.userId,
      username: s.username,
      displayName: s.displayName,
      avatarUrl: s.avatarUrl,
      grade: s.grade,
      inTesting: s.testingPeriods.length > 0,
    })),
    roles,
    owner: ownerMember
      ? { userId: ownerMember.id, displayName: ownerMember.displayName, avatarUrl: ownerMember.displayAvatarURL() }
      : null,
  });
};

/** Transmet aux workflows une absence qui vient d'être validée ou terminée. */
async function publishAbsenceTransition(absenceId: string, previous: AbsenceStatusName | null, next: AbsenceStatusName): Promise<void> {
  const kind = absenceTransitionEvent(previous, next);
  if (!kind) return;
  const absence = await prisma.staffAbsence.findUnique({ where: { id: absenceId }, include: { staffMember: { select: { userId: true } } } });
  if (!absence) return;
  const common = {
    guildId: absence.guildId,
    absenceId: absence.id,
    userId: absence.staffMember.userId,
    absenceType: absence.type,
    reason: absence.reason,
    timestamp: Date.now(),
  };
  if (kind === 'approved') {
    kotboEventBus.publish('absence:approved', {
      ...common,
      startDate: absence.startDate.toISOString(),
      endDate: absence.endDate?.toISOString() ?? null,
    });
  } else {
    kotboEventBus.publish('absence:ended', common);
  }
}

export const createAbsence = async (
  params: {
    guildId: string;
    staffMemberId: string;
    startDate: Date;
    endDate?: Date;
    reason: string;
    type: string;
    message?: string;
    superiorUserId: string;
    notifyOnMention?: boolean;
  }
) => {
  const [requester, superior] = await Promise.all([
    prisma.staffMember.findUnique({ where: { id: params.staffMemberId } }),
    prisma.staffMember.findUnique({
      where: {
        guildId_userId: {
          guildId: params.guildId,
          userId: params.superiorUserId
        }
      },
    }),
  ]);

  if (requester) {
    const candidates = await getAbsenceSuperiorCandidates(params.guildId, requester.userId);
    if (!candidates.some((c) => c.userId === params.superiorUserId)) {
      throw new UserFacingError(m.y6_staff_absence_bad_recipient({}, { locale: await staffLocale(params.guildId) }));
    }
  }

  const isIndefinite = !params.endDate;
  const featureConfig = await getAbsenceFeatureConfig(params.guildId);
  const needsApproval = absenceNeedsApproval(featureConfig?.metadata);

  const absence = await prisma.staffAbsence.create({
    data: {
      guildId: params.guildId,
      staffUserId: params.staffMemberId,
      startDate: params.startDate,
      endDate: params.endDate,
      reason: params.reason,
      type: params.type,
      message: params.message,
      isIndefinite,
      notifyOnMention: params.notifyOnMention ?? false,
      superiorUserId: params.superiorUserId,
      superiorNotifiedAt: new Date(),
      // Réglage « les absences doivent être validées » : en attente jusqu'à la décision.
      status: needsApproval ? 'PENDING' : 'ACKNOWLEDGED'
    }
  });
  await publishAbsenceTransition(absence.id, null, absence.status).catch((error) => {
    logger.warn('StaffLeadership', `Absence ${absence.id} non transmise aux workflows: ${String(error)}`);
  });

  await sendAbsenceDiscordRelay({
    guildId: params.guildId,
    absence,
    requester,
    superior,
    featureConfig,
  }).catch((error) => {
    logger.warn('StaffLeadership', `Impossible d'envoyer le relai Discord d'absence: ${String(error)}`);
  });

  const locale = await staffLocale(params.guildId);
  const summary = {
    name: getAbsenceDisplayName(requester, params.staffMemberId),
    type: params.type,
    duration: formatAbsenceDuration(params.startDate, params.endDate, locale),
    reason: params.reason,
  };

  // Notifier le responsable (superiorUserId)
  if (params.superiorUserId && featureConfig?.enabled !== false) {
    await notify({
      guildId: params.guildId,
      userId: params.superiorUserId,
      kind: 'planning.absence_pending',
      title: needsApproval ? m.y6_staff_notif_to_approve({}, { locale }) : m.y6_staff_notif_pending({}, { locale }),
      message: m.y6_staff_notif_submitted_by(summary, { locale }),
      severity: 'WARNING',
      link: '/planning',
      actorId: params.staffMemberId,
      data: { absenceId: absence.id },
      // Le supérieur choisi valide ou refuse depuis son MP.
      ...(needsApproval ? { dm: true, buttons: absenceDecisionButtons(absence.id, locale) } : { dm: featureConfig?.notifyViaDM ?? true }),
    }).catch(() => null);
  }

  // Notifier tous les managers/admins
  const managers = await prisma.staffMember.findMany({
    where: {
      guildId: params.guildId,
      grade: { in: ['Manager', 'Admin', 'Administrateur', 'Fondateur', 'Direction'] }
    }
  });
  
  if (managers.length > 0) {
    await notifyMany(
      managers.filter(m => m.userId !== params.superiorUserId).map(m => m.userId),
      {
        guildId: params.guildId,
        kind: 'planning.absence_requested',
        title: m.y6_staff_notif_requested({}, { locale }),
        message: m.y6_staff_notif_submitted(summary, { locale }),
        link: '/planning',
        actorId: params.staffMemberId,
        groupKey: 'planning.absence_requested',
        data: { absenceId: absence.id },
        dm: featureConfig?.notifyViaDM ?? true,
      }
    );
  }

  return absence;
};

export const getAbsenceById = async (guildId: string, absenceId: string) => {
  return prisma.staffAbsence.findFirst({
    where: { id: absenceId, guildId },
    include: { staffMember: true },
  });
};

const formatAbsenceDate = (date: Date, locale: BotLocale) => {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(date);
};

const formatAbsenceDuration = (startDate: Date, endDate: Date | undefined, locale: BotLocale) => {
  if (!endDate) return m.y6_staff_indefinite({}, { locale });
  const dayUnit = m.y6_staff_day_unit({}, { locale });

  const durationMs = Math.max(endDate.getTime() - startDate.getTime(), 0);
  const totalHours = durationMs / (1000 * 60 * 60);

  if (totalHours < 1) {
    return `${Math.max(1, Math.round(durationMs / (1000 * 60)))} min`;
  }

  if (totalHours < 24) {
    const roundedHours = Math.round(totalHours * 10) / 10;
    return `${Number.isInteger(roundedHours) ? roundedHours.toFixed(0) : roundedHours.toFixed(1)} h`;
  }

  const days = Math.floor(totalHours / 24);
  const remainingHours = Math.round((totalHours - days * 24) * 10) / 10;

  if (remainingHours <= 0) {
    return `${days} ${dayUnit}`;
  }

  return `${days} ${dayUnit} ${Number.isInteger(remainingHours) ? remainingHours.toFixed(0) : remainingHours.toFixed(1)} h`;
};

const getAbsenceDisplayName = (member: Record<string, unknown> | null | undefined, fallback: string): string => {
  if (!member) return fallback;
  for (const key of ['displayName', 'userTag', 'username', 'userId']) {
    const value = member[key];
    if (typeof value === 'string' && value) return value;
  }
  return fallback;
};


export const getLatestOpenAbsenceForMember = async (guildId: string, staffMemberId: string) => {
  return prisma.staffAbsence.findFirst({
    where: {
      guildId,
      staffUserId: staffMemberId,
      status: {
        in: ['PENDING', 'ACKNOWLEDGED', 'APPROVED'],
      },
      endedAt: null,
    },
    include: { staffMember: true },
    orderBy: { startDate: 'desc' },
  });
};

export const updateAbsenceStatus = async (
  guildId: string,
  id: string,
  status: AbsenceMutableStatus,
  decisionByUserId: string,
  decisionNote?: string
) => {
  const now = new Date();
  const before = await prisma.staffAbsence.findUnique({ where: { id, guildId }, select: { status: true } });
  const result = await prisma.staffAbsence.update({
    where: { id, guildId },
    data: {
      status,
      decisionByUserId,
      decisionNote,
      decidedAt: now,
      endedByUserId: status === 'ENDED' || status === 'CANCELED' ? decisionByUserId : null,
      endedAt: status === 'ENDED' || status === 'CANCELED' ? now : null,
    }
  });
  if (before) {
    await publishAbsenceTransition(id, before.status, status).catch((error) => {
      logger.warn('StaffLeadership', `Absence ${id} non transmise aux workflows: ${String(error)}`);
    });
  }

  // Notifier le demandeur
  const absence = await prisma.staffAbsence.findUnique({
    where: { id, guildId },
    include: { staffMember: true }
  });
  if (absence && absence.staffMember.userId !== decisionByUserId) {
    const locale = await staffLocale(absence.guildId);
    await notify({
      guildId: absence.guildId,
      userId: absence.staffMember.userId,
      kind: 'planning.absence_decided',
      title: m.y6_staff_notif_updated_title({}, { locale }),
      message: m.y6_staff_notif_updated({ status }, { locale }),
      severity: status === 'APPROVED' ? 'SUCCESS' : (status === 'REJECTED' ? 'ERROR' : 'INFO'),
      link: '/planning',
      actorId: decisionByUserId,
    }).catch(() => null);
  }

  return result;
};

/**
 * Bouton Valider/Refuser du MP envoyé au supérieur choisi. Seul lui décide ici ;
 * les rôles « Modérer » sur Absences décident depuis le dashboard.
 */
export const handleAbsenceDecisionButton = async (interaction: ButtonInteraction) => {
  const [absenceId, status] = interaction.customId.slice(ABSENCE_DECISION_PREFIX.length).split(':');
  if (!absenceId || (status !== 'APPROVED' && status !== 'REJECTED')) return;
  const absence = await prisma.staffAbsence.findUnique({ where: { id: absenceId }, select: { guildId: true, status: true, superiorUserId: true } });
  // Le bouton vit en MP : la langue suit le serveur de l'absence.
  const locale = absence ? await staffLocale(absence.guildId, interaction.client) : getLocale(interaction);
  if (!absence || absence.superiorUserId !== interaction.user.id) {
    await interaction.reply({ content: m.y6_staff_absence_not_yours({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }
  if (absence.status !== 'PENDING') {
    await interaction.update({ components: [] });
    await interaction.followUp({ content: m.y6_staff_absence_handled({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }
  await updateAbsenceStatus(absence.guildId, absenceId, status, interaction.user.id);
  broadcastDashboardStateChange(absence.guildId, 'absence_decided');
  await interaction.update({
    content: status === 'APPROVED' ? m.y6_staff_absence_approved({}, { locale }) : m.y6_staff_absence_rejected({}, { locale }),
    components: [],
  });
};

export const deleteAbsence = async (guildId: string, id: string) => {
  return prisma.staffAbsence.delete({
    where: { id, guildId }
  });
};

export const closeAbsence = async (
  absenceId: string,
  endedByUserId: string,
  closeNote?: string
) => {
  const before = await prisma.staffAbsence.findUnique({ where: { id: absenceId }, select: { status: true } });
  const closed = await prisma.staffAbsence.update({
    where: { id: absenceId },
    data: {
      status: 'ENDED',
      endedByUserId,
      endedAt: new Date(),
      decisionByUserId: endedByUserId,
      decisionNote: closeNote,
      decidedAt: new Date(),
    },
  });
  if (before) {
    await publishAbsenceTransition(absenceId, before.status, 'ENDED').catch((error) => {
      logger.warn('StaffLeadership', `Absence ${absenceId} non transmise aux workflows: ${String(error)}`);
    });
  }
  return closed;
};

export const getMeetings = async (guildId: string) => {
  return prisma.staffMeeting.findMany({
    where: { guildId },
    include: { presences: { include: { staffMember: { select: { username: true, displayName: true, avatarUrl: true, userId: true } } } } },
    orderBy: { scheduledAt: 'desc' },
  });
};

/**
 * Crée une réunion staff avec synchronisation Discord (Événement + Annonce).
 */
/**
 * Refus previsible d'une creation de reunion : configuration incomplete, salon
 * introuvable, date deja passee. Distinct d'une panne, pour que les appelants
 * repondent 400 et montrent le message.
 *
 * Ils triaient jusqu'ici sur `message.includes('Configurez')` : les autres
 * refus finissaient en erreur serveur, et la commande /meeting jetait meme
 * leur message pour repondre « Erreur lors de la creation de la reunion ».
 */
export class MeetingValidationError extends UserFacingError {
  constructor(message: string) {
    super(message);
    this.name = 'MeetingValidationError';
  }
}

export const createMeeting = async (
  client: Client,
  guildId: string,
  createdByUserId: string,
  title: string,
  description: string,
  scheduledAt: Date,
  endedAt?: Date,
  /**
   * Fuseau dans lequel l'organisateur a saisi l'heure. Stocke tel quel, pour
   * re-afficher l'edition et rediger les libelles envoyes aux participants
   * dans le meme fuseau que la creation, meme si le defaut de la guilde a
   * change entre-temps. `undefined` = repli sur le fuseau du serveur.
   */
  timezone?: string | null,
) => {
  const locale = await staffLocale(guildId, client);
  try {
    // Discord refuse un événement planifié dans le passé, et une fin qui
    // précède son début. Le contrôle vit ici parce que les trois portes
    // d'entrée - dashboard, /meeting, MCP - passent toutes par cette fonction :
    // ailleurs, il aurait fallu l'écrire trois fois et il en manquait deux.
    if (scheduledAt.getTime() <= Date.now()) {
      throw new MeetingValidationError(m.y6_staff_meeting_past({}, { locale }));
    }
    if (endedAt && endedAt.getTime() <= scheduledAt.getTime()) {
      throw new MeetingValidationError(m.y6_staff_meeting_end_before({}, { locale }));
    }

    // 1. Récupération de la configuration Discord pour la guilde
    const guildConfig = await prisma.guild.findUnique({
      where: { id: guildId },
      select: {
        meetingAnnouncementChannelId: true,
        meetingVoiceChannelId: true,
      },
    });

    const announcementChannelId = guildConfig?.meetingAnnouncementChannelId;
    const voiceChannelId = guildConfig?.meetingVoiceChannelId;

    if (!announcementChannelId || !voiceChannelId) {
      throw new MeetingValidationError(m.y6_staff_meeting_no_channels({}, { locale }));
    }

    // 2. Récupération de la guilde et des salons Discord
    const discordGuild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
    if (!discordGuild) {
      throw new MeetingValidationError(m.y6_staff_meeting_no_guild({}, { locale }));
    }

    const announcementChannel = await fetchGuildChannel(client, guildId, announcementChannelId);
    if (!announcementChannel || (announcementChannel.type !== ChannelType.GuildText && announcementChannel.type !== ChannelType.GuildAnnouncement)) {
      throw new MeetingValidationError(m.y6_staff_meeting_bad_announce({}, { locale }));
    }

    const voiceChannel = await fetchGuildChannel(client, guildId, voiceChannelId);
    if (!voiceChannel || (voiceChannel.type !== ChannelType.GuildVoice && voiceChannel.type !== ChannelType.GuildStageVoice)) {
      throw new MeetingValidationError(m.y6_staff_meeting_bad_voice({}, { locale }));
    }

    // 3. Création de l'événement programmé Discord
    const scheduledEvent = await discordGuild.scheduledEvents.create({
      name: title.trim().slice(0, 100),
      description: (description?.trim() || m.y6_staff_meeting_default_desc({}, { locale })).slice(0, 1000),
      scheduledStartTime: scheduledAt,
      scheduledEndTime: endedAt || new Date(scheduledAt.getTime() + 60 * 60 * 1000), // +1h par défaut
      privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
      entityType: GuildScheduledEventEntityType.Voice,
      channel: voiceChannel.id,
      reason: m.y6_staff_meeting_create_reason({ user: createdByUserId }, { locale }),
    });

    // 4. Création de l'enregistrement en base de données
    const meeting = await prisma.staffMeeting.create({
      data: {
        guildId,
        createdByUserId,
        title,
        description,
        scheduledAt,
        endedAt: endedAt || new Date(scheduledAt.getTime() + 60 * 60 * 1000),
        discordEventId: scheduledEvent.id,
        voiceChannelId: voiceChannel.id,
        timezone: timezone ?? null,
        status: 'SCHEDULED'
      }
    });

    // 5. Envoi du message d'annonce avec boutons de présence
    const embed = new EmbedBuilder()
      .setTitle(m.y6_staff_meeting_new_title({ title }, { locale }))
      .setDescription(description || m.y6_staff_meeting_no_desc({}, { locale }))
      .addFields(
        { name: m.y6_staff_meeting_date({}, { locale }), value: `<t:${Math.floor(scheduledAt.getTime() / 1000)}:F> (<t:${Math.floor(scheduledAt.getTime() / 1000)}:R>)`, inline: false },
        { name: m.y6_staff_meeting_place({}, { locale }), value: `<#${voiceChannel.id}>`, inline: true },
        { name: m.y6_staff_meeting_organizer({}, { locale }), value: `<@${createdByUserId}>`, inline: true }
      )
      .setColor('#5865F2')
      .setTimestamp(scheduledAt);

    const row = buildMeetingRsvpRow(meeting.id, locale);

    const announcementMessage = await announcementChannel.send({
      content: `${m.y6_staff_meeting_announce({}, { locale })} @everyone`,
      embeds: [embed],
      components: [row]
    });

    // 6. Mise à jour du meeting avec l'ID du message Discord
    await prisma.staffMeeting.update({
      where: { id: meeting.id },
      data: { discordMessageId: announcementMessage.id }
    });

    // 7. Synchronisation automatique des absences (ceux déjà en congé sont marqués EXCUSED)
    await syncMeetingPresencesWithAbsences(client, meeting.id);

    // 8. Notifications internes (Dashboard Inbox + MP Discord)
    const staff = await prisma.staffMember.findMany({
      where: { guildId }
    });

    // Le libelle part aussi dans l'inbox du dashboard, ou un `<t:…>` resterait
    // affiche tel quel : on formate dans le fuseau ou l'organisateur a saisi,
    // repli sur celui du serveur. `Intl` retomberait sinon sur UTC.
    const meetingTimeLabel = timezone
      ? formatInTimezone(scheduledAt, timezone, locale)
      : await formatGuildDateTime(guildId, scheduledAt, locale);
    
    await notifyMany(staff.map(m => m.userId), {
      guildId,
      kind: 'planning.meeting_scheduled',
      title: m.y6_staff_meeting_notif_title({}, { locale }),
      message: m.y6_staff_meeting_notif({ title, time: meetingTimeLabel }, { locale }),
      link: '/planning',
    });

    // On met à jour l'annonce immédiatement pour afficher les stats initiales (ex: ceux déjà en congé)
    // Son échec ne doit pas faire échouer une réunion déjà créée et annoncée.
    await updateMeetingAnnouncement(client, meeting.id).catch(err =>
      logger.error('Meeting', `Échec de la mise à jour de l'annonce pour ${meeting.id}:`, err),
    );

    broadcastDashboardStateChange(guildId, 'meetings_updated');
    return { ...meeting, discordMessageId: announcementMessage.id };

  } catch (error) {
    if (error instanceof MeetingValidationError) {
      logger.warn('StaffLeadership', `Erreur de configuration lors de la création de la réunion: ${error.message}`);
    } else {
      logger.error('StaffLeadership', `Erreur lors de la création de la réunion: ${error instanceof Error ? error.message : error}`);
    }
    throw error;
  }
};

export const updateMeetingStatus = async (guildId: string, id: string, status: 'SCHEDULED' | 'COMPLETED' | 'CANCELED') => {
  const updated = await prisma.staffMeeting.update({
    where: { id, guildId },
    data: { status }
  });
  broadcastDashboardStateChange(updated.guildId, 'meetings_updated');
  return updated;
};

/**
 * Met à jour une réunion et synchronise les changements sur Discord.
 */
export const updateMeeting = async (
  client: Client,
  guildId: string,
  id: string,
  data: {
    title?: string;
    description?: string;
    scheduledAt?: Date;
    endedAt?: Date;
    status?: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELED';
    discordMessageId?: string;
    discordEventId?: string;
    // `null` : revient au fuseau du serveur. Distinct de `undefined` qui laisse
    // la valeur inchangee.
    timezone?: string | null;
  }
) => {
  // `guildId` dans le filtre : l'identifiant d'une réunion fuit dans les boutons de présence.
  const meeting = await prisma.staffMeeting.update({
    where: { id, guildId },
    data,
  });

  // Synchronisation Discord si nécessaire
  // Une description vidée compte aussi : `''` doit remplacer l'ancienne sur Discord.
  if (meeting.discordEventId && (data.title || data.description !== undefined || data.scheduledAt || data.endedAt || data.status)) {
    try {
      const discordGuild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
      if (discordGuild) {
        const event = await discordGuild.scheduledEvents.fetch(meeting.discordEventId).catch(() => null);
        if (event) {
          await event.edit({
            name: meeting.title.trim().slice(0, 100),
            description: (meeting.description?.trim() || '').slice(0, 1000),
            scheduledStartTime: meeting.scheduledAt,
            scheduledEndTime: meeting.endedAt || new Date(meeting.scheduledAt.getTime() + 60 * 60 * 1000),
            status: data.status === 'COMPLETED' ? 3 : (data.status === 'CANCELED' ? 4 : (data.status === 'IN_PROGRESS' ? 2 : undefined)), // 3=Completed, 4=Canceled, 2=Active
          });
        } else {
          logger.warn('StaffLeadership', `Discord event ${meeting.discordEventId} not found for meeting ${meeting.id}`);
        }
      }
    } catch (err: unknown) {
      logger.error('StaffLeadership', `Failed to update Discord event ${meeting.discordEventId}: ${errorMessage(err)}`, errorStack(err));
    }
  }

  // Optionnel : Mettre à jour l'embed de l'annonce si le message existe encore.
  // On réutilise updateMeetingAnnouncement, qui reconstruit intégralement l'embed
  // depuis la BDD (titre, date, lieu, présences) - nécessaire car le message est
  // en Components V2 et n'expose plus son embed d'origine.
  if (meeting.discordMessageId && (data.title || data.description !== undefined || data.scheduledAt)) {
    try {
      await updateMeetingAnnouncement(client, id);
    } catch (err) {
      logger.warn('StaffLeadership', `Impossible de mettre à jour l'annonce Discord ${meeting.discordMessageId}: ${err}`);
    }
  }

  broadcastDashboardStateChange(guildId, 'meetings_updated');
  return meeting;
};

/**
 * Supprime une réunion et annule optionnellement l'événement/message Discord associé.
 */
export const deleteMeeting = async (
  client: Client, 
  guildId: string, 
  id: string, 
  options: { deleteEvent?: boolean; deleteMessage?: boolean; deleteNotifications?: boolean } = { deleteEvent: true, deleteMessage: false, deleteNotifications: false }
) => {
  const meeting = await prisma.staffMeeting.findFirst({
    where: { id, guildId },
    select: { discordEventId: true, discordMessageId: true, title: true }
  });

  if (!meeting) return;

  // 1. Suppression de l'événement Discord
  if (options.deleteEvent && meeting.discordEventId) {
    try {
      const discordGuild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
      if (discordGuild) {
        const event = await discordGuild.scheduledEvents.fetch(meeting.discordEventId).catch(() => null);
        if (event) {
          await event.delete().catch(() => null);
        }
      }
    } catch (err) {
      logger.warn('StaffLeadership', `Impossible d'annuler l'événement Discord ${meeting.discordEventId}: ${err}`);
    }
  }

  // 2. Suppression du message d'annonce
  if (options.deleteMessage && meeting.discordMessageId) {
    try {
      const guildConfig = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { meetingAnnouncementChannelId: true }
      });
      if (guildConfig?.meetingAnnouncementChannelId) {
        const channel = await fetchGuildChannel(client, guildId, guildConfig.meetingAnnouncementChannelId);
        if (channel?.isTextBased()) {
          const msg = await channel.messages.fetch(meeting.discordMessageId).catch(() => null);
          if (msg) {
            await msg.delete().catch(() => null);
          }
        }
      }
    } catch (err) {
      logger.warn('StaffLeadership', `Impossible de supprimer le message d'annonce ${meeting.discordMessageId}: ${err}`);
    }
  }

  // 3. Suppression des notifications internes
  if (options.deleteNotifications) {
    try {
      await prisma.notification.deleteMany({
        where: {
          guildId,
          title: { in: [m.y6_staff_meeting_notif_title({}, { locale: 'fr' }), m.y6_staff_meeting_notif_title({}, { locale: 'en' })] },
          message: { contains: `"${meeting.title}"` },
          link: '/planning'
        }
      });
    } catch (err) {
      logger.warn('StaffLeadership', `Impossible de supprimer les notifications pour la réunion ${meeting.title}: ${err}`);
    }
  }

  const deleted = await prisma.staffMeeting.delete({
    where: { id, guildId }
  });
  broadcastDashboardStateChange(guildId, 'meetings_updated');
  return deleted;
};

/** Crée la demande de démission, sauf si une autre attend déjà une réponse : deux envois simultanés n'en font qu'une. */
export async function createPendingResignation(guildId: string, staffUserId: string, reason: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`resignation:${staffUserId}`}))`;
    const pending = await tx.staffResignation.findFirst({ where: { guildId, staffUserId, status: 'PENDING' } });
    if (pending) return { pending, resignation: null };
    const resignation = await tx.staffResignation.create({ data: { guildId, staffUserId, reason, status: 'PENDING' } });
    return { pending: null, resignation };
  });
}

export const checkInMeeting = async (
  client: Client,
  meetingId: string,
  staffUserId: string,
  status: 'PRESENT' | 'EXCUSED' | 'ABSENT',
  note?: string
) => {
  const result = await prisma.staffMeetingPresence.upsert({
    where: { meetingId_staffUserId: { meetingId, staffUserId } },
    update: {
      status,
      checkInAt: status === 'PRESENT' ? new Date() : null,
      note
    },
    create: {
      meetingId,
      staffUserId,
      status,
      checkInAt: status === 'PRESENT' ? new Date() : null,
      note
    },
    include: {
      meeting: true
    }
  });

  // Gérer la création d'une absence automatique si marqué comme ABSENT
  if (status === 'ABSENT') {
    // Une absence automatique par membre et par réunion, reconnue à son type et à son
    // début (l'heure de la réunion) ; le verrou sérialise deux clics simultanés.
    const absence = { guildId: result.meeting.guildId, staffUserId, type: 'Réunion (Absent)', startDate: result.meeting.scheduledAt };
    await prisma.$transaction(async (tx) => {
      // `$executeRaw` et non `$queryRaw` : l'adaptateur pg refuse de lire une colonne `void`.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`meeting-absence:${meetingId}:${staffUserId}`}))`;
      if (await tx.staffAbsence.findFirst({ where: absence, select: { id: true } })) return;
      await tx.staffAbsence.create({
        data: {
          ...absence,
          endDate: new Date(result.meeting.scheduledAt.getTime() + 60 * 60 * 1000), // 1h par défaut
          reason: `Absent à la réunion : ${result.meeting.title}`,
          status: 'ACKNOWLEDGED'
        }
      });
    });
  } else {
    // Si l'utilisateur re-change de statut, on pourrait supprimer l'absence automatique ?
    // Pour simplifier et éviter les erreurs, on ne supprime que si c'est exactement le même motif
    await prisma.staffAbsence.deleteMany({
      where: {
        staffUserId: staffUserId,
        type: 'Réunion (Absent)',
        reason: `Absent à la réunion : ${result.meeting.title}`
      }
    });
  }

  // Mettre à jour le message d'annonce Discord
  await updateMeetingAnnouncement(client, meetingId).catch(err => 
    logger.error('Meeting', `Failed to update announcement for ${meetingId}:`, err)
  );

  broadcastDashboardStateChange(result.meeting.guildId, 'meetings_updated');
  return result;
};

/**
 * Reconstruit l'embed d'annonce d'une réunion à partir des données en BDD.
 * Les messages sont envoyés en Components V2 (voir utils/patchV2.ts) :
 * `message.embeds` est vide, on ne peut donc pas relire l'embed sur le message.
 */
function buildMeetingAnnouncementEmbed(meeting: {
  title: string;
  description: string | null;
  scheduledAt: Date;
  createdByUserId: string;
  voiceChannelId: string | null;
  presences?: { status: string; note: string | null; staffMember: { userId: string } }[];
}, locale: BotLocale): EmbedBuilder {
  const scheduledSec = Math.floor(meeting.scheduledAt.getTime() / 1000);
  const embed = new EmbedBuilder()
    .setTitle(m.y6_staff_meeting_title({ title: meeting.title }, { locale }))
    .setDescription(meeting.description || m.y6_staff_meeting_no_desc({}, { locale }))
    .setColor('#5865F2')
    .setTimestamp(meeting.scheduledAt);

  embed.addFields(
    { name: m.y6_staff_meeting_date({}, { locale }), value: `<t:${scheduledSec}:F> (<t:${scheduledSec}:R>)`, inline: false },
    { name: m.y6_staff_meeting_place({}, { locale }), value: meeting.voiceChannelId ? `<#${meeting.voiceChannelId}>` : m.y6_staff_meeting_no_place({}, { locale }), inline: true },
    { name: m.y6_staff_meeting_organizer({}, { locale }), value: `<@${meeting.createdByUserId}>`, inline: true }
  );

  if (meeting.presences) {
    const presentCount = meeting.presences.filter(p => p.status === 'PRESENT').length;
    const excusedCount = meeting.presences.filter(p => p.status === 'EXCUSED').length;
    const absentCount = meeting.presences.filter(p => p.status === 'ABSENT').length;

    embed.addFields({
      name: m.y6_staff_meeting_attendance({}, { locale }),
      value: m.y6_staff_meeting_counts({ present: presentCount, excused: excusedCount, absent: absentCount }, { locale }),
      inline: false
    });

    const excuses = meeting.presences
      .filter(p => p.status === 'EXCUSED' && p.note)
      .map(p => `- <@${p.staffMember.userId}> : *${truncate(p.note ?? '', 150)}*`);

    if (excuses.length > 0) {
      embed.addFields({
        name: m.y6_staff_meeting_excuses({}, { locale }),
        value: joinFieldEntries(excuses, {
          more: (count) => count > 1 ? m.y6_staff_more_many({ count }, { locale }) : m.y6_staff_more_one({ count }, { locale }),
        }),
        inline: false,
      });
    }
  }

  return embed;
}

/**
 * Ligne des boutons de présence (RSVP) de l'annonce de réunion.
 * En Components V2, les boutons vivent dans `components` : toute édition de
 * l'annonce doit les repasser sinon ils disparaissent.
 */
function buildMeetingRsvpRow(meetingId: string, locale: BotLocale): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`meeting_rsvp:${meetingId}:PRESENT`)
      .setLabel(m.y6_staff_rsvp_present({}, { locale }))
      .setStyle(ButtonStyle.Success)
      .setEmoji('✅'),
    new ButtonBuilder()
      .setCustomId(`meeting_rsvp:${meetingId}:EXCUSED`)
      .setLabel(m.y6_staff_rsvp_excused({}, { locale }))
      .setStyle(ButtonStyle.Primary)
      .setEmoji('⏳'),
    new ButtonBuilder()
      .setCustomId(`meeting_rsvp:${meetingId}:ABSENT`)
      .setLabel(m.y6_staff_rsvp_absent({}, { locale }))
      .setStyle(ButtonStyle.Danger)
      .setEmoji('❌')
  );
}

export const updateMeetingAnnouncement = async (client: Client, meetingId: string) => {
  const meeting = await prisma.staffMeeting.findUnique({
    where: { id: meetingId },
    include: {
      presences: {
        include: {
          staffMember: true
        }
      }
    }
  });

  if (!meeting || !meeting.discordMessageId) return;

  const guildConfig = await prisma.guild.findUnique({
    where: { id: meeting.guildId },
    select: { meetingAnnouncementChannelId: true }
  });

  if (!guildConfig?.meetingAnnouncementChannelId) return;

  const channel = await fetchGuildChannel(client, meeting.guildId, guildConfig.meetingAnnouncementChannelId);
  if (!channel || !channel.isTextBased()) return;

  const message = await channel.messages.fetch(meeting.discordMessageId).catch(() => null);
  if (!message) return;

  const locale = await staffLocale(meeting.guildId, client);
  const embed = buildMeetingAnnouncementEmbed(meeting, locale);
  // On repasse les boutons RSVP : en Components V2 une édition sans `components`
  // efface les boutons de présence.
  await message.edit({ embeds: [embed], components: [buildMeetingRsvpRow(meeting.id, locale)] });
};

export const syncMeetingPresencesWithAbsences = async (client: Client, meetingId: string) => {
  const meeting = await prisma.staffMeeting.findUnique({
    where: { id: meetingId },
    select: { guildId: true, scheduledAt: true }
  });
  if (!meeting) return;

  const absences = await prisma.staffAbsence.findMany({
    where: {
      guildId: meeting.guildId,
      status: { in: ['APPROVED', 'ACKNOWLEDGED'] },
      startDate: { lte: meeting.scheduledAt },
      OR: [
        { endDate: { gte: meeting.scheduledAt } },
        { isIndefinite: true }
      ]
    }
  });

  for (const absence of absences) {
    await prisma.staffMeetingPresence.upsert({
      where: { meetingId_staffUserId: { meetingId, staffUserId: absence.staffUserId } },
      update: { status: 'EXCUSED', note: `Absence automatique (Staff Panel): ${absence.type} - ${absence.reason}` },
      create: { meetingId, staffUserId: absence.staffUserId, status: 'EXCUSED', note: `Absence automatique (Staff Panel): ${absence.type} - ${absence.reason}` }
    });
  }

  // Mettre à jour le message d'annonce Discord
  await updateMeetingAnnouncement(client, meetingId).catch(err => 
    logger.error('Meeting', `Failed to update announcement for ${meetingId}:`, err)
  );
};

export const MANAGER_NOTE_CATEGORIES = ['NOTE', 'PRAISE', 'WARNING', 'FOLLOWUP'];

/** Les appelants connaissent l'identifiant Discord ; la table attend celui de la fiche staff. */
const staffIdOf = async (guildId: string, userId: string) => {
  const member = await prisma.staffMember.findUnique({ where: { guildId_userId: { guildId, userId } }, select: { id: true } });
  if (!member) throw new UserFacingError('Membre du staff introuvable');
  return member.id;
};

export const getManagerNotes = async (guildId: string, userId: string) => {
  return prisma.staffManagerNote.findMany({
    where: { guildId, staffUserId: await staffIdOf(guildId, userId) },
    include: { author: true },
    orderBy: { createdAt: 'desc' },
  });
};

export const createManagerNote = async (
  guildId: string,
  targetDiscordId: string,
  authorDiscordId: string,
  content: string,
  report: { title?: string; category?: string; warningId?: string } = {}
) => {
  const staffUserId = await staffIdOf(guildId, targetDiscordId);
  const authorUserId = await staffIdOf(guildId, authorDiscordId);
  const category = report.category ?? 'NOTE';
  if (!MANAGER_NOTE_CATEGORIES.includes(category)) throw new UserFacingError('Catégorie de rapport invalide.');
  if (report.warningId) {
    const warning = await prisma.staffWarning.findFirst({ where: { id: report.warningId, guildId, staffUserId }, select: { id: true } });
    if (!warning) throw new UserFacingError('Avertissement introuvable pour ce membre.');
  }

  const note = await prisma.staffManagerNote.create({
    data: {
      guildId,
      staffUserId,
      authorUserId,
      content,
      category,
      title: report.title?.trim().slice(0, 120) || null,
      warningId: report.warningId ?? null,
    }
  });

  // Notifier le staff concerné
  const author = await prisma.staffMember.findUnique({ where: { id: authorUserId } });
  const target = await prisma.staffMember.findUnique({ where: { id: staffUserId } });

  const locale = await staffLocale(guildId);

  // Les rapports structurés sont aussi copiés sur le serveur staff lié ; une simple note reste privée.
  const client = getClient();
  if (client && (category !== 'NOTE' || note.title)) {
    const { mirrorInternalReportToStaffServer } = await import('./staffServerService.js');
    await mirrorInternalReportToStaffServer(client, guildId, {
      title: note.title,
      category,
      content,
      targetName: target?.displayName || target?.username || staffUserId,
      authorName: author?.displayName || author?.username || m.y6_staff_a_manager({}, { locale }),
    }).catch((err) => logger.warn('StaffReport', 'Miroir du rapport interne impossible', err));
  }

  if (target) {
    await notify({
      guildId,
      userId: target.userId,
      kind: 'staff.manager_note',
      title: m.y6_staff_note_title({}, { locale }),
      message: m.y6_staff_note_message({ author: author?.displayName || m.y6_staff_a_manager_lower({}, { locale }) }, { locale }),
      link: `/profile/${target.userId}`,
      actorId: author?.userId,
    }).catch(() => null);
  }

  return note;
};

// Les écritures par identifiant portent aussi le serveur : sans lui, le staff (ou une clé
// MCP) d'un autre serveur supprimait ou modifiait l'élément d'ici en connaissant son id.
// Un élément hors serveur lève l'erreur « introuvable » de Prisma, rendue en 404.
export const deleteManagerNote = async (guildId: string, id: string) => {
  return prisma.staffManagerNote.delete({
    where: { id, guildId }
  });
};

export const getPolls = async (guildId: string) => {
  return prisma.staffPoll.findMany({
    where: { guildId },
    include: {
      options: { include: { _count: { select: { votes: true } } } },
      author: { select: { username: true, displayName: true } },
      votes: { select: { staffUserId: true, optionId: true, staffMember: { select: { userId: true } } } }
    },
    orderBy: { createdAt: 'desc' },
  });
};

export const createPoll = async (
  guildId: string,
  authorUserId: string,
  title: string,
  description: string,
  options: string[],
  isAnonymous: boolean = true,
  closesAt?: Date
) => {
  const poll = await prisma.staffPoll.create({
    data: {
      guildId,
      authorUserId,
      title,
      description,
      isAnonymous,
      closesAt,
    }
  });

  if (options.length > 0) {
    await prisma.staffPollOption.createMany({
      data: options.map((opt, index) => ({
        pollId: poll.id,
        text: opt,
        sortOrder: index
      }))
    });
  }

  // Notifier tout le staff
  const staff = await prisma.staffMember.findMany({
    where: { guildId }
  });

  const locale = await staffLocale(guildId);
  await notifyMany(staff.map(s => s.userId), {
    guildId,
    kind: 'staff.poll_created',
    title: m.y6_staff_poll_title({}, { locale }),
    message: m.y6_staff_poll_message({ title }, { locale }),
    link: '/staff-management/polls',
    data: { pollId: poll.id },
  });

  return poll;
};

export const castPollVote = async (
  guildId: string,
  pollId: string,
  staffUserId: string,
  optionId: string
) => {
  // Le sondage doit être de ce serveur et ouvert, et l'option doit lui appartenir : le
  // dashboard le vérifiait déjà, l'outil MCP non.
  const poll = await prisma.staffPoll.findFirst({
    where: { id: pollId, guildId },
    select: { status: true, closesAt: true, options: { select: { id: true } } },
  });
  if (!poll) throw new Error('Sondage introuvable.');
  if (poll.status !== 'OPEN' || (poll.closesAt && poll.closesAt.getTime() <= Date.now())) {
    throw new Error('Ce sondage est clos.');
  }
  if (!poll.options.some((option) => option.id === optionId)) throw new Error('Option introuvable.');

  return prisma.staffPollVote.upsert({
    where: { pollId_staffUserId: { pollId, staffUserId } },
    update: {
      optionId
    },
    create: {
      pollId,
      optionId,
      staffUserId,
    }
  });
};

export const getProcedures = async (guildId: string) => {
  return prisma.staffProcedure.findMany({
    where: { guildId },
    include: { reads: { select: { staffUserId: true, readAt: true } } },
    orderBy: { sortOrder: 'asc' },
  });
};

export const upsertProcedure = async (
  guildId: string,
  id: string | null,
  title: string,
  content: string,
  sortOrder: number
) => {
  if (id) {
    return prisma.staffProcedure.update({
      where: { id, guildId },
      data: { title, content, sortOrder }
    });
  } else {
    const procedure = await prisma.staffProcedure.create({
      data: { guildId, title, content, sortOrder }
    });

    // Notifier tout le staff (dashboard seulement, comme avant la refonte)
    const staff = await prisma.staffMember.findMany({ where: { guildId }, select: { userId: true } });
    const locale = await staffLocale(guildId);
    await notifyMany(staff.map(s => s.userId), {
      guildId,
      kind: 'staff.procedure_published',
      title: m.y6_staff_procedure_title({}, { locale }),
      message: m.y6_staff_procedure_message({ title }, { locale }),
      link: '/procedures',
      dm: false,
    });

    return procedure;
  }
};

export const deleteProcedure = async (guildId: string, id: string) => {
  return prisma.staffProcedure.delete({
    where: { id, guildId }
  });
};

export const markProcedureAsRead = async (
  procedureId: string,
  staffUserId: string
) => {
  return prisma.staffProcedureRead.upsert({
    where: { procedureId_staffUserId: { procedureId, staffUserId } },
    update: { readAt: new Date() },
    create: { procedureId, staffUserId }
  });
};

export const getStaffAlertsAndProgression = async (guildId: string) => {
  const staff = await prisma.staffMember.findMany({
    where: { guildId },
    include: {
      activities: {
        where: {
          activityDate: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) }
        }
      },
      warnings: {
        where: { isActive: true }
      },
      // Les rapports écrits sur la personne, pas ceux qu'elle rédige comme tuteur.
      testingPeriods: { select: { reports: { select: { type: true } } } }
    }
  });

  return staff.map(member => {
    let progressionScore = 100;
    
    progressionScore -= member.warnings.length * 20;

    const reports = member.testingPeriods.flatMap(period => period.reports);
    const positiveReports = reports.filter(r => r.type === 'POSITIVE').length;
    const negativeReports = reports.filter(r => r.type === 'NEGATIVE').length;
    progressionScore += positiveReports * 10;
    progressionScore -= negativeReports * 15;

    let hasInactivityAlert = false;
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    
    const messages30d = member.activities.reduce((sum, a) => sum + a.messageCount, 0);
    const messages7d = member.activities.filter(a => a.activityDate >= sevenDaysAgo).reduce((sum, a) => sum + a.messageCount, 0);
    
    const avg30d = messages30d / 30;
    const avg7d = messages7d / 7;

    if (avg30d > 2 && avg7d < avg30d * 0.5) {
      hasInactivityAlert = true;
    }

    return {
      staffUserId: member.userId,
      progressionScore: Math.max(0, progressionScore),
      hasInactivityAlert,
      avg30d: Math.round(avg30d * 10) / 10,
      avg7d: Math.round(avg7d * 10) / 10
    };
  });
};

export const getNotifications = async (guildId: string, userId: string) => {
  return prisma.notification.findMany({
    // Même boîte que le dashboard : sans les archivées, une notification regroupée remonte à sa dernière mise à jour.
    where: { guildId, userId, archivedAt: null },
    orderBy: { updatedAt: 'desc' },
    take: 50
  });
};

export const markNotificationRead = async (id: string, userId: string) => {
  return prisma.notification.update({
    where: { id, userId },
    data: { isRead: true }
  });
};

export const markAllNotificationsRead = async (guildId: string, userId: string) => {
  const result = await prisma.notification.updateMany({
    where: { guildId, userId, isRead: false },
    data: { isRead: true }
  });
  broadcastDashboardStateChange(guildId, 'notifications_updated');
  return result;
};

/**
 * Notifie les participants d'une réunion au début et à la fin
 */
export const processMeetingNotifications = async () => {
  try {
    const now = new Date();
    const notificationWindow = 2 * 60 * 1000; // 2 minutes de fenêtre

    // 1. Vérifier les réunions qui commencent (dans les 2 minutes)
    const meetingsStarting = await prisma.staffMeeting.findMany({
      where: {
        status: 'SCHEDULED',
        scheduledAt: {
          gte: new Date(now.getTime() - 1 * 60 * 1000), // 1 minute avant
          lte: new Date(now.getTime() + notificationWindow), // 2 minutes après
        },
      },
      include: {
        presences: {
          include: {
            staffMember: true
          }
        },
        guild: { select: { id: true } }
      }
    });

    for (const meeting of meetingsStarting) {
      // Vérifier si la notification de début a déjà été envoyée
      const hasStartNotification = meeting.notificationSentAt 
        && meeting.notificationSentAt.getTime() > new Date(now.getTime() - 5 * 60 * 1000).getTime();
      
      if (!hasStartNotification) {
        // Envoyer les notifications de début
        const locale = await staffLocale(meeting.guildId);
        await notifyMany(meeting.presences.map(p => p.staffMember.userId), {
          guildId: meeting.guildId,
          kind: 'planning.meeting_started',
          title: m.y6_staff_meeting_started_title({}, { locale }),
          message: m.y6_staff_meeting_started({ title: meeting.title }, { locale }),
          link: `/planning?id=${meeting.id}`,
        });
        
        // Mettre à jour la notification date
        await prisma.staffMeeting.update({
          where: { id: meeting.id },
          data: { notificationSentAt: now }
        });
      }
    }

    // 2. Vérifier les réunions qui se terminent (30 min après + 2 min fenêtre)
    const meetingsEnding = await prisma.staffMeeting.findMany({
      where: {
        status: 'SCHEDULED',
        scheduledAt: {
          gte: new Date(now.getTime() - 32 * 60 * 1000), // 32 minutes avant (30min + 2min)
          lte: new Date(now.getTime() - 30 * 60 * 1000 + notificationWindow), // 30min + 2min après
        },
      },
      include: {
        presences: {
          include: {
            staffMember: true
          }
        },
        guild: { select: { id: true } }
      }
    });

    for (const meeting of meetingsEnding) {
      // Vérifier si la notification de fin a déjà été envoyée (30min après le début)
      const endNotificationTime = new Date(meeting.scheduledAt.getTime() + 30 * 60 * 1000);
      const hasEndNotification = meeting.notificationEndSentAt 
        && meeting.notificationEndSentAt.getTime() > endNotificationTime.getTime() - 5 * 60 * 1000;
      
      if (!hasEndNotification && meeting.status === 'SCHEDULED') {
        // Envoyer les notifications de fin
        const locale = await staffLocale(meeting.guildId);
        await notifyMany(meeting.presences.map(p => p.staffMember.userId), {
          guildId: meeting.guildId,
          kind: 'planning.meeting_ended',
          title: m.y6_staff_meeting_ended_title({}, { locale }),
          message: m.y6_staff_meeting_ended({ title: meeting.title }, { locale }),
          link: `/planning?id=${meeting.id}`,
        });
        
        // Mettre à jour la notification end date et marquer comme complétée
        await prisma.staffMeeting.update({
          where: { id: meeting.id },
          data: {
            notificationEndSentAt: now,
            status: 'COMPLETED'
          }
        });
      }
    }
  } catch (error) {
    logger.error('Meeting Notifications', 'Erreur lors du traitement des notifications de réunion:', error);
  }
};

/**
 * Enregistre une session vocale pour un membre du staff
 */
export const logStaffVoiceSession = async (
  guildId: string,
  userId: string,
  channelId: string,
  channelName: string | null,
  /** `null` : arrivée inconnue (avant un redémarrage), lue sur la session ouverte. */
  joinedAt: Date | null,
  leftAt?: Date
) => {
  try {
    // Vérifier si c'est bien un membre du staff
    const staff = await prisma.staffMember.findUnique({
      where: { guildId_userId: { guildId, userId } }
    });

    if (!staff) return;

    const duration = (from: Date) => leftAt ? Math.floor((leftAt.getTime() - from.getTime()) / 1000) : null;

    if (leftAt) {
      // Session terminée : on essaie de mettre à jour la session en cours ou d'en créer une nouvelle
      const lastSession = await prisma.staffVoiceSession.findFirst({
        where: {
          guildId,
          staffUserId: staff.id,
          channelId,
          leftAt: null
        },
        orderBy: { joinedAt: 'desc' }
      });

      if (lastSession) {
        return prisma.staffVoiceSession.update({
          where: { id: lastSession.id },
          data: {
            leftAt,
            durationSeconds: duration(joinedAt ?? lastSession.joinedAt)
          }
        });
      }
    }

    if (!joinedAt) return;

    // Création d'une nouvelle session (ouverte ou fermée)
    return prisma.staffVoiceSession.create({
      data: {
        guildId,
        staffUserId: staff.id,
        channelId,
        channelName,
        joinedAt,
        leftAt,
        durationSeconds: duration(joinedAt)
      }
    });
  } catch (error) {
    logger.error('StaffLeadership', `Erreur lors du logging de la session vocale staff: ${error}`);
  }
};

/**
 * Récupère les données du calendrier pour le staff (absences + vocal)
 */
export const getStaffCalendarData = async (guildId: string, start: Date, end: Date, staffUserIds?: string[]) => {
  let absences: Record<string, unknown>[] = [];
  let voiceSessions: Record<string, unknown>[] = [];

  try {
    absences = await prisma.staffAbsence.findMany({
      where: {
        guildId,
        status: { in: ['APPROVED', 'ACKNOWLEDGED', 'PENDING'] },
        startDate: { lte: end },
        OR: [
          { endDate: { gte: start } },
          { isIndefinite: true }
        ],
        staffMember: {
          blacklistEntries: {
            none: {
              isActive: true
            }
          }
        },
        ...(staffUserIds ? { staffUserId: { in: staffUserIds } } : {})
      },
      include: { staffMember: true }
    });
  } catch (err: unknown) {
    logger.error('StaffLeadership', `Error fetching absences: ${errorMessage(err)}`);
  }

  try {
    voiceSessions = await prisma.staffVoiceSession.findMany({
      where: {
        guildId,
        joinedAt: { gte: start, lte: end },
        staffMember: {
          blacklistEntries: {
            none: {
              isActive: true
            }
          }
        },
        ...(staffUserIds ? { staffUserId: { in: staffUserIds } } : {})
      },
      include: { staffMember: true }
    });
  } catch (err: unknown) {
    logger.error('StaffLeadership', `Error fetching voice sessions: ${errorMessage(err)}`);
  }

  let meetings: Record<string, unknown>[] = [];
  try {
    meetings = await prisma.staffMeeting.findMany({
      where: {
        guildId,
        scheduledAt: { gte: start, lte: end }
      },
      include: {
        reminders: true,
        presences: {
          where: {
            staffMember: {
              blacklistEntries: {
                none: {
                  isActive: true
                }
              }
            }
          },
          include: {
            staffMember: true
          }
        }
      }
    });
  } catch (err: unknown) {
    logger.error('StaffLeadership', `Error fetching meetings: ${(err as Error).message}`);
  }

  let calls: Record<string, unknown>[] = [];
  try {
    calls = await prisma.staffCall.findMany({
      where: {
        guildId,
        scheduledAt: { gte: start, lte: end }
      },
      include: {
        creator: true,
        reminders: true,
        invitees: {
          include: {
            staffMember: true
          }
        }
      }
    });
  } catch (err: unknown) {
    logger.error('StaffLeadership', `Error fetching calls: ${(err as Error).message}`);
  }

  let tasks: Record<string, unknown>[] = [];
  try {
    tasks = await prisma.staffTask.findMany({
      where: {
        guildId,
        OR: [
          { dueDate: { gte: start, lte: end } },
          { dueDate: null }
        ],
        assignee: {
          blacklistEntries: {
            none: {
              isActive: true
            }
          }
        },
        ...(staffUserIds ? { assignee: { id: { in: staffUserIds } } } : {})
      },
      include: {
        assignee: true,
        creator: true,
        reminders: true
      }
    });
  } catch (err: unknown) {
    logger.error('StaffLeadership', `Error fetching tasks: ${errorMessage(err)}`);
  }

  return { absences, voiceSessions, meetings, calls, tasks };
};

// ==========================================
// CALLS SERVICES
// ==========================================

export const getCalls = async (guildId: string) => {
  return prisma.staffCall.findMany({
    where: { guildId },
    include: {
      creator: true,
      invitees: { include: { staffMember: true } }
    },
    orderBy: { scheduledAt: 'desc' }
  });
};

async function resolveInviteeCUIDs(client: Client, guildId: string, ids: string[]): Promise<string[]> {
  const cuids: string[] = [];

  for (const idOrUserId of ids) {
    if (!idOrUserId) continue;

    // 1. Check if it's already a valid CUID for an existing StaffMember in this guild
    let member = await prisma.staffMember.findFirst({
      where: {
        id: idOrUserId,
        guildId
      }
    });

    if (!member) {
      // 2. Check if it's a Discord userId for an existing StaffMember in this guild
      member = await prisma.staffMember.findFirst({
        where: {
          userId: idOrUserId,
          guildId
        }
      });
    }

    if (!member) {
      // 3. Create a new StaffMember record
      let username: string | null = null;
      let displayName: string | null = null;
      let avatarUrl: string | null = null;
      try {
        const discordGuild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
        if (discordGuild) {
          const memberObj = await discordGuild.members.fetch(idOrUserId).catch(() => null);
          if (memberObj) {
            username = memberObj.user.username;
            displayName = memberObj.displayName || memberObj.user.globalName || username;
            avatarUrl = memberObj.user.displayAvatarURL() || '';
          } else {
            const userObj = await client.users.fetch(idOrUserId).catch(() => null);
            if (userObj) {
              username = userObj.username;
              displayName = userObj.globalName || username;
              avatarUrl = userObj.displayAvatarURL() || '';
            }
          }
        }
      } catch (err) {
        logger.error('StaffLeadership', `Erreur lors de la récupération des infos Discord pour le membre invité ${idOrUserId}: ${err}`);
      }

      member = await prisma.staffMember.create({
        data: {
          guildId,
          userId: idOrUserId,
          grade: 'Staff',
          username,
          displayName,
          avatarUrl
        }
      });
    }

    if (member && !cuids.includes(member.id)) {
      cuids.push(member.id);
    }
  }

  return cuids;
}

const callChannelName = (title: string) => `call-${title.toLowerCase().replace(/\s+/g, '-')}`.slice(0, 100);

export const createCall = async (
  client: Client,
  guildId: string,
  createdByUserId: string,
  title: string,
  description: string | null,
  scheduledAt: Date,
  channelMode: string,
  channelType?: string | null,
  discordChannelId?: string | null,
  isTempChannel: boolean = true,
  inviteeUserIds: string[] = [] // StaffMember IDs (CUIDs) or Discord User IDs
) => {
  try {
    const finalInviteeCUIDs = await resolveInviteeCUIDs(client, guildId, inviteeUserIds);

    const creator = await prisma.staffMember.findUnique({
      where: { guildId_userId: { guildId, userId: createdByUserId } }
    });
    if (!creator) throw new Error("Le créateur n'est pas un membre du staff.");

    const discordGuild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
    if (!discordGuild) throw new Error("Impossible d'accéder au serveur Discord.");

    let finalChannelId = discordChannelId;

    if (channelMode === 'CREATE_NEW' && channelType) {
      let categoryId = undefined;
      const voiceConfig = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { meetingVoiceChannelId: true }
      });
      if (voiceConfig?.meetingVoiceChannelId) {
        const configChan = await discordGuild.channels.fetch(voiceConfig.meetingVoiceChannelId).catch(() => null);
        if (configChan) categoryId = configChan.parentId ?? undefined;
      }

      const permissionOverwrites: OverwriteResolvable[] = [
        {
          id: discordGuild.id,
          deny: channelType === 'THREAD' ? [] : ['Connect', 'ViewChannel']
        },
        {
          id: createdByUserId,
          allow: channelType === 'THREAD' 
            ? ['ViewChannel', 'SendMessages'] 
            : ['ViewChannel', 'Connect', 'Speak', 'MuteMembers', 'MoveMembers']
        }
      ];

      const inviteeStaff = await prisma.staffMember.findMany({
        where: { id: { in: finalInviteeCUIDs } }
      });

      for (const invitee of inviteeStaff) {
        permissionOverwrites.push({
          id: invitee.userId,
          allow: channelType === 'THREAD' ? ['ViewChannel', 'SendMessages'] : ['ViewChannel', 'Connect', 'Speak']
        });
      }

      let type = ChannelType.GuildVoice;
      if (channelType === 'STAGE') type = ChannelType.GuildStageVoice;

      const newChannel = await discordGuild.channels.create({
        name: callChannelName(title),
        type,
        parent: categoryId,
        permissionOverwrites,
        reason: m.y6_staff_call_create_reason({ user: createdByUserId }, { locale: await staffLocale(guildId, client) })
      });

      finalChannelId = newChannel.id;
    }

    const validInvitees = await prisma.staffMember.findMany({
      where: { id: { in: finalInviteeCUIDs } },
      select: { id: true }
    });
    const validInviteeIds = validInvitees.map(m => m.id);

    const call = await prisma.staffCall.create({
      data: {
        guildId,
        title,
        description,
        scheduledAt,
        status: 'SCHEDULED',
        creatorId: creator.id,
        channelMode,
        channelType: channelType ?? null,
        discordChannelId: finalChannelId ?? null,
        isTempChannel,
        invitees: {
          create: validInviteeIds.map(id => ({ staffUserId: id }))
        }
      },
      include: {
        creator: true,
        invitees: { include: { staffMember: true } }
      }
    });

    const inviteeStaff = await prisma.staffMember.findMany({
      where: { id: { in: finalInviteeCUIDs } }
    });

    const locale = await staffLocale(guildId, client);
    const timeLabel = await formatGuildDateTime(guildId, scheduledAt, locale);
    await notifyMany(inviteeStaff.map(m => m.userId), {
      guildId,
      kind: 'planning.call_scheduled',
      title: m.y6_staff_call_title({}, { locale }),
      message: m.y6_staff_call_message({ title, time: timeLabel }, { locale }),
      link: '/planning',
    });

    return call;
  } catch (error) {
    logger.error('StaffLeadership', `Erreur lors de la création de l'appel: ${error instanceof Error ? error.message : error}`);
    throw error;
  }
};

export const updateCall = async (
  client: Client,
  guildId: string,
  id: string,
  data: {
    title?: string;
    description?: string | null;
    scheduledAt?: Date;
    endedAt?: Date;
    status?: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED' | 'CANCELED';
    invitees?: string[];
  }
) => {
  const existingCall = await prisma.staffCall.findFirst({
    where: { id, guildId },
    include: { invitees: true }
  });
  if (!existingCall) throw new Error("Appel introuvable.");

  const updatePayload: Record<string, unknown> = {};
  if (data.title) updatePayload.title = data.title;
  if (data.description !== undefined) updatePayload.description = data.description;
  if (data.scheduledAt) updatePayload.scheduledAt = data.scheduledAt;
  // Appel déplacé : il sera de nouveau annoncé à sa nouvelle heure.
  if (data.scheduledAt && data.scheduledAt.getTime() !== existingCall.scheduledAt.getTime()) updatePayload.startNotifiedAt = null;
  if (data.endedAt) updatePayload.endedAt = data.endedAt;
  if (data.status) updatePayload.status = data.status;

  if (data.status === 'COMPLETED' && !existingCall.endedAt) {
    updatePayload.endedAt = new Date();
  }

  if (data.invitees) {
    const resolvedCUIDs = await resolveInviteeCUIDs(client, guildId, data.invitees);
    const validMembers = await prisma.staffMember.findMany({
      where: { id: { in: resolvedCUIDs } },
      select: { id: true }
    });
    await prisma.staffCallInvitee.deleteMany({ where: { callId: id } });
    updatePayload.invitees = {
      create: validMembers.map(m => ({ staffUserId: m.id }))
    };
  }

  const updatedCall = await prisma.staffCall.update({
    where: { id, guildId },
    data: updatePayload,
    include: {
      creator: true,
      invitees: { include: { staffMember: true } }
    }
  });

  // Salon créé pour l'appel : son nom et ses accès suivent le titre et les invités.
  if ((data.title || data.invitees) && updatedCall.channelMode === 'CREATE_NEW' && updatedCall.channelType !== 'THREAD' && updatedCall.discordChannelId) {
    try {
      const channel = await fetchGuildChannel(client, guildId, updatedCall.discordChannelId);
      if (channel && 'permissionOverwrites' in channel) {
        if (data.title && data.title !== existingCall.title) await channel.setName(callChannelName(data.title));
        if (data.invitees) {
          const previous = await prisma.staffMember.findMany({
            where: { id: { in: existingCall.invitees.map(i => i.staffUserId) } },
            select: { userId: true }
          });
          const before = new Set(previous.map(p => p.userId));
          const after = new Set(updatedCall.invitees.map(i => i.staffMember.userId));
          for (const userId of after) {
            if (!before.has(userId)) await channel.permissionOverwrites.edit(userId, { ViewChannel: true, Connect: true, Speak: true });
          }
          for (const userId of before) {
            if (!after.has(userId) && userId !== updatedCall.creator.userId) await channel.permissionOverwrites.delete(userId);
          }
        }
      }
    } catch (err) {
      logger.warn('StaffLeadership', `Salon de l'appel ${id} non synchronisé : ${errorMessage(err)}`);
    }
  }

  if (data.status === 'COMPLETED' && updatedCall.isTempChannel && updatedCall.discordChannelId) {
    const discordGuild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
    if (discordGuild) {
      const channel = await discordGuild.channels.fetch(updatedCall.discordChannelId).catch(() => null);
      if (channel) {
        await channel.delete(m.y6_staff_call_ended_reason({}, { locale: await staffLocale(guildId, client) })).catch(() => null);
      }
    }
  }

  return updatedCall;
};

export const deleteCall = async (client: Client, guildId: string, id: string) => {
  const call = await prisma.staffCall.findFirst({ where: { id, guildId } });
  if (!call) return;

  if (call.discordChannelId && call.isTempChannel && call.channelMode === 'CREATE_NEW') {
    const discordGuild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
    if (discordGuild) {
      const channel = await discordGuild.channels.fetch(call.discordChannelId).catch(() => null);
      if (channel) {
        await channel.delete(m.y6_staff_call_deleted_reason({}, { locale: await staffLocale(guildId, client) })).catch(() => null);
      }
    }
  }

  return prisma.staffCall.delete({ where: { id, guildId } });
};

// ==========================================
// CALL PERMISSIONS
// ==========================================

const DEFAULT_CALL_PERMISSION_CONFIG = {
  mode: 'EVERYONE' as const,
  allowedRoleIds: [] as string[],
  allowedUserIds: [] as string[],
};

export const getCallPermissionConfig = async (guildId: string) => {
  const config = await prisma.callPermissionConfig.findUnique({ where: { guildId } });
  return config ?? { guildId, ...DEFAULT_CALL_PERMISSION_CONFIG };
};

export const updateCallPermissionConfig = async (
  guildId: string,
  data: { mode: 'EVERYONE' | 'RESTRICTED'; allowedRoleIds: string[]; allowedUserIds: string[] }
) => {
  return prisma.callPermissionConfig.upsert({
    where: { guildId },
    update: {
      mode: data.mode,
      allowedRoleIds: data.allowedRoleIds,
      allowedUserIds: data.allowedUserIds,
    },
    create: {
      guildId,
      mode: data.mode,
      allowedRoleIds: data.allowedRoleIds,
      allowedUserIds: data.allowedUserIds,
    },
  });
};

export const canUserCreateCall = async (guildId: string, userId: string, roleIds: string[]): Promise<boolean> => {
  const config = await getCallPermissionConfig(guildId);
  if (config.mode === 'EVERYONE') return true;

  if (config.allowedUserIds.includes(userId)) return true;
  return config.allowedRoleIds.some((roleId) => roleIds.includes(roleId));
};

// ==========================================
// TASKS SERVICES
// ==========================================

export const getTasks = async (guildId: string, assigneeId?: string) => {
  return prisma.staffTask.findMany({
    where: {
      guildId,
      ...(assigneeId ? { assigneeId } : {})
    },
    include: {
      assignee: true,
      creator: true
    },
    orderBy: { dueDate: 'asc' }
  });
};

export const createTask = async (
  guildId: string,
  createdByUserId: string,
  title: string,
  description: string | null,
  priority: 'LOW' | 'MEDIUM' | 'HIGH',
  dueDate: Date | null,
  // Vide : la tâche revient à son créateur.
  assigneeStaffId: string | undefined,
  // Une carte de liste de suivi peut être attribuée par un admin hors staff :
  // la tâche est alors créée au nom de la personne attitrée.
  fallbackCreatorStaffId?: string
) => {
  const creator = await prisma.staffMember.findUnique({
    where: { guildId_userId: { guildId, userId: createdByUserId } }
  });
  const creatorId = creator?.id ?? fallbackCreatorStaffId;
  if (!creatorId) throw new Error("Le créateur n'est pas un membre du staff.");

  const assigneeId = assigneeStaffId || creatorId;
  const assignee = await prisma.staffMember.findFirst({ where: { id: assigneeId, guildId }, select: { id: true } });
  if (!assignee) throw new UserFacingError('Membre du staff introuvable');

  const task = await prisma.staffTask.create({
    data: {
      guildId,
      title,
      description,
      priority,
      dueDate,
      assigneeId,
      creatorId,
      status: 'PENDING'
    },
    include: {
      assignee: true,
      creator: true
    }
  });

  if (task.assignee.userId !== createdByUserId) {
    const locale = await staffLocale(guildId);
    await notify({
      guildId,
      userId: task.assignee.userId,
      kind: 'planning.task_assigned',
      title: m.y6_staff_task_title({}, { locale }),
      message: m.y6_staff_task_message({ title, priority }, { locale }),
      link: '/planning',
      actorId: task.creator?.userId,
      data: { taskId: task.id },
    }).catch(() => null);
  }

  return task;
};

export const updateTask = async (
  guildId: string,
  id: string,
  data: {
    title?: string;
    description?: string | null;
    status?: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
    priority?: 'LOW' | 'MEDIUM' | 'HIGH';
    dueDate?: Date | null;
    durationMinutes?: number;
    assigneeId?: string;
  }
) => {
  if (data.assigneeId && !(await prisma.staffMember.findFirst({ where: { id: data.assigneeId, guildId }, select: { id: true } }))) {
    throw new UserFacingError('Membre du staff introuvable');
  }
  const previous = data.status
    ? await prisma.staffTask.findFirst({ where: { id, guildId }, select: { status: true } })
    : null;
  const task = await prisma.staffTask.update({
    where: { id, guildId },
    data,
    include: {
      assignee: true,
      creator: true
    }
  });
  if (data.status) await announceTaskCompletion(task.id, previous?.status).catch((err) => logger.warn('StaffTasks', 'Fin de tâche non publiée :', err));
  await syncDoingListItemFromTask(task).catch((err) => logger.warn('StaffTasks', 'Carte de liste de suivi non mise à jour :', err));
  return task;
};

export const deleteTask = async (guildId: string, id: string) => {
  return prisma.staffTask.delete({ where: { id, guildId } });
};
