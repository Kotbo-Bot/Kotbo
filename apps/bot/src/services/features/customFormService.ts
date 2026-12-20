import { ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle, type Client, type ButtonInteraction, type ModalSubmitInteraction } from 'discord.js';
import prisma from '../../utils/db.js';
import { Prisma, type CustomForm } from '@prisma/client';
import { kotboEventBus } from '@kotbo/core';
import { logger } from '../../utils/logger.js';
import { handleFormTrigger } from './autoResponseService.js';
import { labelFormAnswers } from './customFormAnswers.js';
import { refreshRecruitmentPanels, syncRecruitmentFormAvailability } from '../staff/recruitmentPanelService.js';
import { decideFormClosure, formClosure, formClosureMessage, isFormClosure } from './formClosure.js';
import { publishEventRegistration, registerParticipant, replyRegistrationOutcome, type RegistrationOutcome } from './customEventRegistration.js';
import { assertFreeQuota } from '../system/freeQuota.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';


// ============================================================================
// TYPES
// ============================================================================

export type CustomFormField = {
  id: string;
  type: 'short_text' | 'paragraph' | 'multiple_choice' | 'checkboxes' | 'dropdown' | 'email' | 'number' | 'date' | 'discord_connect';
  label: string;
  description?: string;
  required: boolean;
  options?: string[];
};

export type CustomFormStructure = {
  title: string;
  description?: string;
  fields: CustomFormField[];
};

// ============================================================================
// CRUD FORMULAIRES
// ============================================================================

/** Recrutements du serveur : formulaires marqués recrutement + anciens formulaires dédiés. */
export async function countRecruitmentForms(guildId: string): Promise<number> {
  const [custom, legacy] = await Promise.all([
    prisma.customForm.count({ where: { guildId, isRecruitment: true } }),
    prisma.recruitmentForm.count({ where: { guildId } }),
  ]);
  return custom + legacy;
}

/** Refuse un formulaire de plus quand le serveur a atteint le plafond de l'offre gratuite. */
async function assertFormQuota(guildId: string, isRecruitment: boolean): Promise<void> {
  if (isRecruitment) {
    await assertFreeQuota(guildId, 'recruitmentForms', () => countRecruitmentForms(guildId));
    return;
  }
  await assertFreeQuota(guildId, 'customForms', async () => {
    // Le formulaire d'appel par défaut est posé par Kotbo : il ne compte pas.
    const appeal = await prisma.banAppealConfig.findUnique({ where: { guildId }, select: { formId: true } });
    return prisma.customForm.count({
      where: { guildId, isRecruitment: false, ...(appeal?.formId ? { id: { not: appeal.formId } } : {}) },
    });
  });
}

export async function createCustomForm(
  guildId: string,
  data: {
    name: string;
    description?: string;
    structure: CustomFormStructure;
    isRecruitment?: boolean;
    requiresDiscordAuth?: boolean;
    theme?: object | null;
    customCss?: string | null;
    hierarchyId?: string | null;
  }
) {
  await assertFormQuota(guildId, data.isRecruitment ?? false);
  return prisma.customForm.create({
    data: {
      guildId,
      name: data.name,
      description: data.description,
      structure: data.structure as unknown as Prisma.InputJsonValue,
      isActive: true,
      isRecruitment: data.isRecruitment ?? false,
      requiresDiscordAuth: data.requiresDiscordAuth ?? false,
      theme: data.theme ? (data.theme as Prisma.InputJsonValue) : undefined,
      customCss: data.customCss ?? undefined,
      hierarchyId: data.hierarchyId ?? undefined,
    },
  });
}

/**
 * Ce qu'une copie reprend : questions, apparence et réglages, sans les réponses.
 * Elle naît désactivée, pour être relue avant d'être partagée, et sans date de
 * fermeture : celle de l'original est souvent déjà passée.
 */
