import { cache } from '../../utils/cache.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { staffOnly } from './staffScope.js';
import { parseAutoRejectRules, parseRecruitmentFlow, recruitmentSteps, type AutoRejectRules } from '@kotbo/shared';
import { kotboEventBus } from '@kotbo/core';
import type { Prisma } from '@prisma/client';
import type { CandidatureStatus } from '@prisma/client';
import { type ButtonInteraction, type Client, EmbedBuilder, TextChannel } from 'discord.js';
import prisma from '../../utils/db.js';
import { upsertHierarchyGradeRow, upsertStaffMemberRow } from './staffRowUpsert.js';
import { notify } from '../notifications/notifyService.js';
import { logger } from '../../utils/logger.js';
import { COLORS } from '../../utils/embeds.js';
import { createTicketWorkspace, type TicketPanelTypeConfig } from '../features/ticketService.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { recordAcceptedCandidature, syncRecruitmentFormAvailability } from './recruitmentPanelService.js';

// ============================================================================
// FIELD DETECTION HELPERS
// ============================================================================

/** Questions ouvertes dispensees de la longueur minimale */
const PARAGRAPH_EXCEPTION_KEYWORDS = [
  'expérience de modération',
  'experience de moderation',
  'expérience de modération précédente',
  'rôle que vous occupiez',
  'role que vous occupiez',
  'responsabilités principales',
  'responsabilites principales',
];

/** Returns true if this field key is the exception field (moderation experience) */
function isExceptionField(key: string): boolean {
  const lower = key.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return PARAGRAPH_EXCEPTION_KEYWORDS.some(kw => {
    const normalizedKw = kw.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return lower.includes(normalizedKw);
  });
}

/** Returns true if the field key looks like a "paragraph" question (open-ended long questions) */
function isParagraphField(key: string): boolean {
  const lower = key.toLowerCase();
  // Paragraph fields = long open text fields (not age, not yes/no, not username, not email, not micro)
  const shortFieldIndicators = [
    'âge', 'age', 'ans',
    'micro', 'microphone',
    'discord', 'pseudo', 'username', 'identifiant', "nom d'utilisateur",
    'email', 'mail',
    'prénom', 'prenom', 'nom',
    'horodateur', 'timestamp',
    'disponibilité', 'disponibilite',
    'combien de temps', 'heures par',
    'fuseau', 'timezone',
  ];
  return !shortFieldIndicators.some(ind => lower.includes(ind));
}

/** Extracts the age from the form data */
function extractAge(data: Record<string, unknown>): number | null {
  for (const [key, value] of Object.entries(data)) {
    const k = key.toLowerCase();
    if (k.includes('âge') || k.includes('age') || k.includes('ans')) {
      const val = String(value).trim();
      const num = parseInt(val, 10);
      if (!isNaN(num) && num > 0 && num < 120) return num;
    }
  }
  return null;
}

/** Checks if the user has a microphone */
function hasMicrophone(data: Record<string, unknown>): boolean | null {
  for (const [key, value] of Object.entries(data)) {
    const k = key.toLowerCase();
    if (k.includes('micro') || k.includes('microphone')) {
      const val = String(value).toLowerCase().trim();
      if (val === 'oui' || val === 'yes' || val === 'true' || val === '1') return true;
      if (val === 'non' || val === 'no' || val === 'false' || val === '0') return false;
      // Array format from Google Forms (["Oui"])
      if (Array.isArray(value)) {
        const first = String(value[0] || '').toLowerCase().trim();
        if (first === 'oui' || first === 'yes') return true;
        if (first === 'non' || first === 'no') return false;
      }
    }
  }
  return null;
}

// ============================================================================
// AUTO-REJECTION LOGIC
// ============================================================================

interface AutoRejectResult {
  rejected: boolean;
  reason: string;
}

export function checkAutoReject(data: Record<string, unknown>, rules: AutoRejectRules, locale: BotLocale): AutoRejectResult {
  if (!rules.enabled) return { rejected: false, reason: '' };

  const age = extractAge(data);
  if (age !== null && age < rules.minAge) {
    return { rejected: true, reason: m.recruit_auto_reject_age({ age, min: rules.minAge }, { locale }) };
  }

  if (rules.requireMic && hasMicrophone(data) === false) {
    return { rejected: true, reason: m.recruit_auto_reject_mic({}, { locale }) };
  }

  for (const [key, value] of Object.entries(data)) {
    if (isExceptionField(key)) continue;
    if (!isParagraphField(key)) continue;

    const text = Array.isArray(value) ? value.join(', ') : String(value || '');
    if (text.length < rules.minLength) {
      return {
        rejected: true,
        reason: m.recruit_auto_reject_length({ field: key, length: text.length, min: rules.minLength }, { locale }),
      };
    }
  }

  return { rejected: false, reason: '' };
}

