import { kotboEventBus } from '@kotbo/core';
import type { SlashCommandDefinition } from '../../commands.js';
import { ActionRowBuilder, SlashCommandBuilder, type ChatInputCommandInteraction, PermissionFlagsBits, MessageFlags, TextChannel, Role, User, type GuildMember, ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder } from 'discord.js';
import prisma from '../../utils/db.js';
import { listTicketPanelTypes, findActiveTicketBlacklist, renameTicketChannel, closeTicket, logTicketEvent, resolveTicketStaff, staffLoadNotice, ticketBlacklistMessage, ticketContext } from '../../services/features/ticketService.js';
import { claimTicket, deleteTicket, reopenTicket } from '../../services/features/ticketActionsService.js';
import {
  archiveTicket,
  DELETION_LOCK_DURATIONS,
  lockDurationLabel,
  deletionLockMessage,
  lockTicketDeletion,
  resolveDeletionLock,
  resolveLockDuration,
  unarchiveTicket,
  unlockTicketDeletion,
} from '../../services/features/ticketLifecycleService.js';
import { pauseTicket, PAUSE_DURATIONS, requestTicketClose, resumeTicket, setStaffNote, STAFF_NOTE_MAX_LENGTH } from '../../services/features/ticketCloseRequestService.js';
import { TRANSFER_REASON_MAX_LENGTH, transferTicket } from '../../services/features/ticketTransferService.js';
import { createTicketIssue } from '../../services/features/ticketGithubService.js';
import { runTicketAi, translateForTicket } from '../../services/features/ticketAiService.js';
import { ticketServerId } from '../../services/features/ticketGuildChannel.js';
import { sendSatisfactionSurvey } from '../../services/features/ticketSatisfactionService.js';
import { buildMemberCasePanel } from '../../services/moderation/memberCaseService.js';
import { ACTIVE_TICKET_STATUSES } from '../../services/features/ticketQuotaService.js';
import { successEmbed } from '../../utils/embeds.js';
import { isModuleEnabled } from '../../services/core/moduleGate.js';
import { getEffectiveLocale, getCommandMetadata, localizedChoice } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { publicErrorMessage } from '../../utils/publicError.js';