export function copiedFormSettings(source: CustomForm) {
  return {
    description: source.description,
    structure: source.structure as Prisma.InputJsonValue,
    isActive: false,
    isRecruitment: source.isRecruitment,
    requiresDiscordAuth: source.requiresDiscordAuth,
    maxSubmissionsPerUser: source.maxSubmissionsPerUser,
    maxSubmissions: source.maxSubmissions,
    theme: (source.theme ?? undefined) as Prisma.InputJsonValue | undefined,
    customCss: source.customCss,
    hierarchyId: source.hierarchyId,
    recruitmentFlow: (source.recruitmentFlow ?? undefined) as Prisma.InputJsonValue | undefined,
    maxPendingCandidatures: source.maxPendingCandidatures,
    maxAcceptedCandidatures: source.maxAcceptedCandidatures,
    acceptedCapMode: source.acceptedCapMode,
  };
}

/** Copie un formulaire du serveur sous un autre nom ; `null` s'il n'existe pas. */
export async function duplicateCustomForm(formId: string, guildId: string, name: string) {
  const source = await prisma.customForm.findFirst({ where: { id: formId, guildId } });
  if (!source) return null;
  await assertFormQuota(guildId, source.isRecruitment);
  return prisma.customForm.create({ data: { guildId, name, ...copiedFormSettings(source) } });
}

export async function getCustomForms(guildId: string, includeStructure = false) {
  if (!includeStructure) {
    return prisma.customForm.findMany({
      where: { guildId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        guildId: true,
        name: true,
        description: true,
        isActive: true,
        isRecruitment: true,
        requiresDiscordAuth: true,
        hierarchyId: true,
        recruitmentFlow: true,
        maxSubmissionsPerUser: true,
        closesAt: true,
        maxSubmissions: true,
        maxPendingCandidatures: true,
        maxAcceptedCandidatures: true,
        acceptedCapMode: true,
        autoClosedReason: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { submissions: true, events: true } },
        hierarchy: { select: { id: true, name: true, color: true, icon: true } },
      },
    });
  }

  return prisma.customForm.findMany({
    where: { guildId },
    orderBy: { createdAt: 'desc' },
    include: {
      _count: {
        select: { submissions: true, events: true },
      },
      hierarchy: { select: { id: true, name: true, color: true, icon: true } },
    },
  });
}

export async function getCustomForm(formId: string, guildId: string) {
  return prisma.customForm.findFirst({
    where: { id: formId, guildId },
    include: {
      events: { select: { id: true, title: true, status: true } },
      _count: { select: { submissions: true } },
      hierarchy: { select: { id: true, name: true, color: true, icon: true } },
    },
  });
}

export async function updateCustomForm(
  formId: string,
  guildId: string,
  data: { name?: string; description?: string; structure?: CustomFormStructure; isActive?: boolean; isRecruitment?: boolean; requiresDiscordAuth?: boolean; hierarchyId?: string | null }
) {
  const { structure, ...rest } = data;
  return prisma.customForm.updateMany({
    where: { id: formId, guildId },
    data: {
      ...rest,
      ...(structure !== undefined && { structure: structure as unknown as Prisma.InputJsonValue }),
    },
  });
}

export async function deleteCustomForm(formId: string, guildId: string) {
  // Détacher les événements liés avant de supprimer
  await prisma.event.updateMany({
    where: { formId, guildId },
    data: { formId: null },
  });

  return prisma.customForm.deleteMany({
    where: { id: formId, guildId },
  });
}

// ============================================================================
// SOUMISSIONS
// ============================================================================

const FORM_LIMITS = { maxSubmissionsPerUser: true, closesAt: true, maxSubmissions: true } as const;

/** Motif à afficher si la date ou le nombre de réponses a fermé le formulaire, sinon `null`. */
export async function formClosedMessage(
  form: { id: string; closesAt: Date | null; maxSubmissions: number | null },
  db: Prisma.TransactionClient = prisma,
  locale: BotLocale = 'fr',
): Promise<string | null> {
  const submissions = form.maxSubmissions === null ? 0 : await db.customFormSubmission.count({ where: { formId: form.id } });
  const closure = formClosure(form, submissions, new Date());
  return closure && formClosureMessage(closure, locale);
}

/**
 * Ferme ou rouvre le formulaire d'après sa date et son nombre de réponses. Ne
 * lève jamais : `submitCustomForm` revérifie les limites à chaque réponse, cet
 * état ne sert qu'à l'affichage et aux liens publics.
 */