// ============================================================================
// CRUD
// ============================================================================

export async function getCandidatures(guildId: string) {
  return await prisma.recruitmentCandidature.findMany({
    where: { guildId },
    orderBy: { createdAt: 'desc' },
  });
}

export async function createCandidature(
  guildId: string,
  data: Record<string, unknown>,
  options?: { client?: Client }
) {
  // Try to find identifiers in the data
  let discordId: string | null = null;
  let username: string | null = null;
  let email: string | null = null;

  // common field names for Discord ID/Username
  const keys = Object.keys(data);
  for (const key of keys) {
    const k = key.toLowerCase();
    const val = String(data[key]);
    
    // Exact match or contains for the user's specific form
    if (k.includes('discord') && (k.includes('nom') || k.includes('utilisateur') || k.includes('id') || k.includes('identifiant'))) {
      if (/^\d{17,19}$/.test(val)) {
        discordId = val;
      } else {
        username = val;
      }
    }
    
    if (k.includes('pseudo') || k.includes('username')) {
       if (!username) username = val;
    }
    if (k.includes('email') || k.includes('mail')) {
       if (!email) email = val;
    }
  }

  // If data is from Google Forms, it might be nested
  // Google Apps Script usually sends: { timestamp: "...", data: { "Field 1": ["Value"], ... } }
  const nested = data.data;
  const rawData: Record<string, unknown> =
    nested && typeof nested === 'object' && !Array.isArray(nested) ? (nested as Record<string, unknown>) : data;

  const config = await prisma.guild.findUnique({ where: { id: guildId }, select: { recruitmentAutoReject: true } });
  const locale = await resolveGuildLocale(guildId, options?.client?.guilds.cache.get(guildId)?.preferredLocale);
  const autoRejectCheck = checkAutoReject(rawData, parseAutoRejectRules(config?.recruitmentAutoReject), locale);

  const candidature = await prisma.recruitmentCandidature.create({
    data: {
      guildId,
      discordId,
      username: username || (discordId ? `User_${discordId}` : 'Candidat Anonyme'),
      email,
      data: rawData as Prisma.InputJsonValue,
      status: autoRejectCheck.rejected ? 'AUTO_REJECTED' : 'PENDING',
      autoRejected: autoRejectCheck.rejected,
      autoRejectReason: autoRejectCheck.rejected ? autoRejectCheck.reason : null,
    },
  });

  // Notifier les managers recrutement (si non auto-refusée)
  if (!autoRejectCheck.rejected) {
    const managers = await prisma.staffMember.findMany({
      where: {
        guildId,
        grade: { in: ['Manager', 'Admin', 'Administrateur', 'Fondateur', 'Direction', 'Recrutement'] }
      }
    });

    const locale = await resolveGuildLocale(guildId, options?.client?.guilds.cache.get(guildId)?.preferredLocale);
    await Promise.all(managers.map(manager => {
      const isAdmin = ['Admin', 'Administrateur', 'Fondateur', 'Direction'].includes(manager.grade);
      return notify({
        guildId,
        userId: manager.userId,
        kind: 'recruitment.application_received',
        title: isAdmin ? m.y2_rec_new_title_admin({}, { locale }) : m.y2_rec_new_title({}, { locale }),
        message: m.y2_rec_new_message({ user: String(candidature.username) }, { locale }),
        severity: isAdmin ? 'WARNING' : 'INFO',
        link: '/recruitment',
        groupKey: 'recruitment.application_received',
        data: { candidatureId: candidature.id },
      }).catch(() => null);
    }));

    // Notifier le salon configuré sur le serveur staff lié
    if (options?.client) {
      await notifyStaffServerNewCandidature(options.client, guildId, candidature).catch((err) =>
        logger.warn('Recruitment', `Impossible d'annoncer la candidature ${candidature.id} sur le serveur staff :`, err),
      );
    }
  }

  return { candidature, autoRejected: autoRejectCheck.rejected, autoRejectReason: autoRejectCheck.reason };
}

/**
 * Poste un embed de nouvelle candidature dans le salon configuré sur le serveur staff lié.
 * Silencieux si aucun lien/salon n'est configuré.
 */
