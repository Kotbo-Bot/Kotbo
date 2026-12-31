import type { UserContextCommandDefinition, SlashCommandDefinition } from '../../commands.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  GuildMember,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  ContextMenuCommandBuilder,
  ApplicationCommandType,
  type ChatInputCommandInteraction,
  type UserContextMenuCommandInteraction,
  type User,
  type AutocompleteInteraction,
} from 'discord.js';
import { SanctionStatus, SanctionType } from '@prisma/client';
import prisma from '../../utils/db.js';
import { errorEmbed, infoEmbed, successEmbed } from '../../utils/embeds.js';
import {
  countWarns,
  getWarnScore,
  formatDurationFr,
  getSanctionTypeBreakdown,
  listSanctionsByMember,
  parseDurationToMs,
  recordAppliedSanction,
  registerBanSanction,
  registerKickSanction,
  registerTimeoutSanction,
  registerWarnSanction,
  registerSoftbanSanction,
  registerJailSanction,
  runGuildBan,
} from '../../services/moderation/sanctionService.js';
import { REMINDER_WEIGHT } from '../../services/moderation/warnWeight.js';
import { JailNotConfiguredError, releaseJail } from '../../services/moderation/jailService.js';
import { applyProgressiveSanction, getOrCreateDefaultTables } from '../../services/moderation/sanctionTableService.js';
import { sendBanAppealNotificationDM, sendPreActionAppealDM } from '../../services/moderation/banAppealService.js';
import * as altAccountService from '../../services/moderation/altAccountService.js';
import { runSanctionCleanup, type CleanupSanctionType } from '../../services/moderation/sanctionCleanupService.js';
import { buildMemberCaseActionRow } from '../../services/moderation/memberCaseService.js';
import { extractTrackingInfo, resolveModuleFromCommand, wrapModuleTracking } from '../../utils/moduleTracking.js';
import { getEffectiveLocale, getCommandMetadata, localized, plainMessage, type PlainMessageKey } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { localizedErrorMessage } from '../../utils/publicError.js';
import { SanctionNotRecordedError } from '../../services/moderation/sanctionErrors.js';
import { logger } from '../../utils/logger.js';

type Locale = 'fr' | 'en';

const DURATION_HELP = {
  en: m.b1_sanction_opt_duree({}, { locale: 'en' }),
  fr: m.b1_sanction_opt_duree({}, { locale: 'fr' }),
};
const SANCTION_PAGE_SIZE = 5;
const SANCTION_LIST_TIMEOUT_MS = 2 * 60 * 1000;
const DASHBOARD_URL = process.env.DASHBOARD_URL || 'http://localhost:5173';

const meta = getCommandMetadata('b1_sanction');
const warnMeta = getCommandMetadata('b1_sanction_warn');
const toMeta = getCommandMetadata('b1_sanction_to');
const kickMeta = getCommandMetadata('b1_sanction_kick');
const banMeta = getCommandMetadata('b1_sanction_ban');
const tempbanMeta = getCommandMetadata('b1_sanction_tempban');
const softbanMeta = getCommandMetadata('b1_sanction_softban');
const jailMeta = getCommandMetadata('b1_sanction_jail');
const unjailMeta = getCommandMetadata('b1_sanction_unjail');
const listMeta = getCommandMetadata('b1_sanction_list');
const tableauMeta = getCommandMetadata('b1_sanction_tableau');
const contextMeta = getCommandMetadata('b1_sanction_context');

/** Décrit une option en anglais avec sa localisation française. */
const describe = (key: PlainMessageKey) => ({
  en: plainMessage(key)({}, { locale: 'en' }),
  fr: plainMessage(key)({}, { locale: 'fr' }),
});