export async function syncFormClosure(formId: string): Promise<void> {
  try {
    const form = await prisma.customForm.findUnique({
      where: { id: formId },
      select: { guildId: true, isActive: true, isRecruitment: true, autoClosedReason: true, closesAt: true, maxSubmissions: true },
    });
    if (!form) return;
    if (!form.closesAt && form.maxSubmissions === null && !isFormClosure(form.autoClosedReason)) return;

    const submissions = form.maxSubmissions === null ? 0 : await prisma.customFormSubmission.count({ where: { formId } });
    const next = decideFormClosure(form, submissions, new Date());
    if (next.isActive === form.isActive && next.autoClosedReason === form.autoClosedReason) return;

    // Condition sur l'état lu : un staff qui change l'interrupteur entre-temps garde la main.
    const { count } = await prisma.customForm.updateMany({
      where: { id: formId, isActive: form.isActive, autoClosedReason: form.autoClosedReason },
      data: next,
    });
    if (count > 0 && form.isRecruitment) await refreshRecruitmentPanels(form.guildId, formId);
  } catch (err) {
    logger.error('CustomFormService', `Fermeture automatique du formulaire ${formId} non appliquée :`, err);
  }
}

/** Ferme les formulaires dont la date limite vient de passer. */
export async function closeExpiredForms(): Promise<void> {
  const expired = await prisma.customForm.findMany({
    where: { isActive: true, closesAt: { lte: new Date() } },
    select: { id: true },
  });
  for (const { id } of expired) await syncFormClosure(id);
}

export async function submitCustomForm(
  formId: string,
  guildId: string,
  userId: string,
  username: string | undefined,
  userTag: string | undefined,
  data: Record<string, string>,
  client?: Client,
  /** Vrai quand Discord garantit que `userId` est bien l'auteur (fenêtre Discord, page connectée). */
  identityVerified = false,
) {
  const limits = await prisma.customForm.findUnique({ where: { id: formId }, select: FORM_LIMITS });
  const save = (db: Prisma.TransactionClient) => db.customFormSubmission.create({
    data: {
      formId,
      guildId,
      userId,
      username,
      userTag,
      data: data as unknown as Prisma.InputJsonValue,
    },
  });

  // Compter puis écrire sous un verrou du formulaire : deux envois simultanés ne
  // dépassent pas la limite. Sans limite de nombre, rien à verrouiller.
  const counted = limits !== null && (limits.maxSubmissions !== null || limits.maxSubmissionsPerUser !== null);
  const check = async (db: Prisma.TransactionClient) => {
    if (!limits) return;
    const closed = await formClosedMessage({ id: formId, ...limits }, db, await resolveGuildLocale(guildId));
    if (closed) throw new UserFacingError(closed);
    if (!limits.maxSubmissionsPerUser) return;
    if (!userId || !identityVerified) {
      throw new UserFacingError(m.y2_cf_sign_in({}, { locale: await resolveGuildLocale(guildId) }));
    }
    const count = await db.customFormSubmission.count({ where: { formId, userId } });
    if (count >= limits.maxSubmissionsPerUser) {
      throw new UserFacingError(m.y2_cf_limit({ count }, { locale: await resolveGuildLocale(guildId) }));
    }
  };

  const checkAndSave = async (db: Prisma.TransactionClient) => {
    await check(db);
    return save(db);
  };
  const submission = counted
    ? await prisma.$transaction(async (tx) => {
      // `$executeRaw` et non `$queryRaw` : l'adaptateur pg refuse de lire une colonne `void`.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`custom-form:${formId}`}))`;
      return checkAndSave(tx);
    })
    : await checkAndSave(prisma);

  // Les notifications Discord, la candidature liée et les triggers peuvent
  // nécessiter plusieurs appels DB/réseau. La réponse HTTP ne doit pas attendre
  // ces traitements une fois la soumission durablement enregistrée.
  queueMicrotask(() => {
    if (limits?.maxSubmissions) void syncFormClosure(formId);
    void processCustomFormSubmissionSideEffects(formId, guildId, userId, username, data, client, identityVerified);
    void publishFormSubmitted(formId, guildId, submission.id, identityVerified ? userId : null, username ?? userTag ?? '', data);
  });

  return submission;
}