async function notifyStaffServerNewCandidature(
  client: Client,
  guildId: string,
  candidature: { id: string; username: string | null; discordId: string | null; createdAt: Date },
): Promise<void> {
  const { getStaffServerNotifyChannel } = await import('./staffServerService.js');
  const channel = await getStaffServerNotifyChannel(client, guildId, 'recruitment');
  if (!channel) return;

  const mainGuildName = client.guilds.cache.get(guildId)?.name ?? guildId;
  const locale = await resolveGuildLocale(guildId, client.guilds.cache.get(guildId)?.preferredLocale);
  const dashboardUrl = process.env.DASHBOARD_URL || 'http://localhost:5173';

  const embed = new EmbedBuilder()
    .setTitle(m.y2_rec_embed_title({}, { locale }))
    .setColor(COLORS.info)
    .addFields(
      { name: m.y2_rec_candidate({}, { locale }), value: candidature.username ?? m.y2_rec_unknown({}, { locale }), inline: true },
      { name: 'Discord', value: candidature.discordId ? `<@${candidature.discordId}> (${candidature.discordId})` : m.y2_rec_not_provided({}, { locale }), inline: true },
      { name: m.y2_rec_received_at({}, { locale }), value: `<t:${Math.floor(candidature.createdAt.getTime() / 1000)}:f>`, inline: true },
      { name: m.y2_rec_file({}, { locale }), value: m.y2_rec_view_dashboard({ url: `${dashboardUrl.replace(/\/$/, '')}/recruitment` }, { locale }), inline: false },
    )
    .setFooter({ text: m.y2_rec_embed_footer({ guild: mainGuildName, id: candidature.id }, { locale }) })
    .setTimestamp();

  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
}

export async function updateCandidatureStatus(id: string, status: CandidatureStatus, notes?: string) {
  const before = await prisma.recruitmentCandidature.findUnique({ where: { id }, select: { status: true } });
  const updated = await prisma.recruitmentCandidature.update({
    where: { id },
    data: {
      status,
      ...(notes !== undefined ? { notes } : {}),
    },
  });
  if (status === 'APPROVED' && before?.status !== 'APPROVED') await recordAcceptedCandidature(updated.customFormId);
  else await syncRecruitmentFormAvailability(updated.customFormId);
  return updated;
}

export async function deleteCandidature(id: string) {
  const deleted = await prisma.recruitmentCandidature.delete({
    where: { id },
  });
  await syncRecruitmentFormAvailability(deleted.customFormId);
  return deleted;
}

// ============================================================================
// APPROVE → Create ticket for oral
// ============================================================================

export async function approveCandidature(
  client: Client,
  guildId: string,
  candidatureId: string,
  targetDiscordUserId: string,
  processedByUserId: string,
) {
  const candidature = await prisma.recruitmentCandidature.findUnique({
    where: { id: candidatureId },
    include: { customForm: { select: { recruitmentFlow: true } } },
  });
  if (!candidature) throw new Error('Candidature introuvable');

  // Update Discord ID on candidature
  await prisma.recruitmentCandidature.update({
    where: { id: candidatureId },
    data: { discordId: targetDiscordUserId, processedByUserId },
  });

  const [firstStep] = recruitmentSteps(candidature.customForm?.recruitmentFlow);
  // Parcours sans étape : accepter, c'est recruter.
  if (!firstStep) return hireCandidate(client, guildId, candidatureId, { processedByUserId });

  const ticketChannelId = firstStep.ticket
    ? await openStepTicket(client, guildId, candidature, targetDiscordUserId, firstStep.name)
    : null;

  // Update the candidature
  const updated = await prisma.recruitmentCandidature.update({
    where: { id: candidatureId },
    data: {
      status: 'ORAL',
      stepIndex: 0,
      oralResult: 'PENDING',
      ...(ticketChannelId ? { ticketChannelId } : {}),
      processedByUserId,
    },
  });

  // Une candidature de moins en attente : le poste peut rouvrir.
  await syncRecruitmentFormAvailability(updated.customFormId);

  const locale = await resolveGuildLocale(guildId, client.guilds.cache.get(guildId)?.preferredLocale);

  await notify({
    guildId,
    userId: targetDiscordUserId,
    kind: 'recruitment.application_accepted',
    title: m.y2_rec_validated_title({}, { locale }),
    message: ticketChannelId
      ? m.y2_rec_validated_ticket({ step: firstStep.name }, { locale })
      : m.y2_rec_validated({ step: firstStep.name }, { locale }),
    severity: 'SUCCESS',
    link: '/recruitment',
    actorId: processedByUserId,
  }).catch(() => null);

  return updated;
}

