import { staffOnly } from '../services/staff/staffScope.js';
import { resolveTeamGuildId } from '../services/staff/teamGuild.js';
import { type Interaction, type Client, type Guild, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalSubmitInteraction, MessageFlags, type AnySelectMenuInteraction, PermissionFlagsBits, type GuildMember, TextInputBuilder, TextInputStyle, ModalBuilder, LabelBuilder, CheckboxBuilder, StringSelectMenuBuilder } from 'discord.js';
import prisma from '../utils/db.js';
import { getCachedGuild } from '../utils/cache.js';
import { logger } from '../utils/logger.js';
import { SanctionStatus, SanctionType } from '@prisma/client';
import { COLORS, successEmbed, errorEmbed, truncate } from '../utils/embeds.js';
import { handleConfigChannelSelect, handleConfigModal, handleConfigSelectMenu } from './configHandler.js';
import { handleSetupInteraction } from '../panels/setupPanel.js';
import { renderPanelBeside, renderPanelTarget } from '../utils/interactionResponses.js';
import { parseUserCaseRoute, parseEventQuizRoute, parseEventResultRoute } from './interactionRoutes.js';
import { handleQuizInteraction, buildEventResultsView, getEventStats } from '../services/features/eventService.js';
import { buildMemberCasePanel, type MemberCaseSection } from '../services/moderation/memberCaseService.js';
import { handleRecruitmentButton } from '../services/staff/recruitmentService.js';
import { handleTicketButton, handleTicketModalSubmit, handleTicketSelectMenu } from '../services/features/ticketService.js';
import { canManageGiveaways } from '../services/features/giveawayConfigService.js';
import { getEffectiveLocale, getLocale, resolveGuildLocale, type BotLocale } from '../utils/i18n.js';
import * as gvwMessages from '../lib/paraglide/messages.js';
import { handleRpgButton, handleRpgModalSubmit, handleRpgSelectMenu } from '../services/features/rpgPanelService.js';
import { DROP_CLAIM_PREFIX, handleDropClaim } from '../services/features/dropService.js';
import { handleLotteryInteraction } from '../services/features/lotteryService.js';
import { LOTTERY_PREFIX } from '../services/features/lotteryActions.js';
import type { ActionInteraction } from '../utils/actionMenu.js';
import { TOURNEY_PREFIX, handleTourneyInteraction } from '../services/features/tournaments/tournamentsService.js';
import { handleTourneyReport, isTourneyReportId } from '../services/features/tournaments/tournamentReport.js';
import { handleTourneyTeam, isTourneyTeamId } from '../services/features/tournaments/tournamentTeams.js';
import { ADVENT_OPEN_PREFIX, EGG_CLAIM_PREFIX, handleAdventOpen, handleEggClaim } from '../services/features/seasonalEventService.js';
import { checkInMeeting, createPendingResignation } from '../services/staff/staffLeadershipService.js';
import { notifyMany } from '../services/notifications/notifyService.js';
import { handleDCInteraction } from '../services/moderation/dcDetectionService.js';
import { memberProfileIdentity } from '../services/moderation/memberIdentityService.js';
import { handleVerifyButtonClick, handleVerificationStaffAction } from '../services/moderation/securityVerificationService.js';
import { NOTE_INPUT_MAX, showModeratorNoteModal } from '../commands/moderation/note.js';
import { sendReportToAdmin } from '../commands/moderation/signal.js';
import { parseDurationToMs, recordAppliedSanction, registerBanSanction, registerKickSanction, registerTimeoutSanction, registerWarnSanction, runGuildBan } from '../services/moderation/sanctionService.js';
import { localizedErrorMessage, publicErrorMessage } from '../utils/publicError.js';
import { SanctionNotRecordedError } from '../services/moderation/sanctionErrors.js';
import { freezeMessage } from '../utils/patchV2.js';
import { runSanctionCleanup, type CleanupSanctionType } from '../services/moderation/sanctionCleanupService.js';
import { APPROVAL_PREFIX, decideApproval } from '../api/mcp/staffApproval.js';
import { FEEDBACK_BUTTON_PREFIX, GOODBYE_PREFIX, handleFeedbackButton, openGoodbyeForm, submitGoodbyeForm } from '../services/system/feedbackService.js';


/** Modal de saisie de raison (et durée pour timeout) partagé entre le select historique et les boutons rapides du casier. */
function buildSanctionReasonModal(action: string, targetUserId: string, targetUsername: string, locale: BotLocale): ModalBuilder {
  const actionLabel = action === 'warn' ? gvwMessages.b1_sanction_label_warn({}, { locale })
    : action === 'timeout' ? gvwMessages.b1_sanction_label_timeout({}, { locale })
    : action === 'kick' ? gvwMessages.b1_sanction_label_kick({}, { locale })
    : gvwMessages.b1_sanction_label_ban({}, { locale });

  const modal = new ModalBuilder()
    .setCustomId(`sanction_modal:${action}:${targetUserId}`)
    .setTitle(gvwMessages.sfm_title({ user: truncate(targetUsername, 20) }, { locale }));

  const reasonInput = new TextInputBuilder()
    .setCustomId('reason')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder(gvwMessages.sfm_reason_placeholder({}, { locale }))
    .setRequired(true)
    .setMaxLength(500);

  const rows: LabelBuilder[] = [];

  if (action === 'timeout') {
    const durationInput = new TextInputBuilder()
      .setCustomId('duration')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder(gvwMessages.sfm_duration_placeholder({}, { locale }))
      .setRequired(true)
      .setMaxLength(50);
    rows.push(new LabelBuilder().setLabel(gvwMessages.sfm_duration_label({}, { locale })).setTextInputComponent(durationInput));
  }

  rows.push(new LabelBuilder().setLabel(gvwMessages.sfm_reason_label({ action: actionLabel }, { locale })).setTextInputComponent(reasonInput));
  if (action === 'kick' || action === 'ban') {
    rows.push(new LabelBuilder()
      .setLabel(gvwMessages.sfm_delete_invites_label({}, { locale }))
      .setCheckboxComponent(new CheckboxBuilder().setCustomId('delete_invites').setDefault(false)));
  }
  modal.addLabelComponents(rows);
  return modal;
}

/** Nettoyage après sanction depuis le menu contextuel : champs de compte rendu (invitations, messages). */
async function cleanupFields(guild: Guild, userId: string, type: CleanupSanctionType, forceInvites: boolean, locale: BotLocale) {
  const result = await runSanctionCleanup(guild, userId, type, { forceInvites });
  const fields: { name: string; value: string; inline: boolean }[] = [];
  if (forceInvites || result.invites) fields.push({ name: gvwMessages.b1_invites_deleted({}, { locale }), value: String(result.invites), inline: true });
  if (result.messages) fields.push({ name: gvwMessages.b1_messages_deleted({}, { locale }), value: String(result.messages), inline: true });
  return fields;
}

async function canModerate(member: GuildMember | null, guildId: string): Promise<boolean> {
  if (!member) return false;
  if (member.permissions.has(PermissionFlagsBits.ModerateMembers)) return true;

  const guild = await getCachedGuild(guildId);
  if (guild?.moderatorRoleId && member.roles.cache.has(guild.moderatorRoleId)) {
    return true;
  }

  return false;
}

async function resolveGuildMemberByUserId(interaction: Interaction, userId: string): Promise<GuildMember | null> {
  const guild = interaction.guild;
  if (!guild) return null;
  return guild.members.fetch(userId).catch(() => null);
}

/** Actions présentes en bouton comme dans le menu « ... ». Vrai si l'identifiant a été pris en charge. */
async function routeSharedAction(interaction: ActionInteraction): Promise<boolean> {
  const { customId } = interaction;
  if (customId.startsWith('confess:')) {
    const { handleConfessionButton } = await import('../services/features/confessionInteractions.js');
    await handleConfessionButton(interaction);
    return true;
  }
  if (customId.startsWith('bet:')) {
    const { handleBetButton } = await import('../services/community/clanBetService.js');
    await handleBetButton(interaction);
    return true;
  }
  if (isTourneyReportId(customId)) {
    await handleTourneyReport(interaction);
    return true;
  }
  if (isTourneyTeamId(customId)) {
    await handleTourneyTeam(interaction);
    return true;
  }
  if (customId.startsWith(TOURNEY_PREFIX)) {
    await handleTourneyInteraction(interaction);
    return true;
  }
  if (customId.startsWith(LOTTERY_PREFIX)) {
    await handleLotteryInteraction(interaction);
    return true;
  }
  if (customId.startsWith('appeal:')) {
    const { handleAppealButton } = await import('../services/moderation/banAppealService.js');
    await handleAppealButton(interaction.client, customId, interaction);
    return true;
  }
  // L'Archipel (/archipelago) - navigation, îles, classement
  if (customId.startsWith('arc:')) {
    const { handleArchipelagoButton } = await import('../services/features/archipelago/archipelagoPanel.js');
    await handleArchipelagoButton(interaction);
    return true;
  }
  if (customId.startsWith('aegis:')) {
    const member = await resolveGuildMemberByUserId(interaction, interaction.user.id);
    if (!interaction.guildId || !(await canModerate(member, interaction.guildId))) {
      await interaction.reply({ content: gvwMessages.x2_ih_no_permission({}, { locale: await getEffectiveLocale(interaction) }), flags: [MessageFlags.Ephemeral] });
      return true;
    }
    const { handleAegisButton } = await import('../services/moderation/aegis/aegisButtons.js');
    await handleAegisButton(interaction);
    return true;
  }
  return false;
}