async function processCustomFormSubmissionSideEffects(
  formId: string,
  guildId: string,
  userId: string,
  username: string | undefined,
  data: Record<string, string>,
  client?: Client,
  identityVerified = false,
): Promise<void> {
  // Si le formulaire autonome est lié au recrutement, on crée également une candidature
  try {
    const form = await prisma.customForm.findUnique({
      where: { id: formId },
      select: { isRecruitment: true, name: true },
    });

    if (form?.isRecruitment) {
      const candidature = await prisma.recruitmentCandidature.create({
        data: {
          guildId,
          customFormId: formId,
          discordId: userId || null,
          username: username || null,
          data: data as unknown as Prisma.InputJsonValue,
          status: 'PENDING',
        },
      });
      await syncRecruitmentFormAvailability(formId);

      if (client) {
        const guildConfig = await prisma.guild.findUnique({
          where: { id: guildId },
          select: { recruitmentLogChannelId: true },
        });

        if (guildConfig?.recruitmentLogChannelId) {
          const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
          const channel = discordGuild?.channels.cache.get(guildConfig.recruitmentLogChannelId);
          if (channel?.isSendable()) {
            const locale = await resolveGuildLocale(guildId, discordGuild?.preferredLocale);
            const none = m.y2_cf_not_provided({}, { locale });
            await channel.send({
              embeds: [{
                title: m.y2_cf_app_title({}, { locale }),
                description: m.y2_cf_app_desc({ form: form.name, discord: userId ? `<@${userId}>` : none, name: username || none }, { locale }),
                color: 0x6366f1,
                timestamp: new Date().toISOString(),
                footer: { text: m.y2_cf_app_footer({ id: candidature.id }, { locale }) },
              }],
            });
          }
        }
      }
    }
  } catch (err) {
    logger.error('CustomFormService', 'Error processing recruitment link for custom form:', err);
  }

  // Les déclencheurs ajoutent ou retirent des rôles et écrivent en MP : jamais sur un `userId` que
  // le client a simplement déclaré, sinon n'importe qui agit sur n'importe quel membre.
  if (client && identityVerified) {
    await handleFormTrigger(guildId, userId, formId, data, client).catch((err) => {
      logger.error('CustomFormService', `Error executing trigger for form ${formId}:`, err);
    });
  }
}

async function publishFormSubmitted(
  formId: string,
  guildId: string,
  submissionId: string,
  userId: string | null,
  authorName: string,
  data: Record<string, string>,
): Promise<void> {
  try {
    const form = await prisma.customForm.findUnique({
      where: { id: formId },
      select: { name: true, structure: true },
    });
    if (!form) return;

    kotboEventBus.publish('form:submitted', {
      guildId,
      formId,
      formName: form.name,
      submissionId,
      userId: userId || null,
      authorName,
      answers: labelFormAnswers(form.structure, data),
      timestamp: Date.now(),
    });
  } catch (err) {
    logger.error('CustomFormService', `Error publishing submission of form ${formId}:`, err);
  }
}

export async function getCustomFormSubmissions(formId: string, guildId: string, limit = 100, offset = 0) {
  return prisma.customFormSubmission.findMany({
    where: { formId, guildId },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 250),
    skip: Math.max(offset, 0),
  });
}

// ============================================================================
// MODAL DISCORD POUR FORMULAIRE
// ============================================================================

/**
 * Construit un ModalBuilder Discord depuis une structure de formulaire.
 * Discord limite les modals à 5 champs de texte maximum.
 */
export function buildFormModal(
  formId: string,
  eventId: string,
  structure: CustomFormStructure,
  locale: BotLocale = 'fr',
): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(`custom-form-modal:${formId}:${eventId}`)
    .setTitle(structure.title.slice(0, 45));

  // Discord limite à 5 composants de texte par modal
  const textFields = structure.fields
    .filter(f => ['short_text', 'paragraph', 'email', 'number', 'date'].includes(f.type))
    .slice(0, 5);

  for (const field of textFields) {
    const input = new TextInputBuilder()
      .setCustomId(field.id)
      .setStyle(field.type === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(field.required);

    if (field.description) {
      input.setPlaceholder(field.description.slice(0, 100));
    }

    modal.addLabelComponents(new LabelBuilder().setLabel(field.label.slice(0, 45)).setTextInputComponent(input));
  }

  // Si aucun champ texte, ajouter un champ par défaut
  if (textFields.length === 0) {
    modal.addLabelComponents(
      new LabelBuilder().setLabel(m.y2_cf_your_message({}, { locale })).setTextInputComponent(new TextInputBuilder()
        .setCustomId('default_response')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true))
    );
  }

  return modal;
}