/** Ticket d'échange avec le candidat, ouvert par la première étape qui en demande un. */
async function openStepTicket(
  client: Client,
  guildId: string,
  candidature: { id: string; username: string | null; createdAt: Date },
  targetDiscordUserId: string,
  stepName: string,
): Promise<string> {
  const candidatureId = candidature.id;
  const guild = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guild) throw new Error('Configuration du serveur introuvable');
  const discordGuild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
  if (!discordGuild) throw new Error('Serveur Discord introuvable');

  const locale = await resolveGuildLocale(guildId, discordGuild.preferredLocale);

  // Get the target member
  const targetMember = await discordGuild.members.fetch(targetDiscordUserId).catch(() => null);
  const pseudo = targetMember?.displayName || candidature.username || m.y2_rec_candidate_default({}, { locale });

  // Entretien sur le serveur staff lié si configuré, sinon sur le serveur principal.
  // Ce lien décide aussi, plus bas, si `createTicketWorkspace` doit router le
  // salon vers ce serveur staff (`staffServerChannel`).
  const staffLink = await prisma.staffServerLink.findFirst({
    where: { mainGuildId: guildId, enabled: true, recruitmentOnStaffServer: true },
    select: { staffRecruitmentCategoryId: true },
  });

  // L'échange passe par le système de tickets générique (au lieu d'un
  // salon fabriqué à la main) : ticket réel en base, transcription à la
  // suppression, claim/close standard - au lieu d'un vocal indépendant sur
  // lequel l'équipe n'a ni contrôle ni trace.
  const ticketType: TicketPanelTypeConfig = {
    id: 'recruitment-interview',
    label: m.y2_rec_ticket_label({}, { locale }),
    mode: 'CHANNEL',
    staffServerChannel: !!staffLink,
    staffServerCategoryId: staffLink?.staffRecruitmentCategoryId ?? null,
    categoryId: guild.recruitmentCategoryId ?? null,
    staffRoleId: guild.moderatorRoleId ?? guild.baseStaffRoleId ?? null,
    lockUntilClaim: false,
    requireApproval: false,
  };

  const { ticketId } = await createTicketWorkspace(client, {
    guild: discordGuild,
    user: { id: targetDiscordUserId, username: pseudo },
    ticketType,
    guildConfig: guild,
    reason: m.y2_rec_ticket_reason({ step: stepName }, { locale }),
    description: m.y2_rec_ticket_desc({ step: stepName, user: pseudo, id: candidatureId }, { locale }),
    locale,
    // La suite ecrit dans le salon : sans place, mieux vaut une erreur
    // franche qu'une candidature avancee sans son salon.
    queueWhenFull: false,
  });

  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId }, select: { channelId: true } });
  if (!ticket?.channelId) throw new Error('Le ticket a été créé mais son salon est introuvable');

  const ticketChannel = await client.channels.fetch(ticket.channelId).catch(() => null);

  if (ticketChannel instanceof TextChannel) {
    // Détail de la candidature, en plus de l'accueil générique du ticket
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(m.y2_rec_ticket_title({ user: pseudo }, { locale }))
      .setDescription(m.y2_rec_ticket_embed({ step: stepName, user: pseudo, userId: targetDiscordUserId, ts: Math.floor(new Date(candidature.createdAt).getTime() / 1000) }, { locale }))
      .setFooter({ text: m.y2_rec_ticket_footer({ id: candidatureId }, { locale }) })
      .setTimestamp();

    await ticketChannel.send({ embeds: [embed], allowedMentions: { parse: [] } });

    // Send the mention + availability message
    await ticketChannel.send({
      content: m.y2_rec_ticket_welcome({ userId: targetDiscordUserId, step: stepName }, { locale }),
    });
  }

  logger.success('Recruitment', `Ticket créé (${ticketId}) pour ${pseudo} (${targetDiscordUserId})`);
  return ticket.channelId;
}

// ============================================================================
// REJECT  → Send DM with reason
// ============================================================================

/** Refus d'une candidature : sans compte Discord connu, aucun workflow n'a de candidat à viser. */
function publishRejection(guildId: string, candidatureId: string, userId: string | null, staffId: string | undefined, reason: string): void {
  if (!userId) return;
  kotboEventBus.publish('recruitment:rejected', {
    guildId,
    candidatureId,
    userId,
    staffId: staffId ?? null,
    reason,
    timestamp: Date.now(),
  });
}

export async function rejectCandidature(
  client: Client,
  guildId: string,
  candidatureId: string,
  reason?: string,
  processedByUserId?: string,
) {
  const candidature = await prisma.recruitmentCandidature.findUnique({ where: { id: candidatureId } });
  if (!candidature) throw new Error('Candidature introuvable');

  const discordGuild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);

  const result = await prisma.recruitmentCandidature.update({
    where: { id: candidatureId },
    data: {
      status: 'REJECTED',
      rejectionReason: reason || null,
      processedByUserId: processedByUserId || null,
    },
  });
  await syncRecruitmentFormAvailability(result.customFormId);
  publishRejection(guildId, candidatureId, candidature.discordId, processedByUserId, reason ?? '');

  if (candidature.discordId) {
    const locale = await resolveGuildLocale(guildId, discordGuild?.preferredLocale);
    await notify({
      guildId,
      userId: candidature.discordId,
      kind: 'recruitment.application_rejected',
      title: m.y2_rec_rejected_title({}, { locale }),
      message: reason
        ? m.y2_rec_rejected_reason({ guild: discordGuild?.name ?? guildId, reason }, { locale })
        : m.y2_rec_rejected_no_reason({ guild: discordGuild?.name ?? guildId }, { locale }),
      severity: 'ERROR',
      link: '/recruitment',
      actorId: processedByUserId,
    }).catch(() => null);
  }

  return result;
}