export async function handleButton(interaction: Interaction, client: Client): Promise<void> {
  if (interaction.isMenuActionItem()) {
    await routeSharedAction(interaction);
    return;
  }
  if (!interaction.isButton()) return;

  const { customId, guildId, user } = interaction;

  // ── « Supprimer le message » posé sur les MP du bot (voir utils/patchV2.ts) ──
  if (customId === 'dm_delete') {
    await interaction.deferUpdate();
    // Passe par le webhook d'interaction : marche même si le salon MP n'est pas en cache.
    await interaction.deleteReply();
    return;
  }

  if (customId.startsWith(GOODBYE_PREFIX)) {
    await openGoodbyeForm(interaction);
    return;
  }

  // ── Retours du dashboard : prise en charge depuis le MP des admins ──
  if (customId.startsWith(FEEDBACK_BUTTON_PREFIX)) {
    await handleFeedbackButton(interaction);
    return;
  }

  // ── Approbation staff d'une action critique demandée par l'agent MCP ──
  // Seul un administrateur du serveur décide ; la décision est lue plus tard par `consumeApproval`.
  if (customId.startsWith(APPROVAL_PREFIX)) {
    const [, verdict, requestId] = customId.split(':');
    const canDecide = Boolean(guildId)
      && (interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) || interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
    const locale = await getEffectiveLocale(interaction);
    if (!guildId || !canDecide || (verdict !== 'ok' && verdict !== 'no') || !requestId) {
      await interaction.reply({ content: gvwMessages.x2_ih_approval_admin_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    const decided = await decideApproval(guildId, requestId, verdict === 'ok', user.id);
    if (!decided) {
      await interaction.reply({ content: gvwMessages.x2_ih_approval_already_decided({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    await interaction.update({
      content: verdict === 'ok'
        ? gvwMessages.x2_ih_approval_approved_by({ userId: user.id }, { locale })
        : gvwMessages.x2_ih_approval_rejected_by({ userId: user.id }, { locale }),
      components: [],
    });
    return;
  }

  // ── Boutons « Rôle » / « Salon » / « Emoji » des logs ──
  if (customId.startsWith('logcard:')) {
    const { handleLogEntityButton } = await import('../services/moderation/logEntityCards.js');
    await handleLogEntityButton(interaction);
    return;
  }

  if (customId.startsWith('help_')) {
    const { handleHelpInteraction } = await import('../commands/utility/help.js');
    await handleHelpInteraction(interaction);
    return;
  }

  // ── Boutons posés par une automatisation : « Clic sur un bouton », puis réponse privée ──
  if (customId.startsWith('wfbtn:') && guildId) {
    const { handleWorkflowButtonClick } = await import('../services/features/workflow/buttonClick.js');
    await handleWorkflowButtonClick(interaction, client);
    return;
  }

  // ── Relances aux administrateurs : « Ne plus recevoir ces rappels » ──
  // Le bouton vit dans un message privé envoyé au payeur ou au propriétaire ;
  // il coupe les relances pour le serveur qu'il nomme.
  if (customId.startsWith('lifecycle:optout:')) {
    const targetGuildId = customId.slice('lifecycle:optout:'.length);
    if (!/^\d{17,20}$/.test(targetGuildId)) return;
    const { disableLifecycleReminders } = await import('../services/core/adminLifecycleService.js');
    await disableLifecycleReminders(targetGuildId).catch((error) => {
      logger.warn('LifecycleReminders', `Désactivation impossible pour ${targetGuildId}: ${String(error)}`);
    });
    const locale = await resolveGuildLocale(targetGuildId);
    const guildName = client.guilds.cache.get(targetGuildId)?.name ?? targetGuildId;
    await interaction.reply({
      content: gvwMessages.lcr_optout_done({ guild: guildName }, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  // ── Rappels : report de 10 min, 1 h ou 1 jour, en salon comme en MP
  if (customId.startsWith('rappel_snooze:')) {
    const { handleReminderSnooze } = await import('../services/staff/reminderService.js');
    await handleReminderSnooze(interaction);
    return;
  }

  // ── Notifications en MP : « Ne plus recevoir ce type » (notif:mute:<famille>)
  if (customId.startsWith('notif:mute:')) {
    const category = customId.slice('notif:mute:'.length);
    const { isNotificationCategory } = await import('@kotbo/contracts');
    if (!isNotificationCategory(category)) return;
    const { muteCategoryDm, categoryLabel } = await import('../services/notifications/notifyService.js');
    await muteCategoryDm(user.id, category).catch((error) => {
      logger.warn('Notification', `Coupure impossible pour ${user.id}/${category}: ${String(error)}`);
    });
    const locale = getLocale(interaction);
    await interaction.reply({
      content: gvwMessages.ntf_mute_done({ category: categoryLabel(category, locale) }, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  // ── Confidentialité : reprise du suivi de présence après /opt-out presence
  if (customId === 'optout:presence:resume') {
    const { handleOptOutPresenceResume } = await import('../commands/utility/optout.js');
    await handleOptOutPresenceResume(interaction);
    return;
  }

  // ── Outils de modération : fiche publique, mise en cache, service, rôles du staff
  if (customId.startsWith('modtools:')) {
    if (!interaction.inCachedGuild()) return;
    const [, tool, arg, extra] = customId.split(':');
    if (tool === 'sheet' && arg === 'public' && /^\d{15,25}$/.test(extra ?? '')) {
      const { handleSheetPublicButton } = await import('../commands/moderation/casier.js');
      await handleSheetPublicButton(interaction, extra);
    } else if (tool === 'casier' && arg === 'public' && /^\d{15,25}$/.test(extra ?? '')) {
      const { handleCasierPublicButton } = await import('../commands/moderation/casier.js');
      await handleCasierPublicButton(interaction, extra);
    } else if (tool === 'cache' && arg === 'enable') {
      const { handleEnableCacheButton } = await import('../commands/moderation/snipe.js');
      await handleEnableCacheButton(interaction);
    } else if (tool === 'duty' && (arg === 'on' || arg === 'off')) {
      const { handleDutyButton } = await import('../commands/moderation/duty.js');
      await handleDutyButton(interaction, arg === 'on');
    } else if (tool === 'role' && /^\d{15,25}$/.test(arg ?? '')) {
      const { handleRolePanelButton } = await import('../commands/moderation/staffPanel.js');
      await handleRolePanelButton(interaction, arg);
    }
    return;
  }

  // ── Simulateur de modération : sim:<sessionId>:<stepIndex>:<action>[:<minutes>]
  if (customId.startsWith('sim:')) {
    const [, sessionId, stepIndexRaw, action, minutesRaw] = customId.split(':');
    const { recordAnswer, SimulationError } = await import('../services/staff/simulationService.js');

    try {
      const result = await recordAnswer(
        sessionId,
        Number.parseInt(stepIndexRaw, 10),
        user.id,
        action as never,
        minutesRaw ? Number.parseInt(minutesRaw, 10) : undefined,
      );

      // Une étape déjà traitée ou une session close ne mérite qu'un accusé discret
      await interaction.reply({
        content: result
          ? `${result.correct ? '✅' : '📝'} ${result.reason}`
          : gvwMessages.x2_ih_sim_step_done({}, { locale: await getEffectiveLocale(interaction) }),
        flags: [MessageFlags.Ephemeral],
      });
    } catch (err) {
      await interaction.reply({
        content: err instanceof SimulationError
          ? `❌ ${err.message}`
          : gvwMessages.x2_ih_sim_record_error({}, { locale: await getEffectiveLocale(interaction) }),
        flags: [MessageFlags.Ephemeral],
      });
    }
    return;
  }

  // ── Pages de présentation du thread d'accueil ───────────────────────
  if (customId.startsWith('wpage:')) {
    const { handleWelcomeMenuInteraction } = await import('../services/features/welcomeThreadService.js');
    await handleWelcomeMenuInteraction(interaction);
    return;
  }

  // ── Ticket Satisfaction Survey ──────────────────────────────────────
  if (customId.startsWith('satisfaction:')) {
    const parts = customId.split(':');
    const satGuildId = parts[1];
    const ticketId = parts[2];
    const rating = parseInt(parts[3], 10);

    if (satGuildId && ticketId && rating >= 1 && rating <= 5) {
      const {
        recordSatisfaction,
        getSatisfactionCommentConfig,
        buildCommentPrompt,
        buildSatisfactionDoneEmbed,
        scheduleCommentPromptExpiry,
        markCommentPromptOpen,
        publishSatisfactionReview,
      } = await import('../services/features/ticketSatisfactionService.js');
      const satLocale = getLocale(interaction);
      const success = await recordSatisfaction(satGuildId, ticketId, user.id, rating);

      if (!success) {
        await interaction.reply({ content: gvwMessages.tsat_record_error({}, { locale: satLocale }), flags: [MessageFlags.Ephemeral] });
        return;
      }

      // Publie l'avis sans attendre : la note est acquise, un commentaire arrivé
      // plus tard viendra éditer le message déjà posté.
      void publishSatisfactionReview(client, satGuildId, ticketId, user.id);

      // La note est acquise avant de proposer la question facultative : fermer le
      // sondage sans y répondre ne doit jamais faire perdre l'évaluation.
      const commentConfig = await getSatisfactionCommentConfig(satGuildId, satLocale);
      if (!commentConfig.enabled) {
        await interaction.update({ embeds: [buildSatisfactionDoneEmbed(rating, null, satLocale)], components: [] });
        return;
      }

      const { embed, row } = buildCommentPrompt(satGuildId, ticketId, rating, commentConfig, satLocale);
      await interaction.update({ embeds: [embed], components: [row] });
      // Le minuteur ferme le sondage a la seconde pres ; la trace en base sert de
      // filet si le bot redemarre avant qu'il ne se declenche.
      await markCommentPromptOpen(satGuildId, ticketId, user.id, interaction.message, commentConfig.timeoutSeconds);
      scheduleCommentPromptExpiry(interaction.message, satGuildId, ticketId, user.id, rating, commentConfig.timeoutSeconds, satLocale);
    }
    return;
  }

  // ── Ticket Satisfaction : commentaire facultatif ────────────────────
  if (customId.startsWith('satcomment:')) {
    const [, satGuildId, ticketId] = customId.split(':');
    if (!satGuildId || !ticketId) return;

    const { getSatisfactionCommentConfig, buildCommentModal } = await import('../services/features/ticketSatisfactionService.js');
    const commentLocale = getLocale(interaction);
    const commentConfig = await getSatisfactionCommentConfig(satGuildId, commentLocale);
    await interaction.showModal(buildCommentModal(satGuildId, ticketId, commentConfig, commentLocale));
    return;
  }

  if (customId.startsWith('satskip:')) {
    const [, satGuildId, ticketId] = customId.split(':');
    if (!satGuildId || !ticketId) return;

    const { buildSatisfactionDoneEmbed, clearCommentPrompt } = await import('../services/features/ticketSatisfactionService.js');
    const stored = await prisma.ticketSatisfaction.findUnique({
      where: { guildId_ticketId_userId: { guildId: satGuildId, ticketId, userId: user.id } },
      select: { rating: true, comment: true },
    });
    await clearCommentPrompt(satGuildId, ticketId, user.id);
    await interaction.update({
      embeds: stored
        ? [buildSatisfactionDoneEmbed(stored.rating, stored.comment, getLocale(interaction))]
        : [new EmbedBuilder().setColor(COLORS.success).setTitle(gvwMessages.x2_ih_sat_thanks_title({}, { locale: await getEffectiveLocale(interaction) })).setTimestamp()],
      components: [],
    });
    return;
  }

  // ── Drop aléatoire : bouton de ramassage ────────────────────────────
  if (customId.startsWith(DROP_CLAIM_PREFIX)) {
    const dropId = customId.slice(DROP_CLAIM_PREFIX.length);
    if (!dropId) return;
    await handleDropClaim(interaction, dropId);
    return;
  }

  // ── Confessions, paris, tournois, loteries, appels, AegisAI ──
  if (await routeSharedAction(interaction)) return;

  // ── Événements saisonniers : case de l'avent, œuf à ramasser ────────
  if (customId.startsWith(ADVENT_OPEN_PREFIX)) {
    await handleAdventOpen(interaction, customId.slice(ADVENT_OPEN_PREFIX.length));
    return;
  }
  if (customId.startsWith(EGG_CLAIM_PREFIX)) {
    await handleEggClaim(interaction, customId.slice(EGG_CLAIM_PREFIX.length));
    return;
  }

  // ── RPG Drop Claim button ───────────────────────────────────────────
  if (customId.startsWith('rpg_drop_claim:')) {
    const dropId = customId.split(':')[1];
    if (!dropId) return;

    await interaction.deferUpdate().catch(() => null);
    const locale = await getEffectiveLocale(interaction);

    try {
      const result = await prisma.$transaction(async (tx) => {
        const drop = await tx.rpgDrop.findUnique({
          where: { id: dropId }
        });
        if (!drop) throw new Error(gvwMessages.x2_ih_drop_gone({}, { locale }));
        if (drop.claimed) throw new Error(gvwMessages.x2_ih_drop_claimed({}, { locale }));

        // Réservation atomique : deux clics concurrents lisent tous deux
        // claimed=false, seule cette écriture conditionnelle tranche.
        const reserved = await tx.rpgDrop.updateMany({
          where: { id: dropId, claimed: false },
          data: {
            claimed: true,
            claimedBy: user.id
          }
        });
        if (reserved.count === 0) throw new Error(gvwMessages.x2_ih_drop_claimed({}, { locale }));

        // Find or create profile:
        let userProfile = await tx.rpgProfile.findUnique({
          where: { guildId_userId: { guildId: guildId!, userId: user.id } }
        });
        if (!userProfile) {
          userProfile = await tx.rpgProfile.create({
            data: { guildId: guildId!, userId: user.id }
          });
        }

        const isCoins = drop.type === 'COINS';
        await tx.rpgProfile.update({
          where: { id: userProfile.id },
          data: isCoins
            ? { balance: { increment: drop.amount } }
            : { xp: { increment: drop.amount } }
        });

        return { drop };
      });

      if (result.drop.type !== 'COINS') {
        const { checkLevelUp } = await import('../services/features/economyService.js');
        // L'XP est déjà versée : un échec ici ne doit pas annoncer un drop raté.
        await checkLevelUp(guildId!, user.id).catch((err) => logger.error('InteractionHandler', 'Montée de niveau en échec après un drop RPG :', err));
      }

      const resourceName = result.drop.type === 'COINS' ? 'KotboCoins 🪙' : 'XP RPG ⭐';
      // Le message du drop est en Components V2 (voir utils/patchV2.ts) :
      // `interaction.message.embeds` est vide, on reconstruit donc l'embed.
      const updatedEmbed = new EmbedBuilder()
        .setTitle(gvwMessages.x2_ih_drop_title({}, { locale }))
        .setDescription(gvwMessages.x2_ih_drop_claimed_desc({ amount: result.drop.amount, resource: resourceName, userId: user.id }, { locale }))
        .setColor(COLORS.success)
        .setTimestamp();

      const disabledRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`rpg_drop_claim:${dropId}`)
          .setLabel(gvwMessages.x2_ih_drop_claimed_button({}, { locale }))
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true)
      );

      await interaction.message.edit({
        embeds: [updatedEmbed],
        components: [disabledRow]
      }).catch(() => null);

    } catch (err: unknown) {
      const errMsg = publicErrorMessage(err, gvwMessages.x2_ih_drop_claim_failed({}, { locale }));
      await interaction.followUp({
        content: `❌ ${errMsg}`,
        flags: [MessageFlags.Ephemeral]
      }).catch(() => null);
    }
    return;
  }

  // ── Raid hebdomadaire : bouton d'assaut ────────────────────────────
  if (customId === 'rpg_raid_attack') {
    if (!guildId) return;
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const [{ attackRaid, RaidError, RaidRefused }, { buildAssaultEmbed, raidRefusalText }] = await Promise.all([
      import('../services/features/rpg/rpgRaidService.js'),
      import('../services/features/rpg/rpgRaidPanel.js'),
    ]);

    try {
      const member = await resolveGuildMemberByUserId(interaction, user.id);
      const outcome = await attackRaid(interaction.client, guildId, user.id, member);
      await interaction.editReply({ embeds: [await buildAssaultEmbed(guildId, outcome)] });
    } catch (error) {
      // Un refus attendu - pas de clan, plus d'assaut, pas assez d'énergie - se dit au
      // joueur ; le reste part au journal, l'utilisateur n'ayant que faire d'une trace.
      const expected = error instanceof RaidError;
      if (!expected) logger.error('RpgRaid', `Assaut en échec sur ${guildId}:`, error);
      const locale = await resolveGuildLocale(guildId).catch(() => getLocale(interaction));
      const reason = error instanceof RaidRefused ? raidRefusalText(error.refusal, locale)
        : expected ? error.message
        : gvwMessages.rpg_raid_panel_attack_failed({}, { locale });
      await interaction.editReply({
        embeds: [errorEmbed(gvwMessages.rpg_raid_panel_attack_error({}, { locale }), reason)],
      }).catch(() => null);
    }
    return;
  }

  // ── RPG Admin Reset Confirm/Cancel buttons ─────────────────────────
  if (customId.startsWith('rpg_reset_confirm:')) {
    const component = customId.split(':')[1] as 'all' | 'profiles' | 'items' | 'config' | 'guilds';
    const member = await resolveGuildMemberByUserId(interaction, user.id);
    const locale = await getEffectiveLocale(interaction);
    if (!member || !member.permissions.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({ content: gvwMessages.x2_ih_reset_admin_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    await interaction.deferUpdate();

    const { adminResetGuildEconomy } = await import('../services/features/economyService.js');
    const { restored } = await adminResetGuildEconomy(guildId!, component);

    const componentLabels: Record<string, string> = {
      all: gvwMessages.x2_ih_reset_component_all({}, { locale }),
      profiles: gvwMessages.x2_ih_reset_component_profiles({}, { locale }),
      items: gvwMessages.x2_ih_reset_component_items({}, { locale }),
      config: gvwMessages.x2_ih_reset_component_config({}, { locale }),
      guilds: gvwMessages.x2_ih_reset_component_guilds({}, { locale })
    };

    const restitution = restored.players > 0
      ? gvwMessages.x2_ih_reset_restitution({ coins: restored.coins.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-US'), players: restored.players }, { locale })
      : '';

    await interaction.editReply({
      embeds: [successEmbed(gvwMessages.x2_ih_reset_done_title({}, { locale }), gvwMessages.x2_ih_reset_done_desc({ component: componentLabels[component] || component, restitution }, { locale }))],
      components: []
    });
    return;
  }

  if (customId === 'rpg_reset_cancel') {
    const locale = await getEffectiveLocale(interaction);
    await interaction.update({
      embeds: [errorEmbed(gvwMessages.x2_ih_reset_cancel_title({}, { locale }), gvwMessages.x2_ih_reset_cancel_desc({}, { locale }))],
      components: []
    });
    return;
  }

  // ── Giveaway validation admin approval buttons ─────────────────────
  // Les modérateurs valident, comme avant, mais aussi les rôles gestionnaires
  // de giveaways : sinon l'équipe qui lance les concours ne peut pas en
  // valider les gagnants.
  //
  // Ces quatre réponses suivent la langue du serveur, comme tout le reste du
  // module : un serveur anglophone recevait du français au milieu de concours
  // entièrement traduits. Le reste de ce fichier parle encore français en dur.
  if (customId.startsWith('giveaway_val_approve:')) {
    const giveawayId = customId.split(':')[1];
    const member = await resolveGuildMemberByUserId(interaction, user.id);
    if (!(await canModerate(member, guildId!)) && !(await canManageGiveaways(member, guildId!))) {
      const locale = await resolveGuildLocale(guildId!);
      await interaction.reply({
        content: `❌ ${gvwMessages.gvw_btn_forbidden_approve({}, { locale })}`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferUpdate();

    const { approveGiveawayWinners } = await import('../services/features/giveawayService.js');
    await approveGiveawayWinners(client, giveawayId);
    return;
  }

  if (customId.startsWith('giveaway_val_reroll:')) {
    const giveawayId = customId.split(':')[1];
    const member = await resolveGuildMemberByUserId(interaction, user.id);
    const locale = await resolveGuildLocale(guildId!);
    if (!(await canModerate(member, guildId!)) && !(await canManageGiveaways(member, guildId!))) {
      await interaction.reply({
        content: `❌ ${gvwMessages.gvw_btn_forbidden_reroll({}, { locale })}`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const { rerollGiveaway } = await import('../services/features/giveawayService.js');
    const drawn = await rerollGiveaway(client, giveawayId, interaction.guildId ?? undefined);

    await interaction.editReply({
      content: drawn
        ? `✅ ${gvwMessages.gvw_btn_reroll_done({}, { locale })}`
        : `❌ ${gvwMessages.gvw_btn_reroll_none({}, { locale })}`,
    });
    return;
  }

  // ── Giveaway buttons ────────────────────────────────────────────────
  if (customId.startsWith('giveaway_check:')) {
    const { handleGiveawayCheck } = await import('../services/features/giveawayService.js');
    await handleGiveawayCheck(interaction);
    return;
  }

  if (customId.startsWith('giveaway_list:')) {
    const { handleGiveawayList } = await import('../services/features/giveawayService.js');
    await handleGiveawayList(interaction);
    return;
  }

  if (customId.startsWith('giveaway_join:')) {
    const { handleGiveawayJoin } = await import('../services/features/giveawayService.js');
    await handleGiveawayJoin(interaction);
    return;
  }

  // ── Sondage interserveur des annonces globales ──────────────────────
  if (customId.startsWith('bcpoll:')) {
    const { handleBroadcastPollVote } = await import('../services/system/broadcastService.js');
    await handleBroadcastPollVote(interaction);
    return;
  }

  // ── Demande d'avis des annonces globales : le bouton ouvre le formulaire ──
  if (customId.startsWith('bcfb:')) {
    const { handleBroadcastFeedbackButton } = await import('../services/system/broadcastService.js');
    await handleBroadcastFeedbackButton(interaction);
    return;
  }

  // ── Reaction Role buttons ───────────────────────────────────────────
  if (customId.startsWith('role_toggle:')) {
    const { handleRoleToggleInteraction } = await import('../services/features/reactionRoleService.js');
    await handleRoleToggleInteraction(interaction);
    return;
  }

  if (customId.startsWith('qotd:')) {
    const { handleDailyQuestionButton } = await import('../services/features/dailyQuestionService.js');
    await handleDailyQuestionButton(interaction);
    return;
  }

  // ── Suggestion buttons ──────────────────────────────────────────────
  if (customId.startsWith('suggest_vote:')) {
    const { handleSuggestionVote } = await import('../services/features/suggestionService.js');
    const type = customId.split(':')[2] as 'up' | 'down';
    await handleSuggestionVote(interaction, type);
    return;
  }

  // ── Suggestion form button ───────────────────────────────────────────
  if (customId === 'suggest_form_open') {
    const [{ buildSuggestionModal }, { getSuggestionSettings }] = await Promise.all([
      import('../services/features/suggestionModal.js'),
      import('../services/features/suggestionSettings.js'),
    ]);
    const [locale, settings] = await Promise.all([
      getEffectiveLocale(interaction),
      guildId ? getSuggestionSettings(guildId) : null,
    ]);
    await interaction.showModal(buildSuggestionModal(locale, settings?.categories));
    return;
  }

  const caseRoute = parseUserCaseRoute(customId);
  if (caseRoute) {
    const caseLocale = await getEffectiveLocale(interaction);
    if (!guildId) {
      await interaction.reply({ content: gvwMessages.x2_ih_case_server_only({}, { locale: caseLocale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    const member = await resolveGuildMemberByUserId(interaction, user.id);
    if (!(await canModerate(member, guildId))) {
      await interaction.reply({ content: gvwMessages.x2_ih_case_no_permission({}, { locale: caseLocale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    if (caseRoute.action === 'close') {
      await interaction.update({ content: gvwMessages.x2_ih_case_closed({}, { locale: caseLocale }), embeds: [], components: [] });
      return;
    }

    if (caseRoute.action === 'note') {
      const targetUser = await client.users.fetch(caseRoute.userId).catch(() => null);
      await showModeratorNoteModal(interaction, caseRoute.userId, targetUser?.username ?? gvwMessages.x2_ih_case_user_fallback({}, { locale: caseLocale }));
      return;
    }

    // Boutons rapides Warn/Timeout/Kick/Ban du casier → modal de raison
    if (caseRoute.action === 'sanction' && caseRoute.sanctionType) {
      // showModal doit partir dans les trois secondes : les deux lectures se font en parallèle.
      const [locale, targetUser] = await Promise.all([
        getEffectiveLocale(interaction),
        client.users.fetch(caseRoute.userId).catch(() => null),
      ]);
      const targetUsername = targetUser?.username ?? gvwMessages.sfm_unknown_user({}, { locale });
      await interaction.showModal(buildSanctionReasonModal(caseRoute.sanctionType, caseRoute.userId, targetUsername, locale));
      return;
    }

    // Bouton "Révoquer" d'une sanction active : lève la sanction côté Discord puis en base
    if (caseRoute.action === 'revoke' && caseRoute.sanctionId) {
      let revokeFailed = false;
      const sanction = await prisma.sanction.findFirst({
        where: { id: caseRoute.sanctionId, guildId },
      });

      if (sanction && sanction.status === SanctionStatus.ACTIVE) {
        const motif = gvwMessages.x2_ih_case_revoke_reason({ tag: user.tag }, { locale: caseLocale });

        try {
          if (sanction.groupId) {
            // Sanction de groupe (comptes liés) : la révoquer lève toutes celles du groupe et les clôt.
            const { liftSanctionGroup } = await import('../services/moderation/linkedSanctionService.js');
            await liftSanctionGroup(interaction.client, guildId, sanction.groupId, motif);
            const after = await prisma.sanction.findUnique({ where: { id: sanction.id }, select: { status: true } });
            revokeFailed = after?.status === SanctionStatus.ACTIVE;
          } else {
            const { liftOnDiscord } = await import('../services/moderation/sanctionLift.js');
            await liftOnDiscord(interaction.client, interaction.guild!, sanction, motif);
            await prisma.sanction.update({
              where: { id: sanction.id },
              data: { status: SanctionStatus.RESOLVED, resolvedAt: new Date(), nextActionAt: null },
            });
          }
        } catch (err) {
          revokeFailed = true;
          logger.warn('Sanctions', `Révocation de ${sanction.id} impossible: ${String(err)}`);
        }
      }

      const panel = await buildMemberCasePanel(interaction.guild!, caseRoute.userId, 'sanctions', caseRoute.pageIndex ?? 0);
      await renderPanelBeside(interaction, {
        // embeds: [] vide les embeds des anciens panels legacy, requis pour la conversion en Components V2
        embeds: [],
        components: panel.components,
        files: panel.files,
        flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
      });
      if (revokeFailed) {
        await interaction.followUp({ content: gvwMessages.x2_ih_case_revoke_failed({}, { locale: caseLocale }), flags: [MessageFlags.Ephemeral] });
      }
      return;
    }

    const section: MemberCaseSection = caseRoute.section ?? 'resume';
    const pageIndex = caseRoute.action === 'prev'
      ? Math.max(0, (caseRoute.pageIndex ?? 0) - 1)
      : caseRoute.action === 'next'
        ? (caseRoute.pageIndex ?? 0) + 1
        : caseRoute.pageIndex ?? 0;

    const panel = await buildMemberCasePanel(interaction.guild!, caseRoute.userId, section, pageIndex);
    // `renderPanelBeside` et non `renderPanelTarget` : « Voir le casier » est
    // pose sur des logs et des cartes de sanction, que l'`update` remplacait
    // par le casier - le log etait alors perdu pour tout le serveur.
    await renderPanelBeside(interaction, {
      embeds: [],
      components: panel.components,
      files: panel.files,
      flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
    });
    return;
  }

  // Recruitment ticket buttons
  if (customId.startsWith('recruit:')) {
    await handleRecruitmentButton(client, customId, interaction);
    return;
  }

  // Staff server lifecycle buttons (offboarding kick/keep)
  if (customId.startsWith('staffserver:')) {
    const { handleStaffServerButton } = await import('../services/staff/staffServerService.js');
    await handleStaffServerButton(client, customId, interaction);
    return;
  }

  if (customId.startsWith('funriddle:')) {
    const { handleRiddleButton } = await import('../services/features/riddleInteractions.js');
    await handleRiddleButton(interaction);
    return;
  }

  // Anniversaires : vœux sous l'annonce, message permanent d'inscription.
  if (customId === 'bday:wish' || customId === 'bday:panel' || customId === 'bday:gift') {
    const { handleBirthdayWishButton, handleBirthdayPanelButton, handleBirthdayGiftButton } = await import('../services/features/birthdayInteractions.js');
    const handle = { 'bday:wish': handleBirthdayWishButton, 'bday:panel': handleBirthdayPanelButton, 'bday:gift': handleBirthdayGiftButton }[customId];
    await handle(interaction);
    return;
  }

  // Cellule de suivi : message permanent (écrire, ressources).
  if (customId.startsWith('wellbeing:open:') || customId === 'wellbeing:resources') {
    const { handleWellbeingPanelButton } = await import('../commands/utility/wellbeing.js');
    await handleWellbeingPanelButton(interaction);
    return;
  }

  // Ticket system buttons
  if (customId.startsWith('ticket:')) {
    await handleTicketButton(client, customId, interaction);
    return;
  }

  // Convocations : créneaux, disponibilité, décision du staff, clôture
  if (customId.startsWith('absence:decide:') && interaction.isButton()) {
    const { handleAbsenceDecisionButton } = await import('../services/staff/staffLeadershipService.js');
    await handleAbsenceDecisionButton(interaction);
    return;
  }

  if (customId.startsWith('convoc:')) {
    const { handleConvocationButton } = await import('../services/moderation/convocationService.js');
    await handleConvocationButton(interaction);
    return;
  }

  // Hub RPG (/rpg) - navigation, voyage, combat, guilde, boutons Payer/Vendre/Admin
  if (customId.startsWith('rpg:')) {
    await handleRpgButton(client, customId, interaction);
    return;
  }

  // La Tour (/tower) - ascension roguelite, boutique d'éclats, classement
  if (customId.startsWith('twr:')) {
    const { handleTowerButton } = await import('../services/features/rpg/rpgTowerPanel.js');
    await handleTowerButton(client, customId, interaction);
    return;
  }

  // Boutique du serveur (/boutique) - fiche d'une offre, achat, cadeau, code promo
  if (customId.startsWith('shop:')) {
    const { handleShopButton } = await import('../services/shop/shopPanel.js');
    await handleShopButton(client, customId, interaction);
    return;
  }

  // Hôtel des ventes (/market) - étal, fiche d'annonce, achat, retrait, mise en vente
  if (customId.startsWith('mkt:')) {
    const { handleMarketButton } = await import('../services/economy/marketplacePanel.js');
    await handleMarketButton(client, customId, interaction);
    return;
  }

  // Admin Permission Lock - approve/reject buttons (DM or staff channel, DM has no guildId)
  if (customId.startsWith('adminlock:')) {
    const { handleAdminLockButton } = await import('../services/moderation/adminLockService.js');
    await handleAdminLockButton(client, customId, interaction);
    return;
  }

  // Regulation acceptance button
  if (customId === 'regulation_accept') {
    const locale = await getEffectiveLocale(interaction);
    if (!guildId) {
      await interaction.reply({ content: gvwMessages.x2_ih_not_in_server({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      const guild = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { regulationRoleId: true },
      });

      const discordGuild = interaction.guild;
      if (!discordGuild) {
        await interaction.editReply({ content: gvwMessages.x2_ih_reg_guild_missing({}, { locale }) });
        return;
      }

      const member = await discordGuild.members.fetch(user.id).catch(() => null);
      if (!member) {
        await interaction.editReply({ content: gvwMessages.x2_ih_reg_member_missing({}, { locale }) });
        return;
      }

      const roleId = guild?.regulationRoleId;
      let role = roleId ? discordGuild.roles.cache.get(roleId) : null;

      if (!role) {
        // Find existing "Vérifié" role or create it
        const verifiedRoleName = gvwMessages.x2_ih_reg_role_name({}, { locale });
        role = discordGuild.roles.cache.find((r) => r.name === verifiedRoleName) ?? null;
        if (!role) {
          try {
            role = await discordGuild.roles.create({
              name: verifiedRoleName,
              reason: gvwMessages.x2_ih_reg_role_reason({}, { locale }),
            });
          } catch (err) {
            logger.error('RegulationButton', `Impossible de créer le rôle 'Vérifié' :`, err);
            await interaction.editReply({ content: gvwMessages.x2_ih_reg_role_create_failed({}, { locale }) });
            return;
          }
        }

        // Update database with the new or found role ID
        await prisma.guild.update({
          where: { id: guildId },
          data: { regulationRoleId: role.id },
        });
      }

      if (member.roles.cache.has(role.id)) {
        await interaction.editReply({ content: gvwMessages.x2_ih_reg_already({}, { locale }) });
        return;
      }

      await member.roles.add(role, gvwMessages.x2_ih_reg_accept_reason({}, { locale })).catch((err) => {
        logger.error('RegulationButton', `Impossible d'attribuer le rôle de vérification :`, err);
        throw err;
      });

      await interaction.editReply({ content: gvwMessages.x2_ih_reg_accepted({}, { locale }) });
    } catch (err) {
      logger.error('RegulationButton', `Erreur lors de l'acceptation du règlement :`, err);
      await interaction.editReply({ content: gvwMessages.x2_ih_reg_assign_error({}, { locale }) });
    }
    return;
  }



  // ── Captcha à pavé (touches réservées au membre visé) ────────────────
  if (customId.startsWith('kpcaptcha:')) {
    const { handleKeypadButton } = await import('../services/moderation/captchaService.js');
    await handleKeypadButton(interaction);
    return;
  }

  // ── Captcha vocal (boutons destinés aux arrivants, pas au staff) ─────
  if (customId.startsWith('vcaptcha:')) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const locale = await getEffectiveLocale(interaction);

    const member = await resolveGuildMemberByUserId(interaction, user.id);
    if (!member) {
      await interaction.editReply({ content: gvwMessages.x2_ih_vcaptcha_member_missing({}, { locale }) });
      return;
    }

    const { getRaidProtectionConfig } = await import('../services/moderation/raidProtectionService.js');
    const config = await getRaidProtectionConfig(guildId!);
    if (!config) {
      await interaction.editReply({ content: gvwMessages.x2_ih_vcaptcha_inactive({}, { locale }) });
      return;
    }

    const session = await prisma.captchaSession.findFirst({
      where: { guildId: guildId!, userId: user.id, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
    });
    // Un raid ou Shield impose le captcha même réglage éteint : c'est la session qui fait foi.
    if (!session) {
      await interaction.editReply({
        content: config.captchaEnabled
          ? gvwMessages.x2_ih_vcaptcha_none_pending({}, { locale })
          : gvwMessages.x2_ih_vcaptcha_inactive({}, { locale }),
      });
      return;
    }

    const action = customId.split(':')[1];

    if (action === 'start' || action === 'repeat') {
      const { enqueueMember, replayCode } = await import('../services/moderation/voiceCaptchaService.js');
      const result = action === 'start'
        ? await enqueueMember(member, config)
        : await replayCode(member);

      if (!result.ok) {
        await interaction.editReply({ content: gvwMessages.x2_ih_vcaptcha_queue_failed({ reason: result.reason }, { locale }) });
        return;
      }

      if (result.immediate) {
        await interaction.editReply({ content: gvwMessages.x2_ih_vcaptcha_replay({}, { locale }) });
        return;
      }

      const seconds = Math.ceil(result.estimatedWaitMs / 1000);
      await interaction.editReply({
        content: result.position === 1
          ? gvwMessages.x2_ih_vcaptcha_soon({}, { locale })
          : gvwMessages.x2_ih_vcaptcha_position({ position: result.position, seconds }, { locale }),
      });
      return;
    }

    if (action === 'fallback') {
      const { dequeueMember } = await import('../services/moderation/voiceCaptchaService.js');
      const { deliverImageCaptcha } = await import('../services/moderation/captchaService.js');
      dequeueMember(guildId!, user.id);
      await deliverImageCaptcha(member, config, session.id);
      await interaction.editReply({ content: gvwMessages.x2_ih_vcaptcha_fallback_sent({}, { locale }) });
      return;
    }

    await interaction.editReply({ content: gvwMessages.x2_ih_unknown_action({}, { locale }) });
    return;
  }

  // ── Honeypot : « C'était une erreur » pendant le délai avant sanction ──
  if (customId.startsWith('hp:mistake:') && interaction.isButton()) {
    const { handleHoneypotMistake } = await import('../events/honeypot.js');
    await handleHoneypotMistake(interaction);
    return;
  }

  // ── Automod des tags : boutons de l'alerte de vague ──────────────────
  // Les permissions (Bannir / Exclure temporairement) sont vérifiées par le handler.
  if (customId.startsWith('tagwave:') && interaction.isButton() && interaction.inCachedGuild()) {
    const { handleTagWaveButton } = await import('../services/moderation/tagAutomod/tagAutomodService.js');
    await handleTagWaveButton(interaction);
    return;
  }

  // ── Shield : boutons du panneau ──────────────────────────────────────
  // Pas de contrôle de permission : le panneau vit dans un salon réservé à
  // l'équipe, l'accès au salon fait office de droit.
  if (customId.startsWith('shield:set:') && interaction.inCachedGuild()) {
    const { isShieldLevel, setShieldLevel, shieldLevelMeta } = await import('../services/moderation/shieldService.js');
    const level = Number(customId.split(':')[2]);
    if (!isShieldLevel(level)) return;
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const shieldLocale = await getEffectiveLocale(interaction);
    const result = await setShieldLevel(interaction.guild, level, user.id);
    const meta = shieldLevelMeta(level, shieldLocale);
    await interaction.editReply({
      content: [
        `${meta.emoji} **Shield ${level} : ${meta.name}**. ${meta.summary}`,
        ...(result.warnings.length ? ['', gvwMessages.x2_ih_shield_partial({}, { locale: shieldLocale }), ...result.warnings.map((w) => `• ${w}`)] : []),
      ].join('\n'),
    });
    return;
  }

  // ── Protection anti-raid (raid mode, reports staff) ──────────────────
  if (customId.startsWith('rprot:')) {
    const locale = await getEffectiveLocale(interaction);
    const member = await resolveGuildMemberByUserId(interaction, user.id);
    if (!(await canModerate(member, guildId!))) {
      await interaction.reply({ content: gvwMessages.x2_ih_no_permission({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    const [, action, entityId] = customId.split(':');

    if (action === 'raidmode_off') {
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
      const { getRaidProtectionConfig, deactivateRaidMode } = await import('../services/moderation/raidProtectionService.js');
      const config = await getRaidProtectionConfig(guildId!);
      if (!config?.raidModeActive) {
        await interaction.editReply({ content: gvwMessages.x2_ih_rprot_raid_inactive({}, { locale }) });
        return;
      }
      await deactivateRaidMode(interaction.guild!, config);
      await interaction.editReply({ content: gvwMessages.x2_ih_rprot_raid_off({}, { locale }) });
      // Désactive le bouton sur le message d'alerte
      await interaction.message.edit({ components: [] }).catch(() => null);
      return;
    }

    if (action === 'vision_confirm' || action === 'vision_dismiss') {
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
      const { decideVisionReview } = await import('../services/moderation/visionService.js');
      const confirm = action === 'vision_confirm';
      const decision = await decideVisionReview(client, entityId, user.id, confirm);
      if (!decision.ok) {
        await interaction.editReply({ content: `ℹ️ ${decision.reason}` });
        await interaction.message.edit({ components: [] }).catch(() => null);
        return;
      }
      await interaction.editReply({
        content: confirm
          ? gvwMessages.x2_ih_vision_confirmed({ sanction: decision.sanction ? gvwMessages.x2_ih_vision_sanctioned({ sanction: decision.sanction }, { locale }) : '' }, { locale })
          : gvwMessages.x2_ih_vision_dismissed({}, { locale }),
      });
      const note = confirm ? gvwMessages.x2_ih_vision_decision_confirmed({ userId: user.id }, { locale }) : gvwMessages.x2_ih_vision_decision_dismissed({ userId: user.id }, { locale });
      await freezeMessage(interaction.message, `**${gvwMessages.x2_ih_decision_field({}, { locale })}**\n${note}`, confirm ? 0xed4245 : 0x57f287);
      return;
    }

    if (action === 'invite_approve' || action === 'invite_reject') {
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
      const { approveInviteRequest, rejectInviteRequest } = await import('../services/moderation/inviteGuardService.js');
      const approved = action === 'invite_approve';
      const request = approved
        ? await approveInviteRequest(client, interaction.guildId ?? '', entityId, user.id)
        : await rejectInviteRequest(client, interaction.guildId ?? '', entityId, user.id);
      if (!request) {
        await interaction.editReply({ content: gvwMessages.x2_ih_rprot_request_handled({}, { locale }) });
        return;
      }
      await interaction.editReply({
        content: approved
          ? gvwMessages.x2_ih_invite_approved({ detail: request.approvedInviteCode ? gvwMessages.x2_ih_invite_new_link({ creatorId: request.creatorId, code: request.approvedInviteCode }, { locale }) : gvwMessages.x2_ih_invite_recreate_failed({}, { locale }) }, { locale })
          : gvwMessages.x2_ih_invite_rejected({}, { locale }),
      });
      const note = approved ? gvwMessages.x2_ih_approval_approved_by({ userId: user.id }, { locale }) : gvwMessages.x2_ih_approval_rejected_by({ userId: user.id }, { locale });
      await freezeMessage(interaction.message, `**${gvwMessages.x2_ih_decision_field({}, { locale })}**\n${note}`, approved ? 0x57f287 : 0xed4245);
      return;
    }

    if (action === 'incident_accept' || action === 'incident_refuse') {
      const { handleIncidentButton } = await import('../services/moderation/reportInteractions.js');
      await handleIncidentButton(interaction, action, entityId ?? '');
      return;
    }

    if (action === 'report_resolve' || action === 'report_dismiss') {
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
      const { handleReportDecision } = await import('../services/moderation/reportService.js');
      const resolved = action === 'report_resolve';
      const report = await handleReportDecision(interaction.client, interaction.guildId ?? '', entityId, { id: user.id, tag: user.tag }, resolved);
      if (!report) {
        await interaction.editReply({ content: gvwMessages.x2_ih_report_handled({}, { locale }) });
        return;
      }
      await interaction.editReply({ content: resolved ? gvwMessages.x2_ih_report_resolved({}, { locale }) : gvwMessages.x2_ih_report_dismissed({}, { locale }) });
      // Fige l'embed staff : plus de boutons + note de traitement
      const note = resolved ? gvwMessages.x2_ih_report_treated_by({ userId: user.id }, { locale }) : gvwMessages.x2_ih_report_rejected_by({ userId: user.id }, { locale });
      await freezeMessage(interaction.message, `**${gvwMessages.x2_ih_report_treatment_field({}, { locale })}**\n${note}`, resolved ? 0x57f287 : 0x99aab5);
      return;
    }
    return;
  }

  // ── Ban Hygiene (comptes supprimés) ──────────────────────────────────
  if (customId.startsWith('banhygiene:')) {
    const member = await resolveGuildMemberByUserId(interaction, user.id);
    if (!(await canModerate(member, guildId!))) {
      await interaction.reply({ content: gvwMessages.x2_ih_no_permission({}, { locale: await getEffectiveLocale(interaction) }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    const { handleBanHygieneButton } = await import('../services/moderation/banHygieneService.js');
    await handleBanHygieneButton(interaction);
    return;
  }

  // ── Security Verification Buttons ────────────────────────────────────
  if (customId.startsWith('secverif_start_')) {
    const DASHBOARD_URL = process.env.DASHBOARD_URL || 'http://localhost:5173';
    await handleVerifyButtonClick(interaction, DASHBOARD_URL);
    return;
  }

  if (customId.startsWith('secverif_validate:') || customId.startsWith('secverif_reject:')) {
    const member = await resolveGuildMemberByUserId(interaction, user.id);
    if (!(await canModerate(member, guildId!))) {
      await interaction.reply({ content: gvwMessages.x2_ih_no_permission({}, { locale: await getEffectiveLocale(interaction) }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    await handleVerificationStaffAction(interaction);
    return;
  }

  // ── Warn-Threshold Verification Trigger (NOTIFY_STAFF mode) ──────────
  if (customId.startsWith('verif_threshold_trigger:')) {
    const locale = await getEffectiveLocale(interaction);
    const member = await resolveGuildMemberByUserId(interaction, user.id);
    if (!(await canModerate(member, guildId!))) {
      await interaction.reply({ content: gvwMessages.x2_ih_verif_no_permission({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    const targetUserId = customId.split(':')[1];
    if (!targetUserId) return;
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    try {
      const targetUser = await interaction.client.users.fetch(targetUserId).catch(() => null);
      if (!targetUser) {
        await interaction.editReply({ content: gvwMessages.x2_ih_verif_user_missing({}, { locale }) });
        return;
      }
      const targetMember = guildId ? await interaction.guild?.members.fetch(targetUserId).catch(() => null) ?? null : null;
      // Force-trigger the full auto path regardless of mode so staff can manually initiate
      const { createVerificationSession, buildVerificationUrl, buildVerificationEmbed } = await import('../services/moderation/securityVerificationService.js');
      const { getDashboardUrl } = await import('../api/shared.js');
      const { queueAuditLog } = await import('../utils/auditLogger.js');
      const guildConfig = await prisma.guild.findUnique({
        where: { id: guildId! },
        select: {
          verificationEmbedTitle: true,
          verificationEmbedDesc: true,
          verificationEmbedColor: true,
          verificationLevelCommand: true,
          verificationWarnReason: true,
        },
      });
      const dashboardUrl = getDashboardUrl();
      const token = await createVerificationSession(guildId!, targetUserId, guildConfig?.verificationLevelCommand || 'HIGH');
      const verifyUrl = buildVerificationUrl(dashboardUrl, guildId!, token);
      const { embed, row } = buildVerificationEmbed(
        interaction.guild?.name ?? gvwMessages.x2_ih_verif_server_fallback({}, { locale }),
        guildConfig?.verificationEmbedTitle ?? gvwMessages.x2_ih_verif_default_title({}, { locale }),
        guildConfig?.verificationEmbedDesc ?? gvwMessages.x2_ih_verif_default_desc({}, { locale }),
        guildConfig?.verificationEmbedColor ?? '#5865F2',
        verifyUrl,
      );
      const reason = guildConfig?.verificationWarnReason ?? gvwMessages.x2_ih_verif_default_reason({}, { locale });
      embed.addFields({ name: gvwMessages.x2_ih_verif_reason_field({}, { locale }), value: reason });

      // Timeout the member
      const TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;
      let timeoutOk = false;
      if (targetMember?.moderatable) {
        await targetMember.timeout(TIMEOUT_MS, gvwMessages.x2_ih_verif_timeout_reason({ tag: user.tag }, { locale })).then(() => { timeoutOk = true; }).catch(() => {});
      }
      let dmSent = false;
      try {
        await targetUser.send({ embeds: [embed], components: [row] });
        dmSent = true;
      } catch {}

      queueAuditLog({
        guildId: guildId!,
        user: `${user.tag} (${user.id})`,
        action: 'Vérification forcée via seuil warns (staff)',
        context: `${targetUser.tag} (${targetUser.id})`,
        module: 'Vérification',
        eventType: 'Manuel',
        details: `Lancée depuis le bouton de notification staff. Timeout: ${timeoutOk ? 'Oui' : 'Non'}. DM: ${dmSent ? 'Oui' : 'Non'}.`,
      });

      // Remove the button from the original message
      await interaction.message?.edit({ components: [] }).catch(() => {});

      await interaction.editReply({
        content: `${gvwMessages.x2_ih_verif_started({ userId: targetUserId }, { locale })}\n${!timeoutOk ? gvwMessages.x2_ih_verif_no_timeout({}, { locale }) : ''}\n${!dmSent ? gvwMessages.x2_ih_verif_no_dm({}, { locale }) : ''}`.trim(),
      });
    } catch (err) {
      logger.error('InteractionHandler', 'Erreur verif_threshold_trigger:', err);
      await interaction.editReply({ content: gvwMessages.x2_ih_generic_error({}, { locale }) });
    }
    return;
  }


  // ── Double Account Buttons ───────────────────────────────────────────
  if (customId.startsWith('dc_')) {
    const member = await resolveGuildMemberByUserId(interaction, user.id);
    if (!(await canModerate(member, guildId!))) {
      await interaction.reply({ content: gvwMessages.x2_ih_dc_no_permission({}, { locale: await getEffectiveLocale(interaction) }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    await handleDCInteraction(interaction);
    return;
  }

  if (customId.startsWith('meeting_rsvp:')) {
    const parts = customId.split(':');
    const meetingId = parts[1];
    const status = parts[2] as 'PRESENT' | 'ABSENT' | 'EXCUSED'; // issu du customId

    if (!status || !meetingId) return;

    const locale = await getEffectiveLocale(interaction);
    if (!guildId) {
      await interaction.reply({ content: gvwMessages.x2_ih_not_in_server({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    const staffMember = await prisma.staffMember.findFirst({
      // L'identifiant vient du bouton : la réunion doit être celle de l'équipe du membre.
      where: { guildId: await resolveTeamGuildId(client, guildId), userId: user.id, guild: { staffMeetings: { some: { id: meetingId } } } },
    });

    if (!staffMember) {
      await interaction.reply({
        content: gvwMessages.x2_ih_meeting_not_staff({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    // Cas "S'excuser" -> On demande une raison via Modal
    if (status === 'EXCUSED') {
      const modal = new ModalBuilder()
        .setCustomId(`meeting_excuse_modal:${meetingId}`)
        .setTitle(gvwMessages.x2_ih_meeting_excuse_title({}, { locale }));

      const reasonInput = new TextInputBuilder()
        .setCustomId('excuse_reason')
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder(gvwMessages.x2_ih_meeting_excuse_placeholder({}, { locale }))
        .setRequired(true)
        .setMaxLength(500);

      const row = new LabelBuilder().setLabel(gvwMessages.x2_ih_meeting_excuse_label({}, { locale })).setTextInputComponent(reasonInput);
      modal.addLabelComponents(row);

      await interaction.showModal(modal);
      return;
    }

    try {
      const labels: Record<string, string> = {
        PRESENT: gvwMessages.x2_ih_meeting_present({}, { locale }),
        ABSENT: gvwMessages.x2_ih_meeting_absent({}, { locale })
      };

      await checkInMeeting(client, meetingId, staffMember.id, status);

      let response: string = gvwMessages.x2_ih_meeting_status({ status: labels[status] || status }, { locale });
      if (status === 'ABSENT') {
        response += gvwMessages.x2_ih_meeting_auto_absence({}, { locale });
      }

      await interaction.reply({
        content: response,
        flags: [MessageFlags.Ephemeral],
      });
    } catch (error) {
      logger.error('Handler', `Error during meeting RSVP: ${error}`);
      await interaction.reply({
        content: gvwMessages.x2_ih_meeting_record_error({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
    }
    return;
  }

  if (customId.startsWith('event-custom-register:')) {
    const eventId = customId.split(':')[1];
    if (eventId) {
      const { handleCustomEventRegisterButton } = await import('../services/features/eventService.js');
      await handleCustomEventRegisterButton(interaction, eventId);
    }
    return;
  }

  if (customId.startsWith('event-team-invite:')) {
    const [, verdict, registrationId] = customId.split(':');
    if (registrationId) {
      const { handleTeamInvite } = await import('../services/features/customEventTeams.js');
      await handleTeamInvite(interaction, verdict === 'yes', registrationId);
    }
    return;
  }

  if (customId.startsWith('event-custom-unregister:')) {
    const eventId = customId.split(':')[1];
    if (eventId) {
      const { handleCustomEventUnregisterButton } = await import('../services/features/customEventRegistration.js');
      await handleCustomEventUnregisterButton(interaction, eventId);
    }
    return;
  }

  if (customId.startsWith('event-ctf-submit-flag-btn:')) {
    const eventId = customId.split(':')[1];
    if (!eventId) return;

    const modal = new ModalBuilder()
      .setCustomId(`modal:event-ctf-submit-flag:${eventId}`)
      .setTitle(gvwMessages.ctf_btn_submit({}, { locale: await getEffectiveLocale(interaction) }));

    const flagInput = new TextInputBuilder()
      .setCustomId('ctf_flag_input')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('FLAG{...}')
      .setRequired(true);

    modal.addLabelComponents(new LabelBuilder().setLabel('Flag').setTextInputComponent(flagInput));
    await interaction.showModal(modal);
    return;
  }

  if (customId.startsWith('event-ctf-progress-btn:')) {
    const eventId = customId.split(':')[1];
    if (!eventId) return;

    const { buildCtfParticipantProgress } = await import('../services/features/eventService.js');
    await buildCtfParticipantProgress(interaction, eventId);
    return;
  }

  if (customId.startsWith('event-ctf-leaderboard-btn:')) {
    const eventId = customId.split(':')[1];
    if (!eventId) return;

    const { buildCtfLeaderboard } = await import('../services/features/eventService.js');
    await buildCtfLeaderboard(interaction, eventId);
    return;
  }

  const eventRoute = parseEventQuizRoute(customId);
  if (eventRoute && eventRoute.optionIndex !== undefined) {
    await handleQuizInteraction(interaction, eventRoute.questionId, eventRoute.optionIndex);
    return;
  }

  const resultRoute = parseEventResultRoute(customId);
  if (resultRoute) {
    const results = await buildEventResultsView(interaction, resultRoute.eventId, resultRoute.page);
    // « Voir les détails » est aussi sur les résultats publics : là, on répond en privé.
    if (interaction.message.flags.has(MessageFlags.Ephemeral)) await interaction.update(results);
    else await interaction.reply({ ...results, flags: [MessageFlags.Ephemeral] });
    return;
  }

  if (customId.startsWith('event-stats:')) {
    const parts = customId.split(':');
    const eventId = parts[1];
    const locale = await getEffectiveLocale(interaction);
    if (!eventId) {
      await interaction.reply({ content: gvwMessages.x2_ih_event_not_found({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    try {
      const stats = await getEventStats(eventId);
      if (!stats) {
        await interaction.reply({ content: gvwMessages.x2_ih_event_no_stats({}, { locale }), flags: [MessageFlags.Ephemeral] });
        return;
      }

      const embed = new EmbedBuilder()
        .setTitle(gvwMessages.x2_ih_event_stats_title({}, { locale }))
        .setDescription(stats.questionText ? truncate(stats.questionText, 200) : gvwMessages.x2_ih_event_distribution({}, { locale }))
        .setColor(COLORS.info)
        .setTimestamp();

      const distribution = stats.distribution || {};
      const total = Object.values(distribution).reduce((s: number, v) => s + (Number(v) || 0), 0);

      (Object.keys(distribution) || []).forEach((k) => {
        const idx = parseInt(k, 10);
        const label = (stats.options && stats.options[idx]) ? stats.options[idx] : gvwMessages.x2_ih_event_option({ n: idx + 1 }, { locale });
        const count = distribution[idx] ?? 0;
        embed.addFields({ name: `${label}`, value: gvwMessages.x2_ih_event_votes({ count }, { locale }), inline: true });
      });

      embed.addFields({ name: gvwMessages.x2_ih_event_total({}, { locale }), value: `${total}`, inline: true });

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`event-result-page:${eventId}:0`).setLabel(gvwMessages.x2_ih_event_details({}, { locale })).setStyle(ButtonStyle.Secondary)
      );

      await interaction.reply({ embeds: [embed], components: [row], flags: [MessageFlags.Ephemeral] });
    } catch (err) {
      logger.error('Handler', 'Error showing event stats:', err);
      await interaction.reply({ content: gvwMessages.x2_ih_event_stats_error({}, { locale }), flags: [MessageFlags.Ephemeral] });
    }

    return;
  }

  if (customId === 'event-result-back') {
    const locale = await getEffectiveLocale(interaction);
    const events = await prisma.event.findMany({
      where: {
        guildId: guildId!,
        participants: { some: { userId: interaction.user.id } }
      },
      orderBy: { createdAt: 'desc' },
      take: 25
    });
    if (events.length === 0) {
      await interaction.update({ content: gvwMessages.evt_res_none({}, { locale }), embeds: [], components: [] });
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle(gvwMessages.x2_ih_quiz_results_title({}, { locale }))
      .setDescription(gvwMessages.x2_ih_quiz_results_desc({}, { locale }))
      .setColor(COLORS.info);

    const select = new StringSelectMenuBuilder()
      .setCustomId('event-result-select')
      .setPlaceholder(gvwMessages.x2_ih_quiz_results_placeholder({}, { locale }))
      .addOptions(events.map(e => ({
        label: e.title.substring(0, 100),
        value: e.id,
        description: gvwMessages.x2_ih_quiz_results_date({ date: e.createdAt.toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-US') }, { locale })
      })));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
    await interaction.update({ embeds: [embed], components: [row] });
    return;
  }

  if (!guildId) return;

  if (customId.startsWith('setup:')) {
    await handleSetupInteraction(client, guildId, interaction);
    return;
  }






}



export async function handleSelectMenu(interaction: AnySelectMenuInteraction, client: Client): Promise<void> {
  const { customId, guildId, values } = interaction;

  if (customId.startsWith('help_')) {
    const { handleHelpInteraction } = await import('../commands/utility/help.js');
    await handleHelpInteraction(interaction);
    return;
  }

  // Verdict par sanction contestée, dans l'embed staff des appels
  if (customId.startsWith('wfinfo:') && interaction.isStringSelectMenu() && interaction.guildId) {
    const { resolveInfoMenuAnswer } = await import('../services/features/workflow/infoMenu.js');
    const answer = await resolveInfoMenuAnswer(interaction.guildId, customId, interaction.values[0] ?? '');
    await interaction.reply({
      content: answer ?? gvwMessages.x2_ih_info_unavailable({}, { locale: await getEffectiveLocale(interaction) }),
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (customId.startsWith('appeal_item:') && interaction.isStringSelectMenu()) {
    const { handleAppealItemSelect } = await import('../services/moderation/banAppealService.js');
    await handleAppealItemSelect(client, customId, interaction);
    return;
  }

  // DM guild select for /ticket open in DMs
  if (customId === 'ticket:dm_guild_select' && interaction.isStringSelectMenu()) {
    const selectedGuildId = interaction.values[0];
    const { ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle } = await import('discord.js');
    const selectedGuild = client.guilds.cache.get(selectedGuildId);
    const locale = await getEffectiveLocale(interaction);
    const modal = new ModalBuilder()
      .setCustomId(`modal:ticket:open:dm_direct:${selectedGuildId}`)
      .setTitle(gvwMessages.x2_ih_ticket_dm_title({ name: selectedGuild?.name || gvwMessages.x2_ih_verif_server_fallback({}, { locale }) }, { locale }).slice(0, 45));
    modal.addLabelComponents(
      new LabelBuilder().setLabel(gvwMessages.x2_ih_ticket_dm_subject({}, { locale })).setTextInputComponent(new TextInputBuilder().setCustomId('reason').setStyle(TextInputStyle.Short).setPlaceholder(gvwMessages.x2_ih_ticket_dm_subject_placeholder({}, { locale })).setMaxLength(100).setRequired(true)),
      new LabelBuilder().setLabel(gvwMessages.x2_ih_ticket_dm_description({}, { locale })).setTextInputComponent(new TextInputBuilder().setCustomId('description').setStyle(TextInputStyle.Paragraph).setPlaceholder(gvwMessages.x2_ih_ticket_dm_description_placeholder({}, { locale })).setMaxLength(1000).setRequired(true)),
    );
    await interaction.showModal(modal);
    return;
  }

  if (!guildId) return;

  // Tournois : choix du match et des places lors d'une saisie par le staff
  if (isTourneyReportId(customId) && interaction.isStringSelectMenu()) {
    await handleTourneyReport(interaction);
    return;
  }

  // Hub des menus contextuels (clic droit → « ⚡ Actions Kotbo »)
  if (customId.startsWith('ctxhub:') && interaction.isStringSelectMenu()) {
    const { handleHubSelect } = await import('../services/core/contextMenuHubService.js');
    await handleHubSelect(interaction);
    return;
  }

  // /emojis roles : choix des rôles autorisés
  if (customId.startsWith('emojirole:') && interaction.isRoleSelectMenu()) {
    const { handleEmojiRolesSelect } = await import('../commands/moderation/emojis.js');
    await handleEmojiRolesSelect(interaction);
    return;
  }

  // Panneau « Interdire des emojis / stickers » ouvert depuis le hub
  if (customId.startsWith('emojiban:') && interaction.isStringSelectMenu()) {
    const { handleEmojiBanSelect } = await import('../services/moderation/emojiBanPanel.js');
    await handleEmojiBanSelect(interaction);
    return;
  }

  // Verdict d'un pari, réservé aux administrateurs
  if (customId.startsWith('bet:winner:') && interaction.isStringSelectMenu()) {
    const { handleBetWinnerSelect } = await import('../services/community/clanBetService.js');
    await handleBetWinnerSelect(interaction);
    return;
  }

  // Menu déroulant des pages de présentation du thread d'accueil
  if (customId === 'wpage_select' && interaction.isStringSelectMenu()) {
    const { handleWelcomeMenuInteraction } = await import('../services/features/welcomeThreadService.js');
    await handleWelcomeMenuInteraction(interaction);
    return;
  }

  // Ticket system select menu
  if (customId === 'ticket:select_type' || customId === 'ticket:history_select' || customId.startsWith('ticket:macro_send:')) {
    if (!interaction.isStringSelectMenu()) return;
    await handleTicketSelectMenu(client, customId, interaction);
    return;
  }

  // Hub RPG (/rpg) - sélection d'objet en boutique/inventaire, choix de boss, reset admin
  if (customId.startsWith('rpg:')) {
    // Le paiement passe par un sélecteur de membres natif, qui n'est pas un sélecteur de
    // chaînes : sans cette branche, choisir un destinataire ne déclenchait rien.
    if (interaction.isUserSelectMenu()) {
      const { handleRpgUserSelect } = await import('../services/features/rpgPanelService.js');
      await handleRpgUserSelect(client, customId, interaction);
      return;
    }
    if (!interaction.isStringSelectMenu()) return;
    await handleRpgSelectMenu(client, customId, interaction);
    return;
  }

  if (customId.startsWith('event-team-pick:') && interaction.isUserSelectMenu()) {
    const { handleTeamPick } = await import('../services/features/customEventTeams.js');
    await handleTeamPick(interaction, customId.slice('event-team-pick:'.length));
    return;
  }

  if (customId.startsWith('shop:')) {
    if (!interaction.isStringSelectMenu() && !interaction.isUserSelectMenu()) return;
    const { handleShopSelect } = await import('../services/shop/shopPanel.js');
    await handleShopSelect(client, customId, interaction);
    return;
  }

  if (customId.startsWith('arc:')) {
    if (!interaction.isStringSelectMenu()) return;
    const { handleArchipelagoSelect } = await import('../services/features/archipelago/archipelagoPanel.js');
    await handleArchipelagoSelect(interaction);
    return;
  }

  if (customId.startsWith('mkt:')) {
    if (!interaction.isStringSelectMenu()) return;
    const { handleMarketSelect } = await import('../services/economy/marketplacePanel.js');
    await handleMarketSelect(client, customId, interaction);
    return;
  }

  const caseRoute = parseUserCaseRoute(customId);
  if (caseRoute?.action === 'section') {
    if (!interaction.isStringSelectMenu()) return;

    const member = await resolveGuildMemberByUserId(interaction, interaction.user.id);
    if (!(await canModerate(member, guildId))) {
      await interaction.reply({ content: gvwMessages.x2_ih_case_no_permission({}, { locale: await getEffectiveLocale(interaction) }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    const section = values[0] as MemberCaseSection | undefined;
    if (!section) return;

    const panel = await buildMemberCasePanel(interaction.guild!, caseRoute.userId, section, caseRoute.pageIndex ?? 0);
    // embeds: [] vide les embeds des anciens panels legacy, requis pour la conversion en Components V2
    await interaction.update({ embeds: [], components: panel.components, files: panel.files, flags: [MessageFlags.IsComponentsV2] });
    return;
  }

  if (customId === 'event-result-select') {
    const eventId = interaction.values[0];
    const results = await buildEventResultsView(interaction, eventId, 0);
    await interaction.update(results);
    return;
  }

  if (caseRoute?.action === 'sanction_action') {
    if (!interaction.isStringSelectMenu()) return;
    const action = interaction.values[0]; // warn, timeout, kick, ban

    const [locale, member] = await Promise.all([
      getEffectiveLocale(interaction),
      resolveGuildMemberByUserId(interaction, interaction.user.id),
    ]);
    if (!(await canModerate(member, guildId))) {
      await interaction.reply({ content: gvwMessages.sfm_no_permission({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    const targetUserId = caseRoute.userId;
    const targetUser = await client.users.fetch(targetUserId).catch(() => null);
    const targetUsername = targetUser?.username ?? gvwMessages.sfm_unknown_user({}, { locale });

    await interaction.showModal(buildSanctionReasonModal(action, targetUserId, targetUsername, locale));
    return;
  }



  if (customId.startsWith('cfg:')) {
    if (interaction.isChannelSelectMenu()) {
      await handleConfigChannelSelect(interaction);
    } else if (interaction.isStringSelectMenu()) {
      await handleConfigSelectMenu(interaction);
    } else {
      return;
    }
    return;
  }

  if (customId.startsWith('setup:')) {
    await handleSetupInteraction(client, guildId, interaction);
    return;
  }

  const eventRoute = parseEventQuizRoute(customId);
  if (eventRoute && interaction.isStringSelectMenu()) {
    const optionIndex = parseInt(interaction.values[0], 10);
    await handleQuizInteraction(interaction, eventRoute.questionId, optionIndex);
    return;
  }
}

export async function handleModalSubmit(interaction: ModalSubmitInteraction, client: Client): Promise<void> {
  const { customId, guildId } = interaction;

  if (customId.startsWith('help_')) {
    const { handleHelpInteraction } = await import('../commands/utility/help.js');
    await handleHelpInteraction(interaction);
    return;
  }

  if (customId.startsWith('bcfbm:')) {
    const { handleBroadcastFeedbackSubmit } = await import('../services/system/broadcastService.js');
    await handleBroadcastFeedbackSubmit(interaction);
    return;
  }

  if (customId.startsWith(GOODBYE_PREFIX)) {
    await submitGoodbyeForm(interaction);
    return;
  }

  // DM ticket modal - must be before guildId check
  if (customId.startsWith('modal:ticket:open:dm_direct:')) {
    await handleTicketModalSubmit(client, customId, interaction);
    return;
  }

  // Commentaire de satisfaction : soumis depuis les DM (pas de guildId), doit rester avant le contrôle guildId
  if (customId.startsWith('satcomment_modal:')) {
    const [, satGuildId, ticketId] = customId.split(':');
    const rawComment = interaction.fields.getTextInputValue('comment') ?? '';

    const { recordSatisfactionComment, buildSatisfactionDoneEmbed, clearCommentPrompt, publishSatisfactionReview } = await import('../services/features/ticketSatisfactionService.js');
    const saved = rawComment.trim()
      ? await recordSatisfactionComment(satGuildId, ticketId, interaction.user.id, rawComment)
      : false;
    await clearCommentPrompt(satGuildId, ticketId, interaction.user.id);
    if (saved) void publishSatisfactionReview(client, satGuildId, ticketId, interaction.user.id);

    const stored = await prisma.ticketSatisfaction.findUnique({
      where: { guildId_ticketId_userId: { guildId: satGuildId, ticketId, userId: interaction.user.id } },
      select: { rating: true, comment: true },
    });

    // Le modal a été ouvert depuis le message du sondage : on peut le finaliser
    // directement plutôt que d'empiler une réponse éphémère.
    const finalEmbed = stored
      ? buildSatisfactionDoneEmbed(stored.rating, stored.comment, getLocale(interaction))
      : new EmbedBuilder().setColor(COLORS.success).setTitle(gvwMessages.x2_ih_sat_thanks_title({}, { locale: await getEffectiveLocale(interaction) })).setTimestamp();

    if (interaction.isFromMessage()) {
      await interaction.update({ embeds: [finalEmbed], components: [], allowedMentions: { parse: [] } });
    } else {
      await interaction.reply({
        content: saved
          ? gvwMessages.x2_ih_sat_comment_saved({}, { locale: await getEffectiveLocale(interaction) })
          : gvwMessages.x2_ih_sat_thanks({}, { locale: await getEffectiveLocale(interaction) }),
        flags: [MessageFlags.Ephemeral],
      });
    }
    return;
  }

  // Admin Permission Lock decision modals - can be submitted from a DM (no guildId), must be before guildId check
  if (customId.startsWith('adminlock_modal:')) {
    const { handleAdminLockModalSubmit } = await import('../services/moderation/adminLockService.js');
    await handleAdminLockModalSubmit(client, customId, interaction);
    return;
  }

  if (!guildId) return;

  // Hub RPG (/rpg) - création/rejoindre guilde, dépôt, payer, vendre, admin
  if (customId.startsWith('rpg:')) {
    await handleRpgModalSubmit(client, customId, interaction);
    return;
  }

  // Tournois : créer une équipe, en rejoindre une avec son code
  if (isTourneyTeamId(customId)) {
    await handleTourneyTeam(interaction);
    return;
  }

  if (customId.startsWith('shop:')) {
    const { handleShopModal } = await import('../services/shop/shopPanel.js');
    await handleShopModal(client, customId, interaction);
    return;
  }

  if (customId.startsWith('mkt:')) {
    const { handleMarketModal } = await import('../services/economy/marketplacePanel.js');
    await handleMarketModal(client, customId, interaction);
    return;
  }

  // Modals des actions du hub des menus contextuels
  if (customId.startsWith('ctxhub_modal:')) {
    const { handleHubModal } = await import('../services/core/contextMenuHubService.js');
    await handleHubModal(interaction);
    return;
  }

  // ── Fenêtre de signalement (/report, « Signaler ce message ») ─────────
  if (customId.startsWith('report_form:') || customId.startsWith('report_modal:')) {
    const { handleReportFormSubmit } = await import('../services/moderation/reportInteractions.js');
    await handleReportFormSubmit(interaction);
    return;
  }

  // Note de refus d'un incident de signalement (bouton staff)
  if (customId.startsWith('incident_refuse:')) {
    const member = await resolveGuildMemberByUserId(interaction, interaction.user.id);
    if (!(await canModerate(member, interaction.guildId!))) {
      await interaction.reply({ content: gvwMessages.x2_ih_no_permission({}, { locale: await getEffectiveLocale(interaction) }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    const { handleIncidentRefuseModal } = await import('../services/moderation/reportInteractions.js');
    await handleIncidentRefuseModal(interaction);
    return;
  }

  // Ban appeal decision modals (staff channel)
  if (customId.startsWith('appeal_modal:')) {
    const { handleAppealModalSubmit } = await import('../services/moderation/banAppealService.js');
    await handleAppealModalSubmit(client, customId, interaction);
    return;
  }

  if (customId.startsWith('tournament-team-modal:')) {
    const { handleTournamentTeamModal } = await import('../services/features/tournament/tournamentService.js');
    await handleTournamentTeamModal(interaction, customId.split(':')[1]);
    return;
  }

  if (customId.startsWith('custom-form-modal:')) {
    const parts = customId.split(':');
    const formId = parts[1];
    const eventId = parts[2];
    if (formId) {
      const { handleFormModalSubmit } = await import('../services/features/customFormService.js');
      await handleFormModalSubmit(interaction, formId, eventId || 'none');
    }
    return;
  }

  // ── Suggestion form modal ─────────────────────────────────────────────
  if (customId.startsWith('modal:qotd:')) {
    const { handleDailyQuestionModal } = await import('../services/features/dailyQuestionService.js');
    await handleDailyQuestionModal(interaction);
    return;
  }

  if (customId === 'suggest_form_modal') {
    const [{ readSuggestionModal }, { createSuggestion }, locale] = await Promise.all([
      import('../services/features/suggestionModal.js'),
      import('../services/features/suggestionService.js'),
      getEffectiveLocale(interaction),
    ]);
    const { title, category, content } = readSuggestionModal(interaction);
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      const suggestion = await createSuggestion(guildId, interaction.user.id, interaction.user.username, content, client, { title, category });
      const text = suggestion.messageId ? gvwMessages.b5_suggest_success : gvwMessages.b5_suggest_unpublished;
      await interaction.editReply({ content: text({ id: suggestion.id }, { locale }) });
    } catch (err: unknown) {
      await interaction.editReply({
        content: gvwMessages.b5_suggest_error({ error: publicErrorMessage(err, gvwMessages.b5_unknown_error({}, { locale })) }, { locale }),
      });
    }
    return;
  }

  if (customId.startsWith('confess:')) {
    const { handleConfessionModal } = await import('../services/features/confessionInteractions.js');
    await handleConfessionModal(interaction);
    return;
  }

  if (customId.startsWith('bday:giftform:')) {
    const { handleBirthdayGiftSubmit } = await import('../services/features/birthdayInteractions.js');
    await handleBirthdayGiftSubmit(interaction);
    return;
  }

  if (customId === 'bday:modal') {
    const { handleBirthdayModalSubmit } = await import('../services/features/birthdayInteractions.js');
    await handleBirthdayModalSubmit(interaction);
    return;
  }

  if (customId.startsWith('wellbeing:report:')) {
    const { handleWellbeingReportModal } = await import('../commands/utility/wellbeing.js');
    await handleWellbeingReportModal(interaction);
    return;
  }

  if (customId === 'modal:resignation:open') {
    const reason = interaction.fields.getTextInputValue('reason');
    const locale = await getEffectiveLocale(interaction);
    try {
      const teamGuildId = await resolveTeamGuildId(client, guildId!);
      const staff = await prisma.staffMember.findFirst({
        where: { guildId: teamGuildId, userId: interaction.user.id, ...(await staffOnly(teamGuildId)) },
      });

      if (!staff) {
        await interaction.reply({ content: gvwMessages.x2_ih_resign_not_staff({}, { locale }), flags: [MessageFlags.Ephemeral] });
        return;
      }

      const { resignation } = await createPendingResignation(teamGuildId, staff.id, reason);
      if (!resignation) {
        await interaction.reply({ content: gvwMessages.b2_demission_existing_desc({}, { locale }), flags: [MessageFlags.Ephemeral] });
        return;
      }

      // MP Discord de confirmation au membre
      let dmMessageId: string | null = null;
      try {
        const serverName = interaction.guild?.name || '';
        const confirmEmbed = new EmbedBuilder()
          .setTitle(gvwMessages.x2_ih_resign_dm_title({}, { locale }))
          .setDescription(gvwMessages.x2_ih_resign_dm_desc({ reason }, { locale }))
          .setColor(COLORS.info)
          .setTimestamp()
          .setFooter({ text: gvwMessages.x2_ih_resign_dm_footer({ id: resignation.id, server: serverName ? gvwMessages.x2_ih_resign_dm_footer_server({ name: serverName }, { locale }) : '' }, { locale }) });
        const dm = await interaction.user.send({ embeds: [confirmEmbed] }).catch(() => null);
        dmMessageId = dm?.id ?? null;
      } catch {
        // Silent fail si le MP est désactivé
      }

      if (dmMessageId) {
        await prisma.staffResignation.update({
          where: { id: resignation.id },
          data: { discordMpMessageId: dmMessageId }
        }).catch(() => null);
      }

      // Notifier les managers/admins via dashboard + MP Discord
      const managers = await prisma.staffMember.findMany({
        where: {
          guildId: teamGuildId,
          grade: { in: ['Manager', 'Admin', 'Administrateur', 'Fondateur', 'Direction'] }
        }
      });

      if (managers.length > 0) {
        await notifyMany(managers.map((m: { userId: string }) => m.userId), {
          guildId: teamGuildId,
          kind: 'staff.resignation_requested',
          title: gvwMessages.x2_ih_resign_notify_title({}, { locale }),
          message: gvwMessages.x2_ih_resign_notify_message({ username: interaction.user.username, userId: interaction.user.id, reason }, { locale }),
          severity: 'WARNING',
          link: '/staff-management?tab=resignations',
          actorId: interaction.user.id,
          data: { resignationId: resignation.id },
        });
      }

      await interaction.reply({
        content: gvwMessages.x2_ih_resign_submitted({}, { locale }),
        flags: [MessageFlags.Ephemeral]
      });
    } catch (err) {
      logger.error('Handler', 'Error during resignation modal submit:', err);
      await interaction.reply({
        content: gvwMessages.x2_ih_resign_error({}, { locale }),
        flags: [MessageFlags.Ephemeral]
      });
    }
    return;
  }
  if (customId.startsWith('modal:event-ctf-submit-flag:')) {
    const eventId = customId.split(':')[2];
    if (!eventId) return;

    const flag = interaction.fields.getTextInputValue('ctf_flag_input');
    const { handleCtfFlagSubmission } = await import('../services/features/eventService.js');
    await handleCtfFlagSubmission(interaction, eventId, flag);
    return;
  }
  if (customId.startsWith('modal:ticket:')) {
    await handleTicketModalSubmit(client, customId, interaction);
    return;
  }
  if (customId.startsWith('modal:convoc:')) {
    const { handleConvocationModal } = await import('../services/moderation/convocationService.js');
    await handleConvocationModal(interaction);
    return;
  }

  if (customId.startsWith('meeting_excuse_modal:')) {
    const meetingId = customId.split(':')[1];
    const reason = interaction.fields.getTextInputValue('excuse_reason');

    if (!meetingId) return;

    const locale = await getEffectiveLocale(interaction);
    const staffMember = await prisma.staffMember.findFirst({
      where: { guildId: await resolveTeamGuildId(client, guildId!), userId: interaction.user.id, guild: { staffMeetings: { some: { id: meetingId } } } },
    });

    if (!staffMember) {
      await interaction.reply({ content: gvwMessages.x2_ih_excuse_member_missing({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    try {
      await checkInMeeting(client, meetingId, staffMember.id, 'EXCUSED', reason);
      await interaction.reply({
        content: gvwMessages.x2_ih_excuse_saved({ reason }, { locale }),
        flags: [MessageFlags.Ephemeral]
      });
    } catch (error) {
      logger.error('Handler', `Error during meeting excuse modal submit: ${error}`);
      await interaction.reply({
        content: gvwMessages.x2_ih_excuse_error({}, { locale }),
        flags: [MessageFlags.Ephemeral]
      });
    }
    return;
  }

  if (customId.startsWith('sanction_modal:')) {
    const parts = customId.split(':');
    const action = parts[1];
    const targetUserId = parts[2];
    if (!targetUserId) return;

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const locale = await getEffectiveLocale(interaction);

    const reason = interaction.fields.getTextInputValue('reason');
    const durationInput = action === 'timeout' ? interaction.fields.getTextInputValue('duration') : null;
    const deleteInvites = (action === 'kick' || action === 'ban') && interaction.fields.getCheckbox('delete_invites');

    const member = await resolveGuildMemberByUserId(interaction, interaction.user.id);
    if (!(await canModerate(member, interaction.guildId!))) {
      await interaction.editReply({ embeds: [errorEmbed(gvwMessages.b1_action_impossible({}, { locale }), gvwMessages.sfm_no_permission({}, { locale }))] });
      return;
    }

    const executor = interaction.user;
    // Une fois le membre expulsé ou banni, un casier non mis à jour ne doit pas s'annoncer
    // comme un échec : le modérateur sanctionnerait une deuxième fois.
    const recordFailedField = () => ({
      name: gvwMessages.b1_record_failed_title({}, { locale }),
      value: gvwMessages.b1_record_failed_desc({}, { locale }),
    });

    try {
      const targetUser = await client.users.fetch(targetUserId).catch(() => null);
      const target = {
        id: targetUserId,
        tag: targetUser?.tag || 'Utilisateur inconnu',
      };
      const moderator = {
        id: executor.id,
        tag: executor.tag,
      };

      const guild = interaction.guild;
      if (!guild) return;
      const targetMember = await guild.members.fetch(targetUserId).catch(() => null);

      // Mêmes garde-fous que la commande /sanction : le bouton du casier ne doit
      // pas permettre à un modérateur de sanctionner un membre au-dessus de lui.
      if (targetUserId === executor.id) {
        await interaction.editReply({ embeds: [errorEmbed(gvwMessages.b1_action_impossible({}, { locale }), gvwMessages.b1_cannot_sanction_self({}, { locale }))] });
        return;
      }
      if (
        member && targetMember
        && targetMember.roles.highest.position >= member.roles.highest.position
        && guild.ownerId !== executor.id
      ) {
        await interaction.editReply({ embeds: [errorEmbed(gvwMessages.b1_action_impossible({}, { locale }), gvwMessages.b1_cannot_sanction_higher({}, { locale }))] });
        return;
      }

      if (action === 'warn') {
        await registerWarnSanction({
          guildId: interaction.guildId!,
          target,
          moderator,
          reason,
          client,
        });
        const warnCount = await prisma.sanction.count({
          where: { guildId: interaction.guildId!, targetUserId, type: SanctionType.WARN },
        });
        await interaction.editReply({ embeds: [successEmbed(gvwMessages.sfm_warn_done_title({}, { locale }), gvwMessages.sfm_warn_done_desc({ count: warnCount }, { locale }))] });
      } else if (action === 'timeout') {
        const durationMs = parseDurationToMs(durationInput || '');
        if (!durationMs) {
          await interaction.editReply({ embeds: [errorEmbed(gvwMessages.b1_invalid_duration_title({}, { locale }), gvwMessages.b1_invalid_duration_desc({ help: gvwMessages.b1_duration_help({}, { locale }) }, { locale }))] });
          return;
        }
        if (!targetMember) {
          await interaction.editReply({ embeds: [errorEmbed(gvwMessages.b1_member_not_found({}, { locale }), gvwMessages.b1_member_must_be_present_timeout({}, { locale }))] });
          return;
        }
        await registerTimeoutSanction({
          guildId: interaction.guildId!,
          target,
          moderator,
          reason,
          durationMs,
          member: targetMember,
          client,
        });
        await interaction.editReply({ embeds: [successEmbed(gvwMessages.sfm_timeout_done_title({}, { locale }), gvwMessages.sfm_timeout_done_desc({ duration: durationInput ?? '' }, { locale }))] });
      } else if (action === 'kick') {
        if (!targetMember) {
          await interaction.editReply({ embeds: [errorEmbed(gvwMessages.b1_member_not_found({}, { locale }), gvwMessages.b1_member_must_be_present_kick({}, { locale }))] });
          return;
        }
        if (!targetMember.kickable) {
          await interaction.editReply({ embeds: [errorEmbed(gvwMessages.b1_action_impossible({}, { locale }), gvwMessages.b1_cannot_kick_member({}, { locale }))] });
          return;
        }
        // Le lien de contestation part avant l'expulsion : ensuite le membre ne
        // partage plus forcément de serveur avec le bot.
        const { sendPreActionAppealDM } = await import('../services/moderation/banAppealService.js');
        await sendPreActionAppealDM(client, guild.id, targetUserId, SanctionType.KICK, reason).catch(() => false);
        await targetMember.kick(gvwMessages.x2_ih_sanction_audit_reason({ reason, tag: executor.tag }, { locale }));
        const recorded = await recordAppliedSanction(guild.id, 'Kick', () => registerKickSanction({
          guildId: interaction.guildId!,
          target,
          moderator,
          reason,
          client,
        }));
        const embed = successEmbed(gvwMessages.sfm_kick_done_title({}, { locale }), gvwMessages.sfm_kick_done_desc({}, { locale }));
        if (!recorded) embed.addFields(recordFailedField());
        embed.addFields(...await cleanupFields(guild, targetUserId, 'KICK', deleteInvites, locale));
        await interaction.editReply({ embeds: [embed] });
      } else if (action === 'ban') {
        if (targetMember && !targetMember.bannable) {
          await interaction.editReply({ embeds: [errorEmbed(gvwMessages.b1_action_impossible({}, { locale }), gvwMessages.b1_cannot_ban_member({}, { locale }))] });
          return;
        }
        const { sendPreActionAppealDM } = await import('../services/moderation/banAppealService.js');
        await sendPreActionAppealDM(client, guild.id, targetUserId, SanctionType.BAN, reason).catch(() => false);
        await runGuildBan(guild, targetUserId, gvwMessages.x2_ih_sanction_audit_reason({ reason, tag: executor.tag }, { locale }));
        const recorded = await recordAppliedSanction(guild.id, 'Ban', () => registerBanSanction({
          guildId: interaction.guildId!,
          target,
          moderator,
          reason,
          client,
        }));
        const embed = successEmbed(gvwMessages.sfm_ban_done_title({}, { locale }), gvwMessages.sfm_ban_done_desc({}, { locale }));
        if (!recorded) embed.addFields(recordFailedField());
        embed.addFields(...await cleanupFields(guild, targetUserId, 'BAN', deleteInvites, locale));
        await interaction.editReply({ embeds: [embed] });
      }
    } catch (error) {
      await interaction.editReply({ embeds: [errorEmbed(
        error instanceof SanctionNotRecordedError ? gvwMessages.b1_record_failed_title({}, { locale }) : gvwMessages.b1_error({}, { locale }),
        localizedErrorMessage(error, locale, gvwMessages.b1_unknown_error({}, { locale })),
      )] });
    }
    return;
  }

  if (customId.startsWith('cfg:')) {
    await handleConfigModal(interaction);
    return;
  }

  // ── Signal User Modal ───────────────────────────────────────────────────
  if (customId.startsWith('modal:signal:')) {
    const targetUserId = customId.split(':')[2];
    const reason = interaction.fields.getTextInputValue('raison').trim();

    if (!targetUserId) return;

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const locale = await getEffectiveLocale(interaction);

    const targetUser = await client.users.fetch(targetUserId).catch(() => null);
    if (!targetUser) {
      await interaction.editReply({
        embeds: [errorEmbed(gvwMessages.x2_ih_signal_user_missing_title({}, { locale }), gvwMessages.x2_ih_signal_user_missing_desc({}, { locale }))],
      });
      return;
    }

    const success = await sendReportToAdmin({
      client,
      reporter: interaction.user,
      target: targetUser,
      reason,
      guildName: interaction.guild?.name ?? gvwMessages.x2_ih_signal_dm_name({}, { locale }),
      guildId: interaction.guildId ?? 'N/A',
    });

    if (success) {
      await interaction.editReply({
        embeds: [successEmbed(gvwMessages.x2_ih_signal_sent_title({}, { locale }), gvwMessages.x2_ih_signal_sent_desc({ user: `${targetUser}` }, { locale }))],
      });
    } else {
      await interaction.editReply({
        embeds: [errorEmbed(gvwMessages.x2_ih_signal_failed_title({}, { locale }), gvwMessages.x2_ih_signal_failed_desc({}, { locale }))],
      });
    }
    return;
  }

  // ── Moderator Note Modal ────────────────────────────────────────────────
  if (customId.startsWith('modal:moderator-note:')) {
    const targetUserId = customId.split(':')[2];
    const noteContent = interaction.fields.getTextInputValue('note_content').trim();

    if (!targetUserId) return;

    // La fenêtre n'a montré que le début d'une note très longue : la suite est gardée, sauf si tout est effacé.
    const previousNote = (await prisma.memberProfile.findUnique({
      where: { guildId_userId: { guildId, userId: targetUserId } },
      select: { moderatorNote: true },
    }))?.moderatorNote ?? '';
    const moderatorNote = noteContent ? noteContent + previousNote.slice(NOTE_INPUT_MAX) : noteContent;

    // Le profil peut ne pas exister encore : on lui pose son identité Discord
    // plutôt que de créer une ligne anonyme, illisible dans la liste des membres.
    const noteMember = interaction.guild
      ? interaction.guild.members.cache.get(targetUserId)
        ?? await interaction.guild.members.fetch(targetUserId).catch(() => null)
      : null;

    await prisma.memberProfile.upsert({
      where: {
        guildId_userId: {
          guildId,
          userId: targetUserId,
        },
      },
      update: { moderatorNote },
      create: {
        guildId,
        userId: targetUserId,
        ...(noteMember ? memberProfileIdentity(noteMember) : {}),
        moderatorNote,
      },
    });

    // Modal ouvert depuis le panel casier : re-render le résumé avec la note à jour.
    if (interaction.isFromMessage() && interaction.guild) {
      const panel = await buildMemberCasePanel(interaction.guild, targetUserId, 'resume', 0);
      await renderPanelTarget(interaction, {
        embeds: [],
        components: panel.components,
        files: panel.files,
        flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
      });
      return;
    }

    await interaction.reply({
      content: gvwMessages.x2_ih_note_updated({ userId: targetUserId }, { locale: await getEffectiveLocale(interaction) }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }
}
