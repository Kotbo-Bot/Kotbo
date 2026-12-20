import type { UserContextCommandDefinition, SlashCommandDefinition } from '../../commands.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  ContextMenuCommandBuilder,
  ApplicationCommandType,
  type UserContextMenuCommandInteraction,
  type ButtonInteraction,
} from 'discord.js';
import { errorEmbed, successEmbed } from '../../utils/embeds.js';
import { renderPanelTarget } from '../../utils/interactionResponses.js';
import { buildMemberCasePanel, buildMemberSheet } from '../../services/moderation/memberCaseService.js';
import { clearCasier, listClearableSanctionIds } from '../../services/moderation/sanctionArchiveService.js';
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
      .addStringOption((option) => option.setName('id').setDescription(m.b5_casier_opt_id({}, { locale: 'en' })).setDescriptionLocalizations({ fr: m.b5_casier_opt_id({}, { locale: 'fr' }) }).setRequired(false))
      .addBooleanOption((option) => localized(option, 'b1_opt_public')),
  )
  .addSubcommand((sub) =>
    localized(sub, 'b5_casier_clear').addUserOption((option) => localized(option, 'b5_casier_clear_opt_member').setRequired(false)),
  )
  .addSubcommand((sub) =>
    localized(sub, 'mt_sheet')
      .addUserOption((option) => localized(option, 'mt_sheet_opt_member').setRequired(true))
      .addBooleanOption((option) => localized(option, 'mt_sheet_opt_public')),
  );

const SHEET_SUBCOMMAND = getCommandMetadata('mt_sheet').name;
const CLEAR_SUBCOMMAND = getCommandMetadata('b5_casier_clear').name;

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

/** « Vider » : réservé au propriétaire, confirmation par bouton, sanctions en cours conservées. */
async function executeClear(interaction: ChatInputCommandInteraction<'cached'>, locale: BotLocale): Promise<void> {
  if (interaction.user.id !== interaction.guild.ownerId) {
    await replyError(interaction, m.mt_error_title({}, { locale }), m.b5_casier_clear_owner_only({}, { locale }));
    return;
  }
  const target = interaction.options.getUser('member');
  const ids = await listClearableSanctionIds(interaction.guildId, target?.id ?? null);
  if (ids.length === 0) {
    await replyError(interaction, m.b5_casier_clear_confirm_title({}, { locale }), m.b5_casier_clear_nothing({}, { locale }));
    return;
  }
  const head = target
    ? m.b5_casier_clear_confirm_member({ count: ids.length, user: `${target}` }, { locale })
    : m.b5_casier_clear_confirm_server({ count: ids.length }, { locale });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('casier:clear:confirm').setLabel(m.b5_casier_clear_confirm_button({}, { locale })).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('casier:clear:cancel').setLabel(m.b5_casier_clear_cancel_button({}, { locale })).setStyle(ButtonStyle.Secondary),
  );
  const reply = await interaction.reply({
    embeds: [errorEmbed(m.b5_casier_clear_confirm_title({}, { locale }), `${head}\n\n${m.b5_casier_clear_kept({}, { locale })}`)],
    components: [row],
    flags: [MessageFlags.Ephemeral],
    allowedMentions: { parse: [] },
    fetchReply: true,
  });
  const click = await reply
    .awaitMessageComponent({ componentType: ComponentType.Button, filter: (i) => i.user.id === interaction.user.id, time: 60_000 })
    .catch(() => null);
  if (!click || click.customId !== 'casier:clear:confirm') {
    const cancelled = { content: m.b5_casier_clear_cancelled({}, { locale }), embeds: [], components: [] };
    await (click ? click.update(cancelled) : interaction.editReply(cancelled)).catch(() => null);
    return;
  }
  await click.deferUpdate();
  try {
    const count = await clearCasier(interaction.guildId, target?.id ?? null, { userId: interaction.user.id, tag: interaction.user.tag });
    await interaction.editReply({ embeds: [successEmbed(m.b5_casier_clear_done_title({}, { locale }), m.b5_casier_clear_done({ count }, { locale }))], components: [] });
  } catch (error) {
    await interaction.editReply({ embeds: [errorEmbed(m.mt_error_title({}, { locale }), publicErrorMessage(error, m.b5_casier_load_error({}, { locale })))], components: [] });
  }
}

/** Bouton « Rendre public » du casier éphémère : il est republié visible de tous. */
export async function handleCasierPublicButton(interaction: ButtonInteraction<'cached'>, targetUserId: string): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ModerateMembers)) {
    await interaction.reply({ embeds: [errorEmbed(m.mt_error_title({}, { locale }), m.mt_no_permission({}, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }
  await interaction.deferReply();
  try {
    const panel = await buildMemberCasePanel(interaction.guild, targetUserId, 'resume', 0, locale);
    await interaction.editReply({ components: panel.components, files: panel.files, flags: [MessageFlags.IsComponentsV2], allowedMentions: { parse: [] } });
  } catch (error) {
    await interaction.deleteReply().catch(() => null);
    await interaction.followUp({ embeds: [errorEmbed(m.mt_error_title({}, { locale }), publicErrorMessage(error, m.b5_casier_load_error({}, { locale })))], flags: [MessageFlags.Ephemeral] });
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
  if (interaction.isChatInputCommand() && interaction.options.getSubcommand(false) === CLEAR_SUBCOMMAND) {
    await executeClear(interaction, locale);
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

  const isPublic = interaction.isChatInputCommand() && (interaction.options.getBoolean('public') ?? false);
  await interaction.deferReply(isPublic ? {} : { flags: [MessageFlags.Ephemeral] });

  try {
    const panel = await buildMemberCasePanel(interaction.guild, targetUserId, 'resume', 0, locale);
    const publicRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`modtools:casier:public:${targetUserId}`).setLabel(m.b1_make_public({}, { locale })).setStyle(ButtonStyle.Primary),
    );
    await renderPanelTarget(interaction, {
      components: isPublic ? panel.components : [...panel.components, publicRow],
      files: panel.files,
      flags: isPublic ? [MessageFlags.IsComponentsV2] : [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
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