// ============================================================================
// ORAL COMPLETE → pass or fail
// ============================================================================

export async function completeOral(
  client: Client,
  guildId: string,
  candidatureId: string,
  result: 'PASSED' | 'FAILED',
  reason?: string,
  processedByUserId?: string,
  hierarchyId?: string,
  hierarchyGrade?: string,
) {
  const candidature = await prisma.recruitmentCandidature.findUnique({
    where: { id: candidatureId },
    include: { customForm: { select: { hierarchyId: true, recruitmentFlow: true } } },
  });
  if (!candidature) throw new Error('Candidature introuvable');

  const discordGuild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);

  const steps = recruitmentSteps(candidature.customForm?.recruitmentFlow);
  // Le parcours a pu être raccourci depuis : on ne dépasse pas sa dernière étape.
  const stepIndex = Math.min(candidature.stepIndex, Math.max(0, steps.length - 1));
  const stepName = steps[stepIndex]?.name ?? 'Étude de la candidature';
  const locale = await resolveGuildLocale(guildId, discordGuild?.preferredLocale);
  const stepLabel = steps[stepIndex]?.name ?? m.y2_rec_step_default({}, { locale });

  if (result === 'FAILED') {
    // Calculate reapply date (1 month from now)
    const reapplyDate = new Date();
    const day = reapplyDate.getDate();
    reapplyDate.setMonth(reapplyDate.getMonth() + 1);
    // Le 31 janvier débordait en mars : on borne au dernier jour du mois suivant.
    if (reapplyDate.getDate() !== day) reapplyDate.setDate(0);
    const reapplyTimestamp = Math.floor(reapplyDate.getTime() / 1000);

    if (candidature.discordId) {
      await notify({
        guildId,
        userId: candidature.discordId,
        kind: 'recruitment.application_rejected',
        title: m.y2_rec_step_failed_title({ step: stepLabel }, { locale }),
        message:
          m.y2_rec_step_failed({ step: stepLabel, guild: discordGuild?.name ?? guildId }, { locale }) +
          (reason ? m.y2_rec_step_failed_reason({ reason }, { locale }) : '') +
          m.y2_rec_reapply({ ts: reapplyTimestamp }, { locale }),
        severity: 'ERROR',
        link: '/recruitment',
        actorId: processedByUserId,
      }).catch(() => null);
    }

    const rejected = await prisma.recruitmentCandidature.update({
      where: { id: candidatureId },
      data: {
        oralResult: 'FAILED',
        oralNotes: reason || null,
        status: 'REJECTED',
        rejectionReason: reason || `${stepName} : non concluant`,
        reapplyAfter: reapplyDate,
        processedByUserId: processedByUserId || null,
      },
    });
    publishRejection(guildId, candidatureId, candidature.discordId, processedByUserId, rejected.rejectionReason ?? '');
    return rejected;
  }

  const next = steps[stepIndex + 1];
  if (next) {
    if (next.ticket && !candidature.discordId) throw new UserFacingError('Aucun identifiant Discord associé à la candidature.');
    const ticketChannelId = next.ticket && !candidature.ticketChannelId
      ? await openStepTicket(client, guildId, candidature, candidature.discordId!, next.name)
      : null;
    const advanced = await prisma.recruitmentCandidature.update({
      where: { id: candidatureId },
      data: {
        stepIndex: stepIndex + 1,
        ...(ticketChannelId ? { ticketChannelId } : {}),
        ...(reason ? { oralNotes: reason } : {}),
        processedByUserId: processedByUserId || null,
      },
    });
    if (candidature.discordId) {
      await notify({
        guildId,
        userId: candidature.discordId,
        kind: 'recruitment.application_accepted',
        title: m.y2_rec_next_title({}, { locale }),
        message: m.y2_rec_next_message({ step: next.name, guild: discordGuild?.name ?? guildId }, { locale }),
        severity: 'SUCCESS',
        link: '/recruitment',
        actorId: processedByUserId,
      }).catch(() => null);
    }
    return advanced;
  }

  return hireCandidate(client, guildId, candidatureId, { reason, processedByUserId, hierarchyId, hierarchyGrade });
}