// ============================================================================
// HANDLER SOUMISSION MODAL
// ============================================================================

export async function handleFormModalSubmit(
  interaction: ModalSubmitInteraction,
  formId: string,
  eventId: string
) {
  const guildId = interaction.guildId!;
  const userId = interaction.user.id;

  // Collecter les réponses du modal
  const formData: Record<string, string> = {};
  for (const fieldId of interaction.fields.fields.keys()) {
    formData[fieldId] = interaction.fields.getTextInputValue(fieldId);
  }
  const withForm = formId !== 'none';
  const withEvent = Boolean(eventId) && eventId !== 'none';

  // La place est prise avant d'enregistrer les réponses : un événement complet
  // ne laisse pas de formulaire rempli pour rien.
  let outcome: RegistrationOutcome | null = null;
  if (withEvent) {
    outcome = await registerParticipant({
      eventId,
      guildId,
      userId,
      username: interaction.user.username,
      userTag: interaction.user.tag,
      formData: withForm ? formData : undefined,
    });
    if (outcome.status !== 'registered') return replyRegistrationOutcome(interaction, eventId, outcome);
  }

  if (withForm) {
    try {
      await submitCustomForm(
        formId,
        guildId,
        userId,
        interaction.user.username,
        interaction.user.tag,
        formData,
        interaction.client,
        true,
      );
    } catch (err) {
      // Réponses refusées : la place est rendue.
      if (withEvent) await removeEventRegistration(eventId, userId);
      // Limite de réponses atteinte : on le dit au membre, sans l'inscrire.
      if (err instanceof UserFacingError) return interaction.reply({ content: `⚠️ ${err.message}`, ephemeral: true });
      throw err;
    }
  }

  if (outcome) {
    if (outcome.status === 'registered') await publishEventRegistration(eventId, guildId, userId, outcome).catch((err: unknown) => logger.warn('CustomFormService', `Inscription à ${eventId} non transmise aux workflows:`, err));
    return replyRegistrationOutcome(interaction, eventId, outcome);
  }
  return interaction.reply({
    content: m.y2_cf_registered({}, { locale: await getEffectiveLocale(interaction) }),
    ephemeral: true,
  });
}

// ============================================================================
// INSCRIPTION DIRECTE (sans formulaire)
// ============================================================================

export async function handleDirectRegistration(
  interaction: ButtonInteraction,
  eventId: string
) {
  try {
    const outcome = await registerParticipant({
      eventId,
      guildId: interaction.guildId!,
      userId: interaction.user.id,
      username: interaction.user.username,
      userTag: interaction.user.tag,
    });
    if (outcome.status === 'registered') await publishEventRegistration(eventId, interaction.guildId!, interaction.user.id, outcome).catch((err: unknown) => logger.warn('CustomFormService', `Inscription à ${eventId} non transmise aux workflows:`, err));
    return await replyRegistrationOutcome(interaction, eventId, outcome);
  } catch (err) {
    logger.error('CustomFormService', 'Error registering participant:', err);
    return interaction.reply({
      content: m.y2_cf_register_failed({}, { locale: await getEffectiveLocale(interaction) }),
      ephemeral: true,
    });
  }
}

// ============================================================================
// GESTION DES INSCRITS
// ============================================================================

export async function getEventRegistrations(eventId: string) {
  return prisma.customEventRegistration.findMany({
    where: { eventId },
    orderBy: { createdAt: 'asc' },
  });
}

export async function removeEventRegistration(eventId: string, userId: string) {
  return prisma.customEventRegistration.deleteMany({
    where: { eventId, userId },
  });
}
