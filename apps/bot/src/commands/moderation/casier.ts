import type { UserContextCommandDefinition, SlashCommandDefinition } from '../../commands.js';
import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  ContextMenuCommandBuilder,
  ApplicationCommandType,
  type UserContextMenuCommandInteraction,
  type ButtonInteraction,
} from 'discord.js';
import { errorEmbed } from '../../utils/embeds.js';
import { renderPanelTarget } from '../../utils/interactionResponses.js';
import { buildMemberCasePanel, buildMemberSheet } from '../../services/moderation/memberCaseService.js';
import { getEffectiveLocale, getCommandMetadata, localized, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { publicErrorMessage } from '../../utils/publicError.js';

const meta = getCommandMetadata('b5_casier');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addSubcommand((sub) =>
    sub
      .setName('voir')
      .setDescription(m.b5_casier_voir_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.b5_casier_voir_desc({}, { locale: 'fr' }) })
      .addUserOption((option) => option.setName('membre').setDescription(m.b5_casier_opt_member({}, { locale: 'en' })).setDescriptionLocalizations({ fr: m.b5_casier_opt_member({}, { locale: 'fr' }) }).setRequired(false))
      .addStringOption((option) => option.setName('id').setDescription(m.b5_casier_opt_id({}, { locale: 'en' })).setDescriptionLocalizations({ fr: m.b5_casier_opt_id({}, { locale: 'fr' }) }).setRequired(false)),
  )
  .addSubcommand((sub) =>
    localized(sub, 'mt_sheet')
      .addUserOption((option) => localized(option, 'mt_sheet_opt_member').setRequired(true))
      .addBooleanOption((option) => localized(option, 'mt_sheet_opt_public')),
  );

const SHEET_SUBCOMMAND = getCommandMetadata('mt_sheet').name;

/** `/casier fiche` : la fiche compacte, éphémère sauf si `public` est coché. */
async function executeSheet(interaction: ChatInputCommandInteraction<'cached'>, locale: BotLocale): Promise<void> {
  const target = interaction.options.getUser('member', true);
  const isPublic = interaction.options.getBoolean('public') ?? false;
  await interaction.deferReply(isPublic ? {} : { flags: [MessageFlags.Ephemeral] });
  try {
    const sheet = await buildMemberSheet(interaction.guild, target.id, locale, { public: isPublic });
    await interaction.editReply({ components: [sheet], flags: [MessageFlags.IsComponentsV2], allowedMentions: { parse: [] } });
  } catch (error) {
    await interaction.editReply({ embeds: [errorEmbed(m.mt_error_title({}, { locale }), publicErrorMessage(error, m.mt_sheet_error({}, { locale })))] });
  }
}

/**
 * Bouton « Rendre public » de la fiche éphémère : la fiche est republiée en
 * réponse visible de tous, sans bouton, par celui qui a cliqué.
 */
export async function handleSheetPublicButton(interaction: ButtonInteraction<'cached'>, targetUserId: string): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ModerateMembers)) {
    await interaction.reply({ embeds: [errorEmbed(m.mt_error_title({}, { locale }), m.mt_no_permission({}, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }
  await interaction.deferReply();
  try {
    const sheet = await buildMemberSheet(interaction.guild, targetUserId, locale, { public: true });
    await interaction.editReply({ components: [sheet], flags: [MessageFlags.IsComponentsV2], allowedMentions: { parse: [] } });
  } catch (error) {
    await interaction.deleteReply().catch(() => null);
    await interaction.followUp({ embeds: [errorEmbed(m.mt_error_title({}, { locale }), publicErrorMessage(error, m.mt_sheet_error({}, { locale })))], flags: [MessageFlags.Ephemeral] });
  }
}

const contextData = new ContextMenuCommandBuilder()
  .setName(m.b5_casier_context_name({}, { locale: 'en' }))
  .setNameLocalizations({ fr: m.b5_casier_context_name({}, { locale: 'fr' }) })
  .setType(ApplicationCommandType.User)
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers);

function extractUserId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const match = trimmed.match(/^(?:<@!?)?(\d{15,25})(?:>)?$/);
  return match?.[1] ?? null;
}

async function replyError(interaction: ChatInputCommandInteraction, title: string, description: string) {
  await interaction.reply({ embeds: [errorEmbed(title, description)], flags: [MessageFlags.Ephemeral] });
}

async function execute(interaction: ChatInputCommandInteraction | UserContextMenuCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const locale = await getEffectiveLocale(interaction);

  if (interaction.isChatInputCommand() && interaction.options.getSubcommand(false) === SHEET_SUBCOMMAND) {
    await executeSheet(interaction, locale);
    return;
  }

  const targetUserId = interaction.isChatInputCommand()
    ? (interaction.options.getUser('membre', false)?.id ?? (interaction.options.getString('id', false) ? extractUserId(interaction.options.getString('id', false)!) : null))
    : interaction.targetId;

  if (!targetUserId) {
    if (interaction.isChatInputCommand()) {
      await replyError(interaction, m.b5_casier_missing_target_title({}, { locale }), m.b5_casier_missing_target_desc({}, { locale }));
    }
    return;
  }

  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

  try {
    const panel = await buildMemberCasePanel(interaction.guild, targetUserId, 'resume', 0);
    await renderPanelTarget(interaction, {
      components: panel.components,
      files: panel.files,
      flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
    });
  } catch (error) {
    await renderPanelTarget(interaction, {
      embeds: [errorEmbed(m.b5_casier_unavailable_title({}, { locale }), publicErrorMessage(error, m.b5_casier_load_error({}, { locale })))],
      flags: [MessageFlags.Ephemeral],
    });
  }
}

export const casierCommand = { data, execute } satisfies SlashCommandDefinition;
export const casierContextCommand = { data: contextData, execute } satisfies UserContextCommandDefinition;