const graviteChoice = (level: 0 | 1 | 2 | 3) => ({
  name: m[`b1_sanction_gravite_${level}`]({}, { locale: 'en' }),
  name_localizations: { fr: m[`b1_sanction_gravite_${level}`]({}, { locale: 'fr' }) },
  value: level,
});

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addSubcommand((sub) =>
    sub
      .setName(warnMeta.name)
      .setNameLocalizations(warnMeta.nameLocalizations)
      .setDescription(warnMeta.description)
      .setDescriptionLocalizations(warnMeta.descriptionLocalizations)
      .addUserOption((option) => option.setName('membre').setDescription(describe('b1_sanction_warn_opt_membre').en).setDescriptionLocalizations({ fr: describe('b1_sanction_warn_opt_membre').fr }).setRequired(true))
      .addStringOption((option) => option.setName('raison').setDescription(describe('b1_sanction_warn_opt_raison').en).setDescriptionLocalizations({ fr: describe('b1_sanction_warn_opt_raison').fr }).setRequired(true))
      .addIntegerOption((option) =>
        option
          .setName('gravite')
          .setDescription(describe('b1_sanction_warn_opt_gravite').en)
          .setDescriptionLocalizations({ fr: describe('b1_sanction_warn_opt_gravite').fr })
          .setRequired(false)
          .addChoices(graviteChoice(0), graviteChoice(1), graviteChoice(2), graviteChoice(3)),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName(toMeta.name)
      .setNameLocalizations(toMeta.nameLocalizations)
      .setDescription(toMeta.description)
      .setDescriptionLocalizations(toMeta.descriptionLocalizations)
      .addUserOption((option) => option.setName('membre').setDescription(describe('b1_sanction_to_opt_membre').en).setDescriptionLocalizations({ fr: describe('b1_sanction_to_opt_membre').fr }).setRequired(true))
      .addStringOption((option) => option.setName('duree').setDescription(DURATION_HELP.en).setDescriptionLocalizations({ fr: DURATION_HELP.fr }).setRequired(true))
      .addStringOption((option) => option.setName('raison').setDescription(describe('b1_sanction_to_opt_raison').en).setDescriptionLocalizations({ fr: describe('b1_sanction_to_opt_raison').fr }).setRequired(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName(kickMeta.name)
      .setNameLocalizations(kickMeta.nameLocalizations)
      .setDescription(kickMeta.description)
      .setDescriptionLocalizations(kickMeta.descriptionLocalizations)
      .addUserOption((option) => option.setName('membre').setDescription(describe('b1_sanction_kick_opt_membre').en).setDescriptionLocalizations({ fr: describe('b1_sanction_kick_opt_membre').fr }).setRequired(true))
      .addStringOption((option) => option.setName('raison').setDescription(describe('b1_sanction_kick_opt_raison').en).setDescriptionLocalizations({ fr: describe('b1_sanction_kick_opt_raison').fr }).setRequired(true))
      .addBooleanOption((option) => localized(option, 'b1_opt_delete_invites')),
  )
  .addSubcommand((sub) =>
    sub
      .setName(banMeta.name)
      .setNameLocalizations(banMeta.nameLocalizations)
      .setDescription(banMeta.description)
      .setDescriptionLocalizations(banMeta.descriptionLocalizations)
      .addUserOption((option) => option.setName('membre').setDescription(describe('b1_sanction_ban_opt_membre').en).setDescriptionLocalizations({ fr: describe('b1_sanction_ban_opt_membre').fr }).setRequired(true))
      .addStringOption((option) => option.setName('raison').setDescription(describe('b1_sanction_ban_opt_raison').en).setDescriptionLocalizations({ fr: describe('b1_sanction_ban_opt_raison').fr }).setRequired(true))
      .addBooleanOption((option) => localized(option, 'b1_opt_delete_invites')),
  )
  .addSubcommand((sub) =>
    sub
      .setName(tempbanMeta.name)
      .setNameLocalizations(tempbanMeta.nameLocalizations)
      .setDescription(tempbanMeta.description)
      .setDescriptionLocalizations(tempbanMeta.descriptionLocalizations)
      .addUserOption((option) => option.setName('membre').setDescription(describe('b1_sanction_tempban_opt_membre').en).setDescriptionLocalizations({ fr: describe('b1_sanction_tempban_opt_membre').fr }).setRequired(true))
      .addStringOption((option) => option.setName('duree').setDescription(DURATION_HELP.en).setDescriptionLocalizations({ fr: DURATION_HELP.fr }).setRequired(true))
      .addStringOption((option) => option.setName('raison').setDescription(describe('b1_sanction_tempban_opt_raison').en).setDescriptionLocalizations({ fr: describe('b1_sanction_tempban_opt_raison').fr }).setRequired(true))
      .addBooleanOption((option) => localized(option, 'b1_opt_delete_invites')),
  )
  .addSubcommand((sub) =>
    sub
      .setName(softbanMeta.name)
      .setNameLocalizations(softbanMeta.nameLocalizations)
      .setDescription(softbanMeta.description)
      .setDescriptionLocalizations(softbanMeta.descriptionLocalizations)
      .addUserOption((option) => option.setName('membre').setDescription(describe('b1_sanction_softban_opt_membre').en).setDescriptionLocalizations({ fr: describe('b1_sanction_softban_opt_membre').fr }).setRequired(true))
      .addStringOption((option) => option.setName('raison').setDescription(describe('b1_sanction_softban_opt_raison').en).setDescriptionLocalizations({ fr: describe('b1_sanction_softban_opt_raison').fr }).setRequired(true))
      .addBooleanOption((option) => localized(option, 'b1_opt_delete_invites')),
  )
  .addSubcommand((sub) =>
    sub
      .setName(jailMeta.name)
      .setNameLocalizations(jailMeta.nameLocalizations)
      .setDescription(jailMeta.description)
      .setDescriptionLocalizations(jailMeta.descriptionLocalizations)
      .addUserOption((option) => option.setName('membre').setDescription(describe('b1_sanction_jail_opt_membre').en).setDescriptionLocalizations({ fr: describe('b1_sanction_jail_opt_membre').fr }).setRequired(true))
      .addStringOption((option) => option.setName('raison').setDescription(describe('b1_sanction_jail_opt_raison').en).setDescriptionLocalizations({ fr: describe('b1_sanction_jail_opt_raison').fr }).setRequired(true))
      .addStringOption((option) => option.setName('duree').setDescription(describe('b1_sanction_jail_opt_duree').en).setDescriptionLocalizations({ fr: describe('b1_sanction_jail_opt_duree').fr }).setRequired(false))
      .addBooleanOption((option) => localized(option, 'b1_opt_delete_invites')),
  )
  .addSubcommand((sub) =>
    sub
      .setName(unjailMeta.name)
      .setNameLocalizations(unjailMeta.nameLocalizations)
      .setDescription(unjailMeta.description)
      .setDescriptionLocalizations(unjailMeta.descriptionLocalizations)
      .addUserOption((option) => option.setName('membre').setDescription(describe('b1_sanction_unjail_opt_membre').en).setDescriptionLocalizations({ fr: describe('b1_sanction_unjail_opt_membre').fr }).setRequired(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName(listMeta.name)
      .setNameLocalizations(listMeta.nameLocalizations)
      .setDescription(listMeta.description)
      .setDescriptionLocalizations(listMeta.descriptionLocalizations)
      .addUserOption((option) => option.setName('membre').setDescription(describe('b1_sanction_list_opt_membre').en).setDescriptionLocalizations({ fr: describe('b1_sanction_list_opt_membre').fr }).setRequired(true))
      .addBooleanOption((option) => localized(option, 'b1_opt_public')),
  )
  .addSubcommand((sub) =>
    sub
      .setName(tableauMeta.name)
      .setNameLocalizations(tableauMeta.nameLocalizations)
      .setDescription(tableauMeta.description)
      .setDescriptionLocalizations(tableauMeta.descriptionLocalizations)
      .addUserOption((option) => option.setName('membre').setDescription(describe('b1_sanction_tableau_opt_membre').en).setDescriptionLocalizations({ fr: describe('b1_sanction_tableau_opt_membre').fr }).setRequired(true))
      .addStringOption((option) =>
        option
          .setName('nom')
          .setDescription(describe('b1_sanction_tableau_opt_nom').en)
          .setDescriptionLocalizations({ fr: describe('b1_sanction_tableau_opt_nom').fr })
          .setRequired(true)
          .setAutocomplete(true)
      )
      .addStringOption((option) =>
        option
          .setName('raison')
          .setDescription(describe('b1_sanction_tableau_opt_raison').en)
          .setDescriptionLocalizations({ fr: describe('b1_sanction_tableau_opt_raison').fr })
          .setRequired(false)
      )
      .addIntegerOption((option) =>
        option
          .setName('bypass')
          .setDescription(describe('b1_sanction_tableau_opt_bypass').en)
          .setDescriptionLocalizations({ fr: describe('b1_sanction_tableau_opt_bypass').fr })
          .setRequired(false)
          .setMinValue(1)
          .setAutocomplete(true)
      ),
  );

const contextData = new ContextMenuCommandBuilder()
  .setName(contextMeta.name)
  .setNameLocalizations(contextMeta.nameLocalizations)
  .setType(ApplicationCommandType.User)
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers);

function canModerate(interaction: ChatInputCommandInteraction | UserContextMenuCommandInteraction): interaction is ChatInputCommandInteraction<'cached'> | UserContextMenuCommandInteraction<'cached'> {
  if (!interaction.inCachedGuild()) return false;
  const me = interaction.guild.members.me;
  return Boolean(me);
}

async function fetchTargetMember(interaction: ChatInputCommandInteraction<'cached'> | UserContextMenuCommandInteraction<'cached'>, targetUser: User) {
  return interaction.guild.members.fetch(targetUser.id).catch(() => null);
}

function validateTarget(interaction: ChatInputCommandInteraction<'cached'> | UserContextMenuCommandInteraction<'cached'>, member: GuildMember | null, targetUser: User, action: string, locale: Locale = 'fr'): string | null {
  if (targetUser.bot && action === 'warn') return m.b1_cannot_warn_bot({}, { locale });
  if (targetUser.id === interaction.user.id) return m.b1_cannot_sanction_self({}, { locale });
  if (targetUser.id === interaction.client.user.id) return m.b1_cannot_sanction_bot({}, { locale });

  const executor = interaction.member;
  if (executor instanceof GuildMember && member) {
    if (member.roles.highest.position >= executor.roles.highest.position && interaction.guild.ownerId !== interaction.user.id) {
      return m.b1_cannot_sanction_higher({}, { locale });
    }
  }

  return null;
}

async function replyError(interaction: ChatInputCommandInteraction | UserContextMenuCommandInteraction, title: string, description: string) {
  await interaction.editReply({ embeds: [errorEmbed(title, description)] });
}

/** Compte rendu d'une sanction appliquée, avec un repli sans boutons si Discord les refuse. */
async function sendAppliedReport(interaction: ChatInputCommandInteraction<'cached'>, embed: EmbedBuilder, targetUserId: string, locale?: Locale) {
  await interaction
    .editReply({ embeds: [embed], components: [buildMemberCaseActionRow(targetUserId, locale)] })
    .catch(() => interaction.editReply({ embeds: [embed] }).catch(() => null));
}

/** Nettoyage après sanction (option delete-invites + réglage du serveur) et compte rendu dans l'embed. */
async function addCleanupFields(
  interaction: ChatInputCommandInteraction<'cached'>,
  type: CleanupSanctionType,
  userId: string,
  embed: EmbedBuilder,
  locale: Locale,
) {
  const forceInvites = interaction.options.getBoolean('delete-invites') ?? false;
  const result = await runSanctionCleanup(interaction.guild, userId, type, { forceInvites });
  if (forceInvites || result.invites) embed.addFields({ name: m.b1_invites_deleted({}, { locale }), value: String(result.invites), inline: true });
  if (result.messages) embed.addFields({ name: m.b1_messages_deleted({}, { locale }), value: String(result.messages), inline: true });
}

async function notifyModeratorDashboardReportReminder(
  interaction: ChatInputCommandInteraction<'cached'>,
  params: { sanctionId: string; targetLabel: string },
) {
  const dashboardSanctionsUrl = `${DASHBOARD_URL.replace(/\/+$/, '')}/sanctions`;
  const _reminderEmbed = infoEmbed(
    'Rapport à compléter',
    [
      `Tu as sanctionné ${params.targetLabel}.`,
      'Pense à compléter le rapport associé dans le dashboard.',
      `Accès: ${dashboardSanctionsUrl}`,
    ].join('\n'),
  ).addFields({ name: 'ID sanction', value: params.sanctionId, inline: false });

  try {
    const locale = await getEffectiveLocale(interaction);
    await interaction.followUp({
      embeds: [infoEmbed(m.b1_report_required_title({}, { locale }), m.b1_report_required_desc({}, { locale }))],
      flags: [MessageFlags.Ephemeral],
    });
  } catch {
    // Silent catch if interaction is already replied/expired
  }
}

function gravityLabel(weight: number, locale: Locale): string {
  if (weight === REMINDER_WEIGHT) return m.b1_gravity_reminder({}, { locale });
  if (weight === 3) return m.b1_gravity_high({}, { locale });
  if (weight === 2) return m.b1_gravity_normal({}, { locale });
  return m.b1_gravity_low({}, { locale });
}

/** Libellé d'un palier : un palier WARN annonce sa gravité. */
function tierActionLabel(action: SanctionType, weight: number, locale: Locale): string {
  if (action !== SanctionType.WARN || weight === REMINDER_WEIGHT) return sanctionTypeLabel(action, locale, weight);
  return `${sanctionTypeLabel(action, locale)} (${gravityLabel(weight, locale)})`;
}

function sanctionTypeLabel(type: SanctionType, locale: Locale = 'fr', weight?: number): string {
  switch (type) {
    case SanctionType.WARN:
      return weight === REMINDER_WEIGHT ? m.b1_gravity_reminder({}, { locale }) : m.b1_sanction_label_warn({}, { locale });
    case SanctionType.TIMEOUT:
      return m.b1_sanction_label_timeout({}, { locale });
    case SanctionType.KICK:
      return m.b1_sanction_label_kick({}, { locale });
    case SanctionType.TEMP_BAN:
      return m.b1_sanction_label_tempban({}, { locale });
    case SanctionType.BAN:
      return m.b1_sanction_label_ban({}, { locale });
    case SanctionType.SOFTBAN:
      return m.b1_sanction_label_softban({}, { locale });
    case SanctionType.JAIL:
      return m.y5_sanctionService_type_jail({}, { locale });
    default:
      return type;
  }
}

function sanctionTypeEmoji(type: SanctionType): string {
  switch (type) {
    case SanctionType.WARN:
      return '⚠️';
    case SanctionType.TIMEOUT:
      return '⏳';
    case SanctionType.KICK:
      return '👢';
    case SanctionType.TEMP_BAN:
      return '🚫';
    case SanctionType.BAN:
      return '⛔';
    case SanctionType.SOFTBAN:
      return '🧼';
    case SanctionType.JAIL:
      return '🔒';
    default:
      return '📌';
  }
}

function sanctionStatusLabel(status: SanctionStatus, locale: Locale = 'fr'): string {
  switch (status) {
    case SanctionStatus.ACTIVE:
      return m.b1_sanction_status_active({}, { locale });
    case SanctionStatus.RESOLVED:
      return m.b1_sanction_status_resolved({}, { locale });
    case SanctionStatus.FAILED:
      return m.b1_sanction_status_failed({}, { locale });
    default:
      return status;
  }
}

function sanitizeReason(reason: string, locale: Locale = 'fr'): string {
  const trimmed = reason.trim();
  if (!trimmed) return m.b1_no_reason({}, { locale });
  return trimmed.length > 180 ? `${trimmed.slice(0, 177)}...` : trimmed;
}

async function buildSanctionListView(guildId: string, targetUserId: string, targetLabel: string, pageIndex: number, locale: Locale = 'fr', canPublish = false) {
  const linkedUserIds = await altAccountService.getAllLinkedUserIds(guildId, targetUserId);

  const [listResult, typeBreakdown] = await Promise.all([
    listSanctionsByMember({ guildId, targetUserId, targetUserIds: linkedUserIds, page: pageIndex, pageSize: SANCTION_PAGE_SIZE }),
    getSanctionTypeBreakdown(guildId, targetUserId, linkedUserIds),
  ]);

  const total = listResult.total;
  const totalPages = Math.max(1, Math.ceil(total / SANCTION_PAGE_SIZE));
  const safePageIndex = Math.min(Math.max(0, pageIndex), totalPages - 1);

  const finalList = safePageIndex === pageIndex
    ? listResult
    : await listSanctionsByMember({ guildId, targetUserId, targetUserIds: linkedUserIds, page: safePageIndex, pageSize: SANCTION_PAGE_SIZE });

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(m.b1_sanction_history_title({ target: targetLabel }, { locale }))
    .setTimestamp()
    .setFooter({ text: m.b1_page_footer({ current: safePageIndex + 1, total: totalPages }, { locale }) });

  if (finalList.total === 0) {
    embed.setDescription(m.b1_no_sanctions_found({}, { locale }));
  } else {
    const lines = finalList.sanctions.map((sanction, index) => {
      const absoluteIndex = safePageIndex * SANCTION_PAGE_SIZE + index + 1;
      const reason = sanitizeReason(sanction.reason, locale);
      const moderatorLabel = sanction.moderatorTag ?? `<@${sanction.moderatorUserId}>`;
      const durationLabel = sanction.durationSeconds ? ` · ${formatDurationFr(sanction.durationSeconds * 1000, locale)}` : '';
      const expiryLabel = sanction.expiresAt ? `\n${m.b1_sanction_line_end({ date: `<t:${Math.floor(sanction.expiresAt.getTime() / 1000)}:R>` }, { locale })}` : '';

      return [
        `**${absoluteIndex}. ${sanctionTypeEmoji(sanction.type)} ${sanctionTypeLabel(sanction.type, locale, sanction.weight)}** (${sanctionStatusLabel(sanction.status, locale)})${durationLabel}`,
        m.b1_sanction_line_reason({ reason }, { locale }),
        m.b1_sanction_line_moderation({ moderator: moderatorLabel, created: `<t:${Math.floor(sanction.createdAt.getTime() / 1000)}:R>` }, { locale }) + expiryLabel,
      ].join('\n');
    });

    embed.setDescription(lines.join('\n\n'));
  }

  embed.addFields({
    name: m.b1_summary({}, { locale }),
    value: m.b1_sanction_summary(
      {
        total,
        warn: typeBreakdown.WARN,
        timeout: typeBreakdown.TIMEOUT,
        kick: typeBreakdown.KICK,
        tempban: typeBreakdown.TEMP_BAN,
        ban: typeBreakdown.BAN,
      },
      { locale },
    ),
  });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('sanction:list:prev')
      .setLabel(m.b1_previous({}, { locale }))
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(safePageIndex === 0 || finalList.total === 0),
    new ButtonBuilder()
      .setCustomId('sanction:list:next')
      .setLabel(m.b1_next({}, { locale }))
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(safePageIndex >= totalPages - 1 || finalList.total === 0),
  );
  if (canPublish) {
    row.addComponents(new ButtonBuilder().setCustomId('sanction:list:public').setLabel(m.b1_make_public({}, { locale })).setStyle(ButtonStyle.Primary));
  }

  const caseRow = buildMemberCaseActionRow(targetUserId, locale);

  return { embed, row, caseRow, pageIndex: safePageIndex, totalPages };
}

async function execute(interaction: ChatInputCommandInteraction | UserContextMenuCommandInteraction): Promise<void> {
  const { guildId, userId } = extractTrackingInfo(interaction);
  const moduleName = resolveModuleFromCommand('sanction');
  const actionName = interaction.isChatInputCommand() ? interaction.options.getSubcommand(true) : 'context_menu';

  // Wrapper pour tracker les performances et l'utilisation
  await wrapModuleTracking(
    moduleName,
    executeInternal,
    [interaction],
    {
      actionType: 'command',
      actionName,
      guildId,
      userId,
    }
  );
}

async function executeInternal(interaction: ChatInputCommandInteraction | UserContextMenuCommandInteraction): Promise<void> {
  // Un ban enchaîne le MP d'appel, l'appel à Discord et l'écriture du dossier : bien
  // au-delà des trois secondes que Discord laisse pour répondre à une commande.
  const publicList = interaction.isChatInputCommand() && interaction.options.getSubcommand() === 'list' && (interaction.options.getBoolean('public') ?? false);
  await interaction.deferReply(publicList ? {} : { flags: [MessageFlags.Ephemeral] });
  const locale = await getEffectiveLocale(interaction);
  if (!canModerate(interaction)) {
    await replyError(interaction, m.b1_server_required_title({}, { locale }), m.b1_server_required_desc({}, { locale }));
    return;
  }

  if (interaction.isUserContextMenuCommand()) {
    const targetUserId = interaction.targetId;
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`case:sanction_action:${targetUserId}`)
      .setPlaceholder(m.b1_sanction_menu_placeholder({}, { locale }))
      .addOptions(
        { label: m.b1_menu_warn({}, { locale }), value: 'warn', emoji: '⚠️' },
        { label: m.b1_menu_timeout({}, { locale }), value: 'timeout', emoji: '⏳' },
        { label: m.b1_menu_kick({}, { locale }), value: 'kick', emoji: '👢' },
        { label: m.b1_menu_ban({}, { locale }), value: 'ban', emoji: '🔨' },
      );

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);

    await interaction.editReply({
      content: m.b1_choose_sanction({ user: `<@${targetUserId}>` }, { locale }),
      components: [row],
    });
    return;
  }

  const subcommand = interaction.options.getSubcommand();
  const targetUser = interaction.options.getUser('membre', true);
  const targetMember = await fetchTargetMember(interaction, targetUser);

  const validationError = subcommand === 'list' ? null : validateTarget(interaction, targetMember, targetUser, subcommand, locale);
  if (validationError) {
    await replyError(interaction, m.b1_action_refused({}, { locale }), validationError);
    return;
  }

  const moderator = { id: interaction.user.id, tag: interaction.user.tag };
  const target = { id: targetUser.id, tag: targetUser.tag };

  try {
    if (subcommand === 'list') {
      let currentPage = 0;
      const view = await buildSanctionListView(interaction.guildId, targetUser.id, targetUser.tag, currentPage, locale, !publicList);
      currentPage = view.pageIndex;

      const reply = await interaction.editReply({
        embeds: [view.embed],
        components: [view.row, view.caseRow],
      });

      const collector = reply.createMessageComponentCollector({
        componentType: ComponentType.Button,
        time: SANCTION_LIST_TIMEOUT_MS,
      });

      collector.on('collect', async (buttonInteraction) => {
        if (buttonInteraction.user.id !== interaction.user.id) {
          await buttonInteraction.reply({
            embeds: [infoEmbed(m.b1_action_refused({}, { locale }), m.b1_only_moderator_paging({}, { locale }))],
            flags: [MessageFlags.Ephemeral],
          });
          return;
        }

        if (buttonInteraction.customId === 'sanction:list:public') {
          const shown = await buildSanctionListView(interaction.guildId, targetUser.id, targetUser.tag, currentPage, locale);
          await buttonInteraction.reply({ embeds: [shown.embed], allowedMentions: { parse: [] } });
          return;
        }

        if (buttonInteraction.customId === 'sanction:list:prev') {
          currentPage = Math.max(0, currentPage - 1);
        } else if (buttonInteraction.customId === 'sanction:list:next') {
          currentPage += 1;
        }

        const nextView = await buildSanctionListView(interaction.guildId, targetUser.id, targetUser.tag, currentPage, locale, !publicList);
        currentPage = nextView.pageIndex;

        await buttonInteraction.update({ embeds: [nextView.embed], components: [nextView.row, nextView.caseRow] });
      });

      collector.on('end', async () => {
        try {
          const expiredView = await buildSanctionListView(interaction.guildId, targetUser.id, targetUser.tag, currentPage, locale);
          const disabledRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId('sanction:list:prev')
              .setLabel(m.b1_previous({}, { locale }))
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(true),
            new ButtonBuilder()
              .setCustomId('sanction:list:next')
              .setLabel(m.b1_next({}, { locale }))
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(true),
          );
          await interaction.editReply({ embeds: [expiredView.embed], components: [disabledRow, expiredView.caseRow] });
        } catch {
          // Message possiblement supprimé ou interaction expirée.
        }
      });

      return;
    }

    if (subcommand === 'warn') {
      const reason = interaction.options.getString('raison', true).trim();
      const weight = interaction.options.getInteger('gravite') ?? 1;

      const sanction = await registerWarnSanction({ guildId: interaction.guildId, target, moderator, reason, weight, client: interaction.client });
      const linkedUserIds = await altAccountService.getAllLinkedUserIds(interaction.guildId, targetUser.id);
      const warnCount = await countWarns(interaction.guildId, targetUser.id, linkedUserIds);
      const warnScore = await getWarnScore(interaction.guildId, targetUser.id, linkedUserIds);

      // Un rappel ne bouge ni le compte ni le score : sans sa gravité affichée, rien ne le distinguerait d'un échec.
      const scoreFields = warnScore !== warnCount || weight === REMINDER_WEIGHT
        ? [
            { name: m.b1_total_warns({}, { locale }), value: `${warnCount}`, inline: true },
            { name: m.b1_weighted_score({}, { locale }), value: m.b1_points({ score: warnScore }, { locale }), inline: true },
            { name: m.b1_gravity({}, { locale }), value: gravityLabel(weight, locale), inline: true },
          ]
        : [{ name: m.b1_total_warns({}, { locale }), value: `${warnCount}`, inline: true }];

      await interaction.editReply({
        embeds: [
          successEmbed(m.b1_warn_saved_title({}, { locale }), m.b1_warn_saved_desc({ user: `${targetUser}` }, { locale })).addFields(
            { name: m.b1_reason({}, { locale }), value: reason },
            ...scoreFields,
          ),
        ],
        components: [buildMemberCaseActionRow(targetUser.id, locale)],
      });

      await notifyModeratorDashboardReportReminder(interaction, {
        sanctionId: sanction.id,
        targetLabel: targetUser.tag,
      });

      // La vérification auto sur seuil de warns est déclenchée dans registerWarnSanction.

      return;
    }

    if (subcommand === 'to') {
      const reason = interaction.options.getString('raison', true).trim();

      if (!targetMember) {
        await replyError(interaction, m.b1_member_not_found({}, { locale }), m.b1_member_must_be_present_timeout({}, { locale }));
        return;
      }
      if (!targetMember.moderatable) {
        await replyError(interaction, m.b1_action_impossible({}, { locale }), m.b1_cannot_timeout_member({}, { locale }));
        return;
      }

      const durationInput = interaction.options.getString('duree', true);
      const durationMs = parseDurationToMs(durationInput);
      if (!durationMs) {
        await replyError(interaction, m.b1_invalid_duration_title({}, { locale }), m.b1_invalid_duration_desc({ help: m.b1_duration_help({}, { locale }) }, { locale }));
        return;
      }

      const sanction = await registerTimeoutSanction({
        guildId: interaction.guildId,
        target,
        moderator,
        reason,
        durationMs,
        member: targetMember,
        client: interaction.client,
      });

      await interaction.editReply({
        embeds: [
          successEmbed(m.b1_timeout_applied_title({}, { locale }), m.b1_timeout_applied_desc({ user: `${targetUser}` }, { locale })).addFields(
            { name: m.b1_duration({}, { locale }), value: formatDurationFr(durationMs, locale), inline: true },
            { name: m.b1_reason({}, { locale }), value: reason, inline: false },
            { name: m.b1_auto_followup({}, { locale }), value: m.b1_auto_followup_value({}, { locale }), inline: false },
            { name: m.b1_sanction_id({}, { locale }), value: sanction.id, inline: false },
          ),
        ],
        components: [buildMemberCaseActionRow(targetUser.id, locale)],
      });

      await notifyModeratorDashboardReportReminder(interaction, {
        sanctionId: sanction.id,
        targetLabel: targetUser.tag,
      });
      return;
    }

    if (subcommand === 'jail') {
      const reason = interaction.options.getString('raison', true).trim();

      if (!targetMember) {
        await replyError(interaction, m.b1_member_not_found({}, { locale }), m.b1_member_must_be_present_jail({}, { locale }));
        return;
      }
      if (!targetMember.manageable) {
        await replyError(interaction, m.b1_action_impossible({}, { locale }), m.b1_cannot_jail_member({}, { locale }));
        return;
      }

      const durationInput = interaction.options.getString('duree');
      const durationMs = durationInput ? parseDurationToMs(durationInput) : null;
      if (durationInput && !durationMs) {
        await replyError(interaction, m.b1_invalid_duration_title({}, { locale }), m.b1_invalid_duration_desc({ help: m.b1_duration_help({}, { locale }) }, { locale }));
        return;
      }

      let sanction;
      try {
        sanction = await registerJailSanction({
          guildId: interaction.guildId,
          target,
          moderator,
          reason,
          durationMs,
          member: targetMember,
          client: interaction.client,
        });
      } catch (err) {
        if (err instanceof JailNotConfiguredError) {
          await replyError(interaction, m.b1_action_impossible({}, { locale }), m.b1_jail_not_configured({}, { locale }));
          return;
        }
        throw err;
      }

      const jailEmbed = successEmbed(m.b1_jail_applied_title({}, { locale }), m.b1_jail_applied_desc({ user: `${targetUser}` }, { locale })).addFields(
        { name: m.b1_duration({}, { locale }), value: durationMs ? formatDurationFr(durationMs, locale) : m.b1_jail_permanent({}, { locale }), inline: true },
        { name: m.b1_reason({}, { locale }), value: reason, inline: false },
        { name: m.b1_sanction_id({}, { locale }), value: sanction.id, inline: false },
      );
      await addCleanupFields(interaction, 'JAIL', targetUser.id, jailEmbed, locale);
      await interaction.editReply({ embeds: [jailEmbed], components: [buildMemberCaseActionRow(targetUser.id, locale)] });

      await notifyModeratorDashboardReportReminder(interaction, {
        sanctionId: sanction.id,
        targetLabel: targetUser.tag,
      });
      return;
    }

    if (subcommand === 'unjail') {
      const released = await releaseJail(interaction.client, interaction.guildId, targetUser.id, {
        note: m.x1_sanction_jail_release_note({mod: interaction.user.tag}, { locale }),
        auditReason: m.x1_sanction_jail_release_audit({mod: interaction.user.tag}, { locale }),
      });
      if (!released) {
        await replyError(interaction, m.b1_action_impossible({}, { locale }), m.b1_unjail_none({}, { locale }));
        return;
      }
      await interaction.editReply({
        embeds: [successEmbed(m.b1_unjail_done_title({}, { locale }), m.b1_unjail_done_desc({ user: `${targetUser}` }, { locale }))],
        components: [buildMemberCaseActionRow(targetUser.id, locale)],
      });
      return;
    }

    if (subcommand === 'kick') {
      const reason = interaction.options.getString('raison', true).trim();

      if (!targetMember) {
        await replyError(interaction, m.b1_member_not_found({}, { locale }), m.b1_member_must_be_present_kick({}, { locale }));
        return;
      }
      if (!targetMember.kickable) {
        await replyError(interaction, m.b1_action_impossible({}, { locale }), m.b1_cannot_kick_member({}, { locale }));
        return;
      }

      // Le lien de contestation doit partir avant l'expulsion : ensuite le
      // membre ne partage plus forcément de serveur avec le bot.
      await sendPreActionAppealDM(interaction.client, interaction.guildId, targetUser.id, SanctionType.KICK, reason).catch(() => false);
      await targetMember.kick(m.x1_sanction_audit_reason({reason, mod: interaction.user.tag}, { locale }));
      const sanction = await recordAppliedSanction(interaction.guildId, 'Kick', () =>
        registerKickSanction({ guildId: interaction.guildId, target, moderator, reason, client: interaction.client }));

      const embed = successEmbed(m.b1_kick_done_title({}, { locale }), m.b1_kick_done_desc({ user: targetUser.tag }, { locale })).addFields({ name: m.b1_reason({}, { locale }), value: reason });
      if (!sanction) embed.addFields({ name: m.b1_record_failed_title({}, { locale }), value: m.b1_record_failed_desc({}, { locale }) });
      await addCleanupFields(interaction, 'KICK', targetUser.id, embed, locale);
      await sendAppliedReport(interaction, embed, targetUser.id, locale);

      if (sanction) {
        await notifyModeratorDashboardReportReminder(interaction, {
          sanctionId: sanction.id,
          targetLabel: targetUser.tag,
        });
      }
      return;
    }

    if (subcommand === 'ban') {
      const reason = interaction.options.getString('raison', true).trim();

      if (targetMember && !targetMember.bannable) {
        await replyError(interaction, m.b1_action_impossible({}, { locale }), m.b1_cannot_ban_member({}, { locale }));
        return;
      }

      // Le DM avec le lien d'appel doit partir avant le ban : une fois banni,
      // l'utilisateur ne partage plus forcément de serveur avec le bot.
      await sendBanAppealNotificationDM(interaction.client, interaction.guildId, targetUser.id, reason).catch(() => false);
      await runGuildBan(interaction.guild, targetUser.id, m.x1_sanction_audit_reason({reason, mod: interaction.user.tag}, { locale }));
      const sanction = await recordAppliedSanction(interaction.guildId, 'Ban', () =>
        registerBanSanction({ guildId: interaction.guildId, target, moderator, reason, client: interaction.client }));

      const embed = successEmbed(m.b1_ban_done_title({}, { locale }), m.b1_ban_done_desc({ user: targetUser.tag }, { locale })).addFields({ name: m.b1_reason({}, { locale }), value: reason });
      if (!sanction) embed.addFields({ name: m.b1_record_failed_title({}, { locale }), value: m.b1_record_failed_desc({}, { locale }) });
      await addCleanupFields(interaction, 'BAN', targetUser.id, embed, locale);
      await sendAppliedReport(interaction, embed, targetUser.id, locale);

      if (sanction) {
        await notifyModeratorDashboardReportReminder(interaction, {
          sanctionId: sanction.id,
          targetLabel: targetUser.tag,
        });
      }
      return;
    }

    if (subcommand === 'tempban') {
      const reason = interaction.options.getString('raison', true).trim();

      if (targetMember && !targetMember.bannable) {
        await replyError(interaction, m.b1_action_impossible({}, { locale }), m.b1_cannot_ban_member({}, { locale }));
        return;
      }

      const durationInput = interaction.options.getString('duree', true);
      const durationMs = parseDurationToMs(durationInput);
      if (!durationMs) {
        await replyError(interaction, m.b1_invalid_duration_title({}, { locale }), m.b1_invalid_duration_desc({ help: m.b1_duration_help({}, { locale }) }, { locale }));
        return;
      }

      await sendPreActionAppealDM(interaction.client, interaction.guildId, targetUser.id, SanctionType.TEMP_BAN, reason).catch(() => false);
      await runGuildBan(interaction.guild, targetUser.id, m.x1_sanction_audit_reason({reason, mod: interaction.user.tag}, { locale }));
      const sanction = await recordAppliedSanction(interaction.guildId, 'Tempban', () =>
        registerBanSanction({
          guildId: interaction.guildId,
          target,
          moderator,
          reason,
          temporaryDurationMs: durationMs,
          client: interaction.client,
        }));

      const embed = successEmbed(m.b1_tempban_done_title({}, { locale }), m.b1_tempban_done_desc({ user: targetUser.tag }, { locale })).addFields(
        { name: m.b1_duration({}, { locale }), value: formatDurationFr(durationMs, locale), inline: true },
        { name: m.b1_reason({}, { locale }), value: reason, inline: false },
      );
      // C'est l'inscription au casier qui programme le débannissement : sans elle, il n'aura pas lieu.
      embed.addFields(sanction
        ? { name: m.b1_auto_unban({}, { locale }), value: `<t:${Math.floor((sanction.expiresAt?.getTime() ?? Date.now()) / 1000)}:F>`, inline: false }
        : { name: m.b1_record_failed_title({}, { locale }), value: m.b1_record_failed_tempban_desc({}, { locale }), inline: false });
      await addCleanupFields(interaction, 'TEMP_BAN', targetUser.id, embed, locale);
      await sendAppliedReport(interaction, embed, targetUser.id, locale);

      if (sanction) {
        await notifyModeratorDashboardReportReminder(interaction, {
          sanctionId: sanction.id,
          targetLabel: targetUser.tag,
        });
      }
      return;
    }

    if (subcommand === 'softban') {
      const reason = interaction.options.getString('raison', true).trim();

      if (targetMember && !targetMember.bannable) {
        await replyError(interaction, m.b1_action_impossible({}, { locale }), m.b1_cannot_softban_member({}, { locale }));
        return;
      }

      await sendPreActionAppealDM(interaction.client, interaction.guildId, targetUser.id, SanctionType.SOFTBAN, reason).catch(() => false);

      // 1. Bannir le membre avec suppression des messages de 7 jours (604800 secondes)
      await interaction.guild.members.ban(targetUser.id, {
        deleteMessageSeconds: 7 * 24 * 60 * 60,
        reason: m.x1_sanction_softban_ban_reason({reason, mod: interaction.user.tag}, { locale })
      });

      // 2. Débannir le membre immédiatement. S'il reste banni, le modérateur doit le savoir :
      // un message d'erreur générique lui ferait croire que rien n'a été appliqué.
      try {
        await interaction.guild.members.unban(targetUser.id, m.x1_sanction_softban_unban_reason({mod: interaction.user.tag}, { locale }));
      } catch (err) {
        logger.error('Sanction', `Softban sur ${interaction.guildId} : débannissement en échec:`, err);
        await interaction.editReply({
          embeds: [errorEmbed(m.b1_softban_unban_failed_title({}, { locale }), m.b1_softban_unban_failed_desc({ user: targetUser.tag }, { locale }))],
        });
        return;
      }

      // 3. Enregistrer la sanction dans la BDD
      const sanction = await recordAppliedSanction(interaction.guildId, 'Softban', () =>
        registerSoftbanSanction({
          guildId: interaction.guildId,
          target,
          moderator,
          reason,
          client: interaction.client,
        }));

      const embed = successEmbed(m.b1_softban_done_title({}, { locale }), m.b1_softban_done_desc({ user: targetUser.tag }, { locale })).addFields(
        { name: m.b1_messages_deleted({}, { locale }), value: m.b1_last_7_days({}, { locale }), inline: true },
        { name: m.b1_reason({}, { locale }), value: reason, inline: false },
      );
      embed.addFields(sanction
        ? { name: m.b1_sanction_id({}, { locale }), value: sanction.id, inline: false }
        : { name: m.b1_record_failed_title({}, { locale }), value: m.b1_record_failed_desc({}, { locale }), inline: false });
      await addCleanupFields(interaction, 'SOFTBAN', targetUser.id, embed, locale);
      await sendAppliedReport(interaction, embed, targetUser.id, locale);

      if (sanction) {
        await notifyModeratorDashboardReportReminder(interaction, {
          sanctionId: sanction.id,
          targetLabel: targetUser.tag,
        });
      }
      return;
    }

    if (subcommand === 'tableau') {
      const reason = interaction.options.getString('raison')?.trim() || null;
      const tableName = interaction.options.getString('nom', true).trim();
      const bypassLevel = interaction.options.getInteger('bypass');

      if (targetUser.bot) {
        await replyError(interaction, m.b1_action_refused({}, { locale }), m.b1_cannot_sanction_a_bot({}, { locale }));
        return;
      }

      let result: Awaited<ReturnType<typeof applyProgressiveSanction>>;
      try {
        result = await applyProgressiveSanction({
          guildId: interaction.guildId!,
          target,
          moderator,
          tableName,
          bypassLevel,
          reason,
          guild: interaction.guild!,
          member: targetMember,
          client: interaction.client,
        });
      } catch (err: unknown) {
        const embed = errorEmbed(
          err instanceof SanctionNotRecordedError ? m.b1_record_failed_title({}, { locale }) : m.b1_progressive_error_title({}, { locale }),
          localizedErrorMessage(err, locale, m.b1_progressive_error_fallback({}, { locale })),
        );
        await interaction.editReply({ embeds: [embed] });
        return;
      }

      // Passé ce point la sanction est appliquée : un compte rendu qui échoue ne
      // doit plus s'annoncer comme un échec de sanction, sinon le modérateur
      // sanctionne une deuxième fois.
      const actionLabel = tierActionLabel(result.action, result.sanction.weight, locale);
      const actionEmoji = sanctionTypeEmoji(result.action);
      const bypassText = bypassLevel ? m.b1_bypass_forced({ level: bypassLevel }, { locale }) : '';

      const embed = successEmbed(
        m.b1_progressive_applied_title({}, { locale }),
        m.b1_progressive_applied_desc({ user: `${targetUser}`, table: result.table.name }, { locale })
      ).addFields(
        { name: m.b1_applied_sanction({}, { locale }), value: `${actionEmoji} ${actionLabel}${bypassText}`, inline: true },
        { name: m.b1_tier_reached({}, { locale }), value: `T${result.level}`, inline: true },
        { name: m.b1_reason({}, { locale }), value: result.sanction.reason, inline: false },
        { name: m.b1_sanction_id({}, { locale }), value: result.sanction.id, inline: false }
      );

      await interaction
        .editReply({
          embeds: [embed],
          components: [buildMemberCaseActionRow(targetUser.id, locale)],
        })
        // Repli sans composants : Discord refuse le message entier si un bouton
        // le gêne, or le compte rendu vaut mieux que rien.
        .catch(() => interaction.editReply({ embeds: [embed] }).catch(() => null));

      await notifyModeratorDashboardReportReminder(interaction, {
        sanctionId: result.sanction.id,
        targetLabel: targetUser.tag,
      });
      return;
    }

    await interaction.editReply({
      embeds: [infoEmbed(m.b1_unknown_subcommand_title({}, { locale }), m.b1_unknown_subcommand_desc({}, { locale }))],
    });
  } catch (error) {
    await interaction.editReply({
      embeds: [errorEmbed(
        error instanceof SanctionNotRecordedError ? m.b1_record_failed_title({}, { locale }) : m.b1_error({}, { locale }),
        localizedErrorMessage(error, locale, m.b1_unknown_error({}, { locale })),
      )],
    });
  }
}