/** Fin de parcours : fiche dans l'annuaire, grade, rôles et période d'essai selon le formulaire. */
async function hireCandidate(
  client: Client,
  guildId: string,
  candidatureId: string,
  { reason, processedByUserId, hierarchyId, hierarchyGrade }: { reason?: string; processedByUserId?: string; hierarchyId?: string; hierarchyGrade?: string },
) {
  const candidature = await prisma.recruitmentCandidature.findUnique({
    where: { id: candidatureId },
    include: { customForm: { select: { hierarchyId: true, recruitmentFlow: true } } },
  });
  if (!candidature) throw new Error('Candidature introuvable');
  if (!candidature.discordId) {
    throw new UserFacingError('Impossible de recruter : aucun identifiant Discord associé à la candidature.');
  }

  const discordGuild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
  const flow = parseRecruitmentFlow(candidature.customForm?.recruitmentFlow);
  const guild = await prisma.guild.findUnique({ where: { id: guildId } });

  // Si la candidature vient d'un formulaire de recrutement lié à une hiérarchie
  // (ex: "Modération" vs "Animation"), on l'utilise pour choisir le bon rôle,
  // sauf override manuel explicite (paramètre hierarchyId).
  const effectiveHierarchyId = hierarchyId ?? candidature.customForm?.hierarchyId ?? undefined;

  // Find the "Helper Test" grade or lowest level staff role, scoped to the
  // relevant hierarchy when known (avoids assigning the same role to
  // recruitments coming from different hierarchies).
  const staffRoles = await prisma.staffRole.findMany({
    where: { guildId, enabled: true, ...(effectiveHierarchyId ? { hierarchyId: effectiveHierarchyId } : {}) },
    orderBy: { level: 'asc' },
    include: { hierarchy: { select: { isStaff: true } } },
  });
  // Sans pôle désigné, le choix automatique ne tombe jamais dans un pôle hors staff.
  const automatic = effectiveHierarchyId ? staffRoles : staffRoles.filter((r) => r.hierarchy?.isStaff !== false);
  const wanted = [hierarchyGrade, flow?.grade].map((name) => staffRoles.find((r) => r.name === name)).find(Boolean);
  const targetRole = wanted ?? automatic.find(r => r.name.toLowerCase().includes('helper') || r.name.toLowerCase().includes('test')) ?? automatic[0];

  const pole = effectiveHierarchyId
    ? await prisma.staffHierarchy.findFirst({ where: { id: effectiveHierarchyId, guildId } })
    : targetRole?.hierarchyId
      ? await prisma.staffHierarchy.findFirst({ where: { id: targetRole.hierarchyId, guildId } })
      : null;
  const offStaff = pole?.isStaff === false;
  // Sans grade propre au pôle, la fiche passerait pour du staff : on refuse.
  if (offStaff && !targetRole) throw new UserFacingError(`Créez d'abord un grade dans « ${pole.name} ».`);
  const gradeName = targetRole?.name || 'Helper Test';

  // Un staff recruté dans un pôle hors staff garde son grade principal.
  const alreadyStaff = offStaff
    ? await prisma.staffMember.findFirst({ where: { guildId, userId: candidature.discordId, ...(await staffOnly(guildId)) }, select: { grade: true } })
    : null;
  const primaryGrade = alreadyStaff?.grade ?? gradeName;
  const testingDays = flow?.testingDays ?? (offStaff ? 0 : 14);

  // Get Discord member info for the staff member
  let userTag: string | undefined;
  let username: string | undefined;
  let displayName: string | undefined;
  let avatarUrl: string | undefined;

  if (discordGuild && candidature.discordId) {
    try {
      const member = await discordGuild.members.fetch(candidature.discordId).catch(() => null);
      if (member) {
        userTag = member.user.tag;
        username = member.user.username;
        displayName = member.displayName;
        avatarUrl = member.user.displayAvatarURL() || undefined;
      }
    } catch { /* ignore */ }
  }

  // Create the staff member
  const staffMember = await upsertStaffMemberRow(guildId, candidature.discordId, {
    update: {
      grade: primaryGrade,
      userTag,
      username,
      displayName,
      avatarUrl,
    },
    create: {
      grade: primaryGrade,
      userTag,
      username,
      displayName,
      avatarUrl,
    },
  });

  // Associate with hierarchy if specified (explicit override or derived from the source form)
  if (pole) {
    await upsertHierarchyGradeRow(staffMember.id, pole.id, gradeName).catch(() => null);
  }

  // Create a testing period
  if (testingDays > 0) {
    await prisma.testingPeriod.create({
      data: {
        guildId,
        staffUserId: staffMember.id,
        plannedDurationDays: testingDays,
        targetGrade: gradeName,
        hierarchyId: pole?.id ?? null,
      },
    });
  }

  // Assign Discord roles
  if (discordGuild && candidature.discordId) {
    try {
      const discordMember = await discordGuild.members.fetch(candidature.discordId).catch(() => null);
      if (discordMember) {
        const rolesToAssign: string[] = [];

        if (targetRole?.discordRoleId) rolesToAssign.push(targetRole.discordRoleId);
        if (pole?.enabled && pole.poleRoleId) rolesToAssign.push(pole.poleRoleId);
        if (!offStaff && guild?.baseStaffRoleId) rolesToAssign.push(guild.baseStaffRoleId);
        if (!offStaff && testingDays > 0 && guild?.testStaffRoleId) rolesToAssign.push(guild.testStaffRoleId);

        if (rolesToAssign.length > 0) {
          await discordMember.roles.add(rolesToAssign).catch(err =>
            logger.error('Recruitment', `Erreur attribution rôles staff: ${err.message}`)
          );
        }

        if (!offStaff && guild?.formerStaffRoleId && discordMember.roles.cache.has(guild.formerStaffRoleId)) {
          await discordMember.roles.remove(guild.formerStaffRoleId).catch(err =>
            logger.error('Recruitment', `Erreur retrait rôle ancien staff: ${err.message}`)
          );
        }
      }
    } catch (err) {
      logger.error('Recruitment', `Erreur sync rôles Discord: ${err}`);
    }
  }

  // Update the candidature
  const updated = await prisma.recruitmentCandidature.update({
    where: { id: candidatureId },
    data: {
      oralResult: 'PASSED',
      oralNotes: reason || null,
      status: 'APPROVED',
      staffMemberId: staffMember.id,
      processedByUserId: processedByUserId || null,
    },
  });

  await cache.invalidateGuild(guildId);
  logger.success('Recruitment', `Candidature ${candidatureId} APPROVED → StaffMember ${staffMember.id} créé (${gradeName})`);
  await recordAcceptedCandidature(updated.customFormId);
  kotboEventBus.publish('recruitment:hired', {
    guildId,
    candidatureId,
    userId: candidature.discordId,
    staffId: processedByUserId ?? null,
    grade: gradeName,
    timestamp: Date.now(),
  });

  if (candidature.discordId) {
    const locale = await resolveGuildLocale(guildId, discordGuild?.preferredLocale);
    await notify({
      guildId,
      userId: candidature.discordId,
      kind: 'recruitment.promoted',
      title: offStaff ? m.y2_rec_accepted_title({}, { locale }) : m.y2_rec_promoted_title({}, { locale }),
      message: offStaff
        ? m.y2_rec_joined_pole({ pole: pole.name, grade: gradeName }, { locale })
        : m.y2_rec_joined_team({ grade: gradeName }, { locale }),
      severity: 'SUCCESS',
      link: '/',
      actorId: processedByUserId,
    }).catch(() => null);
  }

  return updated;
}