/** Noms des langues, écrits dans la leur : ils ne se traduisent pas. */
const TRANSLATE_CHOICES: Record<string, string> = {
  fr: 'Français', en: 'English', es: 'Español', de: 'Deutsch', it: 'Italiano', pt: 'Português',
  nl: 'Nederlands', pl: 'Polski', tr: 'Türkçe', ar: 'العربية', ja: '日本語', ko: '한국어', zh: '中文',
};
const meta = getCommandMetadata('c7_ticket');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('open')
      .setDescription(m.c7_ticket_open_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_open_desc({}, { locale: 'fr' }) })
      .addStringOption((opt) =>
        opt
          .setName('serveur')
          .setDescription(m.c7_ticket_open_opt_serveur_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_open_opt_serveur_desc({}, { locale: 'fr' }) }),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('claim')
      .setDescription(m.c7_ticket_claim_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_claim_desc({}, { locale: 'fr' }) })
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('info')
      .setDescription(m.c7_ticket_info_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_info_desc({}, { locale: 'fr' }) })
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('close')
      .setDescription(m.c7_ticket_close_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_close_desc({}, { locale: 'fr' }) })
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('reopen')
      .setDescription(m.c7_ticket_reopen_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_reopen_desc({}, { locale: 'fr' }) })
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('delete')
      .setDescription(m.c7_ticket_delete_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_delete_desc({}, { locale: 'fr' }) })
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('archive')
      .setDescription(m.c7_ticket_archive_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_archive_desc({}, { locale: 'fr' }) })
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('unarchive')
      .setDescription(m.c7_ticket_unarchive_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_unarchive_desc({}, { locale: 'fr' }) })
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('lock')
      .setDescription(m.c7_ticket_lock_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_lock_desc({}, { locale: 'fr' }) })
      .addStringOption((option) =>
        option
          .setName('duree')
          .setDescription(m.c7_ticket_lock_opt_duree_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_lock_opt_duree_desc({}, { locale: 'fr' }) })
          .setRequired(true)
          .addChoices(...DELETION_LOCK_DURATIONS.map((d) => localizedChoice(d.labelKey, d.value)))
      )
      .addStringOption((option) =>
        option
          .setName('raison')
          .setDescription(m.c7_ticket_lock_opt_raison_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_lock_opt_raison_desc({}, { locale: 'fr' }) })
          .setMaxLength(400)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('unlock')
      .setDescription(m.c7_ticket_unlock_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_unlock_desc({}, { locale: 'fr' }) })
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('rename')
      .setDescription(m.c7_ticket_rename_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_rename_desc({}, { locale: 'fr' }) })
      .addStringOption((option) =>
        option
          .setName('nom')
          .setDescription(m.c7_ticket_rename_opt_nom_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_rename_opt_nom_desc({}, { locale: 'fr' }) })
          .setRequired(true)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('add')
      .setDescription(m.c7_ticket_add_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_add_desc({}, { locale: 'fr' }) })
      .addMentionableOption((option) =>
        option
          .setName('cible')
          .setDescription(m.c7_ticket_add_opt_cible_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_add_opt_cible_desc({}, { locale: 'fr' }) })
          .setRequired(true)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('remove')
      .setDescription(m.c7_ticket_remove_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_remove_desc({}, { locale: 'fr' }) })
      .addMentionableOption((option) =>
        option
          .setName('cible')
          .setDescription(m.c7_ticket_remove_opt_cible_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_remove_opt_cible_desc({}, { locale: 'fr' }) })
          .setRequired(true)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('close-request')
      .setDescription(m.c7_ticket_closerequest_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_closerequest_desc({}, { locale: 'fr' }) })
      .addIntegerOption((option) =>
        option
          .setName('delai')
          .setDescription(m.c7_ticket_closerequest_opt_delai_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_closerequest_opt_delai_desc({}, { locale: 'fr' }) })
          .setMinValue(1)
          .setMaxValue(168)
      )
      .addStringOption((option) =>
        option
          .setName('raison')
          .setDescription(m.c7_ticket_closerequest_opt_raison_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_closerequest_opt_raison_desc({}, { locale: 'fr' }) })
          .setMaxLength(400)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('pause')
      .setDescription(m.c7_ticket_pause_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_pause_desc({}, { locale: 'fr' }) })
      .addStringOption((option) =>
        option
          .setName('duree')
          .setDescription(m.c7_ticket_pause_opt_duree_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_pause_opt_duree_desc({}, { locale: 'fr' }) })
          .addChoices(...Object.keys(PAUSE_DURATIONS).map((key) => ({ name: key, value: key })))
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('resume')
      .setDescription(m.c7_ticket_resume_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_resume_desc({}, { locale: 'fr' }) })
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('note')
      .setDescription(m.c7_ticket_note_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_note_desc({}, { locale: 'fr' }) })
      .addStringOption((option) =>
        option
          .setName('texte')
          .setDescription(m.c7_ticket_note_opt_texte_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_note_opt_texte_desc({}, { locale: 'fr' }) })
          .setMaxLength(STAFF_NOTE_MAX_LENGTH)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('move')
      .setDescription(m.c7_ticket_move_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_move_desc({}, { locale: 'fr' }) })
      .addStringOption((option) =>
        option
          .setName('type')
          .setDescription(m.c7_ticket_move_opt_type_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_move_opt_type_desc({}, { locale: 'fr' }) })
          .setRequired(true)
          .setAutocomplete(true)
      )
      .addStringOption((option) =>
        option
          .setName('raison')
          .setDescription(m.c7_ticket_move_opt_raison_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_move_opt_raison_desc({}, { locale: 'fr' }) })
          .setMaxLength(TRANSFER_REASON_MAX_LENGTH)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('issue')
      .setDescription(m.c7_ticket_issue_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_issue_desc({}, { locale: 'fr' }) })
      .addStringOption((option) =>
        option
          .setName('titre')
          .setDescription(m.c7_ticket_issue_opt_titre_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_issue_opt_titre_desc({}, { locale: 'fr' }) })
          .setRequired(true)
          .setMaxLength(200)
      )
      .addStringOption((option) =>
        option
          .setName('resume')
          .setDescription(m.c7_ticket_issue_opt_resume_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_issue_opt_resume_desc({}, { locale: 'fr' }) })
          .setMaxLength(1500)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('summarize')
      .setDescription(m.c7_ticket_summarize_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_summarize_desc({}, { locale: 'fr' }) })
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('translate')
      .setDescription(m.c7_ticket_translate_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_translate_desc({}, { locale: 'fr' }) })
      .addStringOption((option) =>
        option
          .setName('langue')
          .setDescription(m.c7_ticket_translate_opt_langue_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_translate_opt_langue_desc({}, { locale: 'fr' }) })
          .setRequired(true)
          .addChoices(...Object.entries(TRANSLATE_CHOICES).map(([value, name]) => ({ name, value })))
      )
      .addStringOption((option) =>
        option
          .setName('texte')
          .setDescription(m.c7_ticket_translate_opt_texte_desc({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.c7_ticket_translate_opt_texte_desc({}, { locale: 'fr' }) })
          .setMaxLength(2000)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('draft')
      .setDescription(m.c7_ticket_draft_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_draft_desc({}, { locale: 'fr' }) })
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('rate')
      .setDescription(m.c7_ticket_rate_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_ticket_rate_desc({}, { locale: 'fr' }) })
  );

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const subcommand = interaction.options.getSubcommand();
  const locale = await getEffectiveLocale(interaction);

  // ─── /ticket open - fonctionne en DM et en serveur ───────
  if (subcommand === 'open') {
    return handleOpen(interaction);
  }

  const guildId = interaction.guildId;
  const channel = interaction.channel;

  if (!guildId || !channel || !(channel instanceof TextChannel)) {
    await interaction.reply({
      content: m.c7_ticket_err_not_text_channel({}, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  // Le salon suffit à désigner le ticket : dans un réseau ou sur le serveur
  // staff, `guildId` n'est pas celui du ticket.
  const ticket = await prisma.ticket.findFirst({ where: { channelId: channel.id } });

  if (!ticket) {
    await interaction.reply({
      content: m.c7_ticket_err_no_ticket({}, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  const ctx = await ticketContext(interaction.client, ticket);
  if (!ctx) {
    await interaction.reply({
      content: m.c7_ticket_err_no_guild_config({}, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }
  const { guildConfig } = ctx;
  const staff = await resolveTicketStaff(ctx, interaction.member as GuildMember | null, guildId);
  const isStaff = staff !== null;
  const isOpener = ticket.userId === interaction.user.id;
  const canRename = isStaff || isOpener;
  const actor = { id: interaction.user.id, username: interaction.user.username };

  if (subcommand === 'claim') {
    if (!staff) {
      await interaction.reply({
        content: m.c7_ticket_claim_err_staff_only({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const load = await staffLoadNotice(ctx, staff);
    if (load?.blocked) {
      await interaction.editReply({ content: load.text });
      return;
    }

    try {
      await claimTicket(interaction.client, ticket, actor, interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ?? false);
      await interaction.editReply({ content: [m.c7_ticket_claim_success({}, { locale }), load?.text].filter(Boolean).join('\n') });
    } catch (error: unknown) {
      await interaction.editReply({ content: publicErrorMessage(error, m.c7_ticket_unknown_error({}, { locale })) });
    }
    return;
  }

  if (subcommand === 'info') {
    if (!isStaff) {
      await interaction.reply({
        content: m.c7_ticket_info_err_staff_only({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      const panel = await buildMemberCasePanel(ctx.guild, ticket.userId, 'resume', 0, locale);
      await interaction.editReply({
        components: panel.components,
        files: panel.files,
        flags: [MessageFlags.IsComponentsV2],
      });
    } catch {
      await interaction.editReply({
        content: m.c7_ticket_info_err_failed({}, { locale }),
      });
    }
    return;
  }

  if (subcommand === 'close') {
    if (!isOpener && !isStaff) {
      await interaction.reply({
        content: m.c7_ticket_close_err_no_permission({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    if (ticket.status === 'CLOSED') {
      await interaction.reply({
        content: m.c7_ticket_close_err_already_closed({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    await closeTicket(interaction.client, ticket.id, interaction.user.id, interaction.user.username);
    await interaction.editReply({ content: m.c7_ticket_close_success({}, { locale }) });
    return;
  }

  // ─── Archivage : ranger sans rien detruire ───────────────
  if (subcommand === 'archive' || subcommand === 'unarchive') {
    if (!isStaff) {
      await interaction.reply({
        content: m.c7_ticket_access_err_staff_only({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      if (subcommand === 'archive') {
        const result = await archiveTicket(interaction.client, ticket.id, actor);
        const link = result.transcriptId
          ? `${(process.env.DASHBOARD_URL || 'http://localhost:5173').replace(/\/$/, '')}/transcripts/${result.transcriptId}`
          : undefined;
        await logTicketEvent(interaction.client, guildConfig, 'ARCHIVED', result.ticket, interaction.user, link);
        await interaction.editReply({ content: m.c7_ticket_archive_success({}, { locale }) });
      } else {
        const updated = await unarchiveTicket(interaction.client, ticket.id, actor);
        await logTicketEvent(interaction.client, guildConfig, 'UNARCHIVED', updated, interaction.user);
        await interaction.editReply({ content: m.c7_ticket_unarchive_success({}, { locale }) });
      }
    } catch (error: unknown) {
      await interaction.editReply({ content: `❌ ${publicErrorMessage(error, m.c7_ticket_unknown_error({}, { locale }))}` });
    }
    return;
  }

  // ─── Verrou anti-suppression ─────────────────────────────
  if (subcommand === 'lock' || subcommand === 'unlock') {
    if (!isStaff) {
      await interaction.reply({
        content: m.c7_ticket_access_err_staff_only({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    if (subcommand === 'unlock') {
      const updated = await unlockTicketDeletion(ticket.id);
      await logTicketEvent(interaction.client, guildConfig, 'UNLOCKED', updated, interaction.user);
      await interaction.editReply({ content: m.c7_ticket_unlock_success({}, { locale }) });
      return;
    }

    const rawDuration = interaction.options.getString('duree', true);
    const known = DELETION_LOCK_DURATIONS.find((d) => d.value === rawDuration);
    if (!known) {
      await interaction.editReply({
        content: m.c7_ticket_lock_err_duration({ values: DELETION_LOCK_DURATIONS.map((d) => d.value).join(', ') }, { locale }),
      });
      return;
    }

    const updated = await lockTicketDeletion(
      ticket.id,
      { id: interaction.user.id, username: interaction.user.username },
      { durationMs: resolveLockDuration(rawDuration), reason: interaction.options.getString('raison') },
    );
    await logTicketEvent(
      interaction.client, guildConfig, 'LOCKED', updated, interaction.user,
      updated.deletionLockedUntil ? `<t:${Math.floor(updated.deletionLockedUntil.getTime() / 1000)}:f>` : undefined,
    );
    await interaction.editReply({ content: m.c7_ticket_lock_success({ duration: lockDurationLabel(known.value, locale) }, { locale }) });
    return;
  }

  if (subcommand === 'reopen') {
    if (!isStaff) {
      await interaction.reply({
        content: m.c7_ticket_reopen_err_staff_only({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    if (ticket.status !== 'CLOSED') {
      await interaction.reply({
        content: m.c7_ticket_reopen_err_not_closed({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      await reopenTicket(interaction.client, ticket, actor);
      await interaction.editReply({ content: m.c7_ticket_reopen_success({}, { locale }) });
    } catch (error: unknown) {
      await interaction.editReply({ content: publicErrorMessage(error, m.c7_ticket_unknown_error({}, { locale })) });
    }
    return;
  }

  if (subcommand === 'delete') {
    if (!isStaff) {
      await interaction.reply({
        content: m.c7_ticket_delete_err_staff_only({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    // Le verrou prime sur la permission staff : c'est tout son objet.
    const deletionLock = resolveDeletionLock(ticket);
    if (deletionLock.locked) {
      await interaction.reply({ content: deletionLockMessage(deletionLock, locale), flags: [MessageFlags.Ephemeral] });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      const { url } = await deleteTicket(interaction.client, ticket, actor);
      const link = url ?? '-';
      await channel.send({
        embeds: [successEmbed(m.c7_ticket_delete_embed_title({}, { locale }), m.c7_ticket_delete_embed_desc({ link }, { locale }))],
      }).catch(() => null);
      await interaction.editReply({ content: m.c7_ticket_delete_success({ link }, { locale }) });
    } catch (error: unknown) {
      await interaction.editReply({
        content: m.c7_ticket_delete_err_failed({ error: publicErrorMessage(error, m.c7_ticket_unknown_error({}, { locale })) }, { locale }),
      });
    }
    return;
  }

  if (subcommand === 'add') {
    if (!isStaff) {
      await interaction.reply({
        content: m.c7_ticket_access_err_staff_only({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const target = interaction.options.getMentionable('cible', true) as Role | GuildMember | User;
    const targetId = target.id;

    if (!targetId) {
      await interaction.reply({
        content: m.c7_ticket_err_invalid_target({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      await channel.permissionOverwrites.edit(targetId, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        EmbedLinks: true,
        AttachFiles: true,
      });

      kotboEventBus.publish('ticket:participant_added', {
        guildId: ticket.guildId, ticketId: ticket.id, targetId, targetType: target instanceof Role ? 'role' : 'user',
        actorId: interaction.user.id, channelId: channel.id, timestamp: Date.now(),
      });
      const isRole = target instanceof Role;
      const mentionString = isRole ? `<@&${targetId}>` : `<@${targetId}>`;

      await channel.send({
        embeds: [successEmbed(m.c7_ticket_add_embed_title({}, { locale }), m.c7_ticket_add_embed_desc({ mention: mentionString, userId: interaction.user.id }, { locale }))],
      }).catch(() => null);

      await interaction.editReply({
        content: m.c7_ticket_add_success({ mention: mentionString }, { locale }),
      });
    } catch (error) {
      const message = publicErrorMessage(error, m.c7_ticket_unknown_error({}, { locale }));
      await interaction.editReply({
        content: m.c7_ticket_add_err_failed({ error: message }, { locale }),
      });
    }
    return;
  }

  if (subcommand === 'remove') {
    if (!isStaff) {
      await interaction.reply({
        content: m.c7_ticket_access_err_staff_only({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const target = interaction.options.getMentionable('cible', true) as Role | GuildMember | User;
    const targetId = target.id;

    if (!targetId) {
      await interaction.reply({
        content: m.c7_ticket_err_invalid_target({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    if (targetId === ticket.userId) {
      await interaction.reply({
        content: m.c7_ticket_remove_err_owner({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      await channel.permissionOverwrites.delete(targetId);

      kotboEventBus.publish('ticket:participant_removed', {
        guildId: ticket.guildId, ticketId: ticket.id, targetId, targetType: target instanceof Role ? 'role' : 'user',
        actorId: interaction.user.id, channelId: channel.id, timestamp: Date.now(),
      });
      const isRole = target instanceof Role;
      const mentionString = isRole ? `<@&${targetId}>` : `<@${targetId}>`;

      await channel.send({
        embeds: [successEmbed(m.c7_ticket_remove_embed_title({}, { locale }), m.c7_ticket_remove_embed_desc({ mention: mentionString, userId: interaction.user.id }, { locale }))],
      }).catch(() => null);

      await interaction.editReply({
        content: m.c7_ticket_remove_success({ mention: mentionString }, { locale }),
      });
    } catch (error) {
      const message = publicErrorMessage(error, m.c7_ticket_unknown_error({}, { locale }));
      await interaction.editReply({
        content: m.c7_ticket_remove_err_failed({ error: message }, { locale }),
      });
    }
    return;
  }

  // ─── Pilotage du ticket par le staff : demande de fermeture, pause, note, type, enquête ───
  if (subcommand === 'issue') {
    if (!isStaff) {
      await interaction.reply({ content: m.c7_ticket_access_err_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    try {
      // Le titre et le résumé viennent du staff : rien du ticket n'est recopié dans une issue qui peut être publique.
      const issue = await createTicketIssue({
        ticket, locale,
        title: interaction.options.getString('titre', true),
        summary: interaction.options.getString('resume') ?? '',
      });
      await interaction.editReply({ content: m.tkg_created({ number: issue.number, url: issue.url }, { locale }), allowedMentions: { parse: [] } });
    } catch (error: unknown) {
      await interaction.editReply({ content: `❌ ${publicErrorMessage(error, m.c7_ticket_unknown_error({}, { locale }))}` });
    }
    return;
  }

  if (subcommand === 'summarize' || subcommand === 'draft' || subcommand === 'translate') {
    if (!isStaff) {
      await interaction.reply({ content: m.c7_ticket_access_err_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    try {
      if (subcommand === 'translate') {
        const target = interaction.options.getString('langue', true);
        const { text, source } = await translateForTicket(
          interaction.client, ticket, { text: interaction.options.getString('texte'), target }, locale,
        );
        const header = source === 'opener' ? m.tkai_translation_opener({ lang: TRANSLATE_CHOICES[target] }, { locale }) : m.tkai_translation_given({ lang: TRANSLATE_CHOICES[target] }, { locale });
        await interaction.editReply({ content: `${header}\n${text.slice(0, 1990 - header.length)}`, allowedMentions: { parse: [] } });
        return;
      }
      const { text, truncated } = await runTicketAi(interaction.client, ticket, subcommand, locale);
      const header = subcommand === 'draft' ? m.tkai_draft_header({}, { locale }) : m.tkai_summary_header({}, { locale });
      const note = truncated ? `\n-# ${m.tkai_truncated({}, { locale })}` : '';
      // Privé et sans mention : le staff relit avant de publier quoi que ce soit.
      await interaction.editReply({
        content: `${header}\n${text.slice(0, 1990 - header.length - note.length)}${note}`,
        allowedMentions: { parse: [] },
      });
    } catch (error: unknown) {
      await interaction.editReply({ content: `❌ ${publicErrorMessage(error, m.c7_ticket_unknown_error({}, { locale }))}` });
    }
    return;
  }

  if (['close-request', 'pause', 'resume', 'note', 'move', 'rate'].includes(subcommand)) {
    if (!isStaff) {
      await interaction.reply({ content: m.c7_ticket_access_err_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    try {
      if (subcommand === 'close-request') {
        await requestTicketClose(interaction.client, ticket, actor, {
          reason: interaction.options.getString('raison'),
          autoHours: interaction.options.getInteger('delai'),
        });
        await interaction.editReply({ content: m.c7_ticket_closerequest_success({}, { locale }) });
      } else if (subcommand === 'pause') {
        const until = await pauseTicket(ticket.id, interaction.options.getString('duree') ?? 'indefinite', actor.id);
        await interaction.editReply({
          content: until
            ? m.c7_ticket_pause_success({ until: `<t:${Math.floor(until.getTime() / 1000)}:f>` }, { locale })
            : m.c7_ticket_pause_success_indefinite({}, { locale }),
        });
      } else if (subcommand === 'resume') {
        await resumeTicket(ticket.id);
        await interaction.editReply({ content: m.c7_ticket_resume_success({}, { locale }) });
      } else if (subcommand === 'note') {
        const text = interaction.options.getString('texte');
        if (text === null) {
          await interaction.editReply({
            content: ticket.staffNote
              ? m.c7_ticket_note_show({
                  by: ticket.staffNoteById ?? '?',
                  at: ticket.staffNoteAt ? `<t:${Math.floor(ticket.staffNoteAt.getTime() / 1000)}:f>` : '',
                  note: ticket.staffNote,
                }, { locale })
              : m.c7_ticket_note_empty({}, { locale }),
            allowedMentions: { parse: [] },
          });
        } else {
          const cleared = text.trim() === '-';
          await setStaffNote(ticket.id, cleared ? '' : text, actor.id);
          await interaction.editReply({ content: cleared ? m.c7_ticket_note_cleared({}, { locale }) : m.c7_ticket_note_saved({}, { locale }) });
        }
      } else if (subcommand === 'move') {
        const target = listTicketPanelTypes(guildConfig).find((type) => type.id === interaction.options.getString('type', true));
        if (!target) {
          await interaction.editReply({ content: m.c7_ticket_move_err_unknown_type({}, { locale }) });
          return;
        }
        await transferTicket(interaction.client, ticket, target, actor, interaction.options.getString('raison'));
        await interaction.editReply({ content: m.c7_ticket_move_success({ type: target.label }, { locale }) });
      } else {
        await sendSatisfactionSurvey(interaction.client, ticketServerId(ticket), ticket.id, ticket.userId, actor.id);
        await interaction.editReply({ content: m.c7_ticket_rate_success({}, { locale }) });
      }
    } catch (error: unknown) {
      await interaction.editReply({ content: `❌ ${publicErrorMessage(error, m.c7_ticket_unknown_error({}, { locale }))}` });
    }
    return;
  }

  if (subcommand !== 'rename') {
    await interaction.reply({
      content: m.c7_ticket_err_unknown_subcommand({}, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  if (!canRename) {
    await interaction.reply({
      content: m.c7_ticket_rename_err_no_permission({}, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  const requestedName = interaction.options.getString('nom', true);

  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

  try {
    const finalName = await renameTicketChannel(
      interaction.client,
      ticket,
      guildConfig,
      {
        id: interaction.user.id,
        username: interaction.user.username,
      },
      requestedName,
    );

    await interaction.editReply({
      content: m.c7_ticket_rename_success({ name: finalName }, { locale }),
    });
  } catch (error: unknown) {
    await interaction.editReply({
      content: m.c7_ticket_rename_err_failed({ error: publicErrorMessage(error, m.c7_ticket_unknown_error({}, { locale })) }, { locale }),
    });
  }
}

async function handleOpen(interaction: ChatInputCommandInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  const isDM = !interaction.guildId;
  const explicitGuildId = interaction.options.getString('serveur');

  let targetGuildId: string | null = null;

  if (isDM) {
    if (!explicitGuildId) {
      // Discord n'attend que 3 s, et la recherche interroge chaque serveur.
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

      // Un serveur qui a coupé le module Tickets ne doit pas apparaître dans le
      // choix. En message privé, l'exemplaire global de la commande échappe à
      // la garde des modules - faute de serveur au moment de l'invocation - et
      // c'est ici que le filtre doit se faire.
      // shortcut: un appel Discord par serveur où le membre n'est pas en mémoire ; à remplacer par une table des membres au-delà de quelques centaines de serveurs.
      const activatedGuilds = (
        await Promise.all(
          interaction.client.guilds.cache.map(async (g) =>
            (await isModuleEnabled(g.id, 'tickets')) && (await g.members.fetch(interaction.user.id).catch(() => null)) ? g : null,
          ),
        )
      ).filter((g): g is NonNullable<typeof g> => g !== null);

      if (activatedGuilds.length === 0) {
        await interaction.editReply({ content: m.c7_ticket_open_err_no_guild_found({}, { locale }) });
        return;
      }

      // Même pour un seul serveur : le formulaire ne peut pas suivre une réponse différée, un choix si.
      const options = activatedGuilds.slice(0, 25).map((g) => ({
        label: g.name.slice(0, 100),
        value: g.id,
        description: m.c7_ticket_open_select_option_desc({ count: g.memberCount }, { locale }),
      }));

      const selectRow = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('ticket:dm_guild_select')
          .setPlaceholder(m.c7_ticket_open_select_placeholder({}, { locale }))
          .addOptions(options),
      );

      await interaction.editReply({ content: m.c7_ticket_open_select_prompt({}, { locale }), components: [selectRow] });
      return;
    } else {
      targetGuildId = explicitGuildId;
    }
  } else {
    targetGuildId = interaction.guildId!;
  }

  const guild = interaction.client.guilds.cache.get(targetGuildId!);
  if (!guild) {
    await interaction.reply({
      content: m.c7_ticket_open_err_bot_not_present({}, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  if (isDM && !(await guild.members.fetch(interaction.user.id).catch(() => null))) {
    await interaction.reply({ content: m.tkq_not_member({ guild: guild.name }, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  // Le serveur peut aussi être désigné explicitement par l'option `serveur`,
  // qui court-circuite la liste filtrée plus haut. La vérification est refaite
  // ici, sur le serveur finalement retenu.
  if (!(await isModuleEnabled(targetGuildId!, 'tickets'))) {
    await interaction.reply({
      content: m.x1_ticketcmd_module_disabled({ guild: guild.name }, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  const guildConfig = await prisma.guild.findUnique({ where: { id: targetGuildId! } });
  if (!guildConfig) {
    await interaction.reply({
      content: m.c7_ticket_open_err_guild_not_configured({}, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  // Blacklist tickets : le refus tombe avant l'ouverture du formulaire, sinon
  // le membre remplit sa demande pour rien.
  const blacklisted = await findActiveTicketBlacklist(targetGuildId!, interaction.user.id);
  if (blacklisted) {
    await interaction.reply({
      content: ticketBlacklistMessage(blacklisted, await getEffectiveLocale(interaction)),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  const existingTicket = await prisma.ticket.findFirst({
    where: {
      guildId: targetGuildId!,
      userId: interaction.user.id,
      status: { in: [...ACTIVE_TICKET_STATUSES] },
    },
  });

  if (existingTicket) {
    await interaction.reply({
      content: existingTicket.status === 'PENDING'
        ? m.c7_ticket_open_err_pending_request({ guildName: guild.name }, { locale })
        : existingTicket.status === 'QUEUED'
          ? m.c7_ticket_open_err_queued({ guildName: guild.name }, { locale })
          : m.c7_ticket_open_err_existing_ticket({ guildName: guild.name }, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  const modal = new ModalBuilder()
    .setCustomId(`modal:ticket:open:dm_direct:${targetGuildId}`)
    .setTitle(m.c7_ticket_open_modal_title({ guildName: guild.name }, { locale }).slice(0, 45));

  const reasonInput = new TextInputBuilder()
    .setCustomId('reason')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(m.c7_ticket_open_modal_reason_placeholder({}, { locale }))
    .setMaxLength(100)
    .setRequired(true);

  const descInput = new TextInputBuilder()
    .setCustomId('description')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder(m.c7_ticket_open_modal_desc_placeholder({}, { locale }))
    .setMaxLength(1000)
    .setRequired(true);

  modal.addLabelComponents(
    new LabelBuilder().setLabel(m.c7_ticket_open_modal_reason_label({}, { locale })).setTextInputComponent(reasonInput),
    new LabelBuilder().setLabel(m.c7_ticket_open_modal_desc_label({}, { locale })).setTextInputComponent(descInput),
  );

  await interaction.showModal(modal);
}

/** Propose les types de ticket du serveur pour `/ticket move`. */
async function autocomplete(interaction: import('discord.js').AutocompleteInteraction): Promise<void> {
  const guildConfig = interaction.guildId
    ? await prisma.guild.findUnique({ where: { id: interaction.guildId } }).catch(() => null)
    : null;
  const query = interaction.options.getFocused().toLowerCase();
  const matches = guildConfig
    ? listTicketPanelTypes(guildConfig)
        .filter((type) => type.label.toLowerCase().includes(query))
        .slice(0, 25)
        .map((type) => ({ name: type.label.slice(0, 100), value: type.id }))
    : [];
  await interaction.respond(matches).catch(() => null);
}

export const ticketCommand = { data, execute, autocomplete } satisfies SlashCommandDefinition;