async function autocomplete(interaction: AutocompleteInteraction) {
  const focusedOption = interaction.options.getFocused(true);
  const guildId = interaction.guildId!;

  try {
    await getOrCreateDefaultTables(guildId);

    if (focusedOption.name === 'nom') {
      const focusedValue = String(focusedOption.value).toLowerCase();
      const tables = await prisma.sanctionTable.findMany({
        where: {
          guildId,
          name: { contains: focusedValue, mode: 'insensitive' },
        },
        take: 25,
      });

      await interaction.respond(
        tables.map((table) => ({
          name: table.name,
          value: table.name,
        }))
      );
      return;
    }

    if (focusedOption.name === 'bypass') {
      const tableName = interaction.options.getString('nom');
      if (!tableName) {
        await interaction.respond([]);
        return;
      }

      const table = await prisma.sanctionTable.findFirst({
        where: {
          guildId,
          name: { equals: tableName, mode: 'insensitive' },
        },
        include: {
          tiers: {
            orderBy: { level: 'asc' },
          },
        },
      });

      if (!table || !table.tiers || table.tiers.length === 0) {
        await interaction.respond([]);
        return;
      }

      const locale = await getEffectiveLocale(interaction);
      const choices = table.tiers.map((tier) => {
        const actionLabel = tierActionLabel(tier.action, tier.weight, locale);
        const durationLabel = tier.durationSeconds ? ` (${formatDurationFr(tier.durationSeconds * 1000, locale)})` : '';
        const name = `T${tier.level} - ${actionLabel}${durationLabel}`;
        return {
          name,
          value: tier.level,
        };
      });

      const query = String(focusedOption.value).toLowerCase();
      const filtered = choices.filter((c) => c.name.toLowerCase().includes(query));

      await interaction.respond(filtered.slice(0, 25));
      return;
    }

    await interaction.respond([]);
  } catch {
    try {
      await interaction.respond([]);
    } catch {
      // ignore
    }
  }
}

export const sanctionCommand = { data, execute, autocomplete } satisfies SlashCommandDefinition;
export const sanctionContextCommand = { data: contextData, execute } satisfies UserContextCommandDefinition;