// ============================================================================
// TUTOR MANAGEMENT
// ============================================================================

/** Get eligible tutors: staff members with a grade whose StaffRole level ≥ 2 */
export async function getEligibleTutors(guildId: string) {
  // First get all roles with level ≥ 2
  const eligibleRoles = await prisma.staffRole.findMany({
    where: { guildId, enabled: true, level: { gte: 2 } },
  });
  const eligibleGradeNames = eligibleRoles.map(r => r.name);

  if (eligibleGradeNames.length === 0) return [];

  // Then find staff members with those grades OR with isTutor flag
  return prisma.staffMember.findMany({
    where: {
      guildId,
      OR: [
        { grade: { in: eligibleGradeNames } },
        { isTutor: true }
      ]
    },
    orderBy: { grade: 'asc' },
  });
}

/** Assign a tutor to a candidature's testing period */
export async function assignTutor(candidatureId: string, tutorUserId: string) {
  const candidature = await prisma.recruitmentCandidature.findUnique({
    where: { id: candidatureId },
  });
  if (!candidature) throw new Error('Candidature introuvable');
  if (!candidature.staffMemberId) throw new Error('Aucun StaffMember lié à cette candidature');

  // Find the tutor's staff member record
  const tutor = await prisma.staffMember.findUnique({
    where: { guildId_userId: { guildId: candidature.guildId, userId: tutorUserId } },
  });
  if (!tutor) throw new Error('Tuteur introuvable dans le staff');

  // Find the ONGOING testing period for this staff member
  const testingPeriod = await prisma.testingPeriod.findFirst({
    where: {
      guildId: candidature.guildId,
      staffUserId: candidature.staffMemberId,
      status: 'ONGOING',
    },
  });

  if (testingPeriod) {
    await prisma.testingPeriod.update({
      where: { id: testingPeriod.id },
      data: { mentorId: tutor.id },
    });
  }

  // Update candidature
  const updated = await prisma.recruitmentCandidature.update({
    where: { id: candidatureId },
    data: { assignedTutorId: tutor.id },
  });

  // Notifier le tuteur
  const locale = await resolveGuildLocale(candidature.guildId);
  await notify({
    guildId: candidature.guildId,
    userId: tutorUserId,
    kind: 'recruitment.tutor_assigned',
    title: m.y2_rec_tutor_title({}, { locale }),
    message: m.y2_rec_tutor_message({ user: String(candidature.username) }, { locale }),
    link: '/recruitment',
  }).catch(() => null);

  return updated;
}

// ============================================================================
// CANDIDATURE HISTORY
// ============================================================================

/** Get full candidature history for a Discord user across all statuses */
export async function getCandidatureHistory(guildId: string, discordId: string) {
  return prisma.recruitmentCandidature.findMany({
    where: { guildId, discordId },
    orderBy: { createdAt: 'desc' },
  });
}

// ============================================================================
// FIELD LABEL RESOLUTION
// ============================================================================

/** Maps form field IDs to their human-readable question label, from the linked form's structure. */
async function getFormFieldLabelMap(candidature: { formId: string | null; customFormId: string | null }): Promise<Record<string, string>> {
  let structure: unknown = null;

  if (candidature.customFormId) {
    const form = await prisma.customForm.findUnique({ where: { id: candidature.customFormId }, select: { structure: true } });
    structure = form?.structure;
  } else if (candidature.formId) {
    const form = await prisma.recruitmentForm.findUnique({ where: { id: candidature.formId }, select: { structure: true } });
    structure = form?.structure;
  }

  const fields = (structure as { fields?: Array<{ id: string; label: string }> } | null)?.fields;
  if (!fields?.length) return {};
  return Object.fromEntries(fields.map((f) => [f.id, f.label]));
}

// ============================================================================
// TICKET BUTTON HANDLERS
// ============================================================================

/**
 * Gère les boutons `recruit:*` des tickets de recrutement créés avant la
 * migration vers le système de tickets générique. Les nouveaux entretiens
 * utilisent les boutons `ticket:*` (voir `approveCandidature`), gérés par
 * `handleTicketButton`.
 */
export async function handleRecruitmentButton(
  client: Client,
  customId: string,
  interaction: ButtonInteraction,
) {
  const parts = customId.split(':');
  const action = parts[1]; // claim, info, close, delete
  const candidatureId = parts[2];

  if (!candidatureId) return;

  const locale = await getEffectiveLocale(interaction);
  const candidature = await prisma.recruitmentCandidature.findUnique({ where: { id: candidatureId } });
  if (!candidature) {
    await interaction.reply({ content: m.y2_rec_not_found({}, { locale }), ephemeral: true });
    return;
  }

  if (action === 'claim') {
    const embed = new EmbedBuilder()
      .setColor(0x57f287)
      .setDescription(m.y2_rec_claimed({ userId: interaction.user.id }, { locale }))
      .setTimestamp();
    await interaction.reply({ embeds: [embed] });
  }

  else if (action === 'info') {
    const data = candidature.data as Record<string, unknown>;
    const labelMap = await getFormFieldLabelMap(candidature);
    const fields = Object.entries(data)
      .filter(([, v]) => v !== null && v !== undefined && String(v).length > 0)
      .slice(0, 25)
      .map(([k, v]) => ({
        name: (labelMap[k] || k).slice(0, 256),
        value: String(Array.isArray(v) ? v.join(', ') : v).slice(0, 1024),
        inline: String(v).length < 60,
      }));

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(m.y2_rec_info_title({ user: candidature.username || m.y2_rec_candidate({}, { locale }) }, { locale }))
      .addFields(fields)
      .setFooter({ text: m.y2_rec_info_footer({ id: candidatureId }, { locale }) })
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
  }

  else if (action === 'close') {
    const channel = interaction.channel;
    // Les salons de MP et les fils n'ont pas de surcharges de permissions.
    if (channel && 'permissionOverwrites' in channel && candidature.discordId) {
      // Remove candidate's view access
      await channel.permissionOverwrites.edit(candidature.discordId, {
        ViewChannel: false,
      }).catch(() => null);
    }

    const embed = new EmbedBuilder()
      .setColor(0xfee75c)
      .setDescription(m.y2_rec_closed({ userId: interaction.user.id }, { locale }))
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  }

  else if (action === 'delete') {
    const embed = new EmbedBuilder()
      .setColor(0xed4245)
      .setDescription(m.y2_rec_deleting({}, { locale }));

    await interaction.reply({ embeds: [embed] });

    setTimeout(async () => {
      try {
        await interaction.channel?.delete().catch(() => null);
      } catch (err) {
        logger.warn('Recruitment', `Erreur suppression ticket: ${err}`);
      }
    }, 5000);
  }
}
