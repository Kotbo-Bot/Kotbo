import type { SlashCommandDefinition } from '../../commands.js';
import {
  SlashCommandBuilder,
  MessageFlags,
  type ChatInputCommandInteraction,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { pushWidgetForUser, clearWidgetForUser } from '../../services/integrations/widgetService.js';
import { getStaffMember } from '../../services/staff/staffManagementService.js';
import { errorContainer, kotboContainer, successContainer } from '../../utils/embeds.js';
import { E } from '../../utils/emojis.js';
import { separator, v2Message } from '@arcscord/components';
import { getCommandMetadata, getEffectiveLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

const meta = getCommandMetadata('c5_widget');
const activerMeta = getCommandMetadata('c5_widget_activer');
const desactiverMeta = getCommandMetadata('c5_widget_desactiver');
const refreshMeta = getCommandMetadata('c5_widget_refresh');
const infoMeta = getCommandMetadata('c5_widget_info');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addSubcommand((sub) =>
    sub
      .setName(activerMeta.name)
      .setNameLocalizations(activerMeta.nameLocalizations)
      .setDescription(activerMeta.description)
      .setDescriptionLocalizations(activerMeta.descriptionLocalizations),
  )
  .addSubcommand((sub) =>
    sub
      .setName(desactiverMeta.name)
      .setNameLocalizations(desactiverMeta.nameLocalizations)
      .setDescription(desactiverMeta.description)
      .setDescriptionLocalizations(desactiverMeta.descriptionLocalizations),
  )
  .addSubcommand((sub) =>
    sub
      .setName(refreshMeta.name)
      .setNameLocalizations(refreshMeta.nameLocalizations)
      .setDescription(refreshMeta.description)
      .setDescriptionLocalizations(refreshMeta.descriptionLocalizations),
  )
  .addSubcommand((sub) =>
    sub
      .setName(infoMeta.name)
      .setNameLocalizations(infoMeta.nameLocalizations)
      .setDescription(infoMeta.description)
      .setDescriptionLocalizations(infoMeta.descriptionLocalizations),
  );

function getDashboardLoginUrl(): string {
  const baseRedirect = process.env.DISCORD_REDIRECT_URI ?? '';
  if (!baseRedirect) return '';
  const base = new URL(baseRedirect).origin;
  return `${base}/api/auth/discord/widget-login?returnTo=/widget`;
}

async function execute(interaction: ChatInputCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guildId = interaction.guildId;
  const userId = interaction.user.id;
  const locale = await getEffectiveLocale(interaction);
  if (!guildId) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_widget_guild_only({}, { locale })),
    ));
    return;
  }

  const sub = interaction.options.getSubcommand();

  if (sub === 'activer') {
    const staffMember = await getStaffMember(guildId, userId);
    if (!staffMember) {
      await interaction.editReply(v2Message(
        errorContainer(m.x1_widget_denied_title({}, { locale }), m.x1_widget_staff_required({}, { locale })),
      ));
      return;
    }

    await prisma.widgetSubscription.upsert({
      where: { guildId_userId: { guildId, userId } },
      update: { enabled: true },
      create: { guildId, userId, enabled: true },
    });

    const result = await pushWidgetForUser(guildId, userId);
    if (!result.ok) {
      await interaction.editReply(v2Message(
        kotboContainer({
          color: 'warning',
          title: `${E.warning} ${m.x1_widget_sync_failed_title({}, { locale })}`,
          fields: [
            m.x1_widget_sync_failed_body({arrow: E.arrow, dot: E.dot, url: getDashboardLoginUrl()}, { locale }),
            separator({ divider: true, spacing: 'small' }),
            `${E.error} ${m.x1_widget_error_label({error: result.error ?? ''}, { locale })}`,
          ],
          footerTitle: m.x1_widget_footer({}, { locale }),
        }),
      ));
      return;
    }

    await interaction.editReply(v2Message(
      kotboContainer({
        color: 'success',
        title: `${E.success} ${m.x1_widget_enabled_title({}, { locale })}`,
        fields: [
          m.x1_widget_enabled_body({url: getDashboardLoginUrl()}, { locale }),
        ],
        footerTitle: m.x1_widget_footer({}, { locale }),
      }),
    ));
    return;
  }

  if (sub === 'desactiver') {
    await prisma.widgetSubscription.updateMany({
      where: { guildId, userId },
      data: { enabled: false },
    });

    const result = await clearWidgetForUser(userId, locale);
    if (!result.ok) {
      await interaction.editReply(v2Message(
        errorContainer(m.x1_widget_partial_title({}, { locale }), m.x1_widget_partial_body({error: result.error ?? ''}, { locale })),
      ));
      return;
    }

    await interaction.editReply(v2Message(
      successContainer(m.x1_widget_disabled_title({}, { locale }), m.x1_widget_disabled_body({}, { locale })),
    ));
    return;
  }

  if (sub === 'refresh') {
    const subscription = await prisma.widgetSubscription.findUnique({
      where: { guildId_userId: { guildId, userId } },
    });

    if (!subscription?.enabled) {
      await interaction.editReply(v2Message(
        errorContainer(m.x1_widget_none_title({}, { locale }), m.x1_widget_none_body({}, { locale })),
      ));
      return;
    }

    const result = await pushWidgetForUser(guildId, userId);
    if (!result.ok) {
      await interaction.editReply(v2Message(
        errorContainer(m.x1_widget_refresh_fail({}, { locale }), `\`${result.error}\``),
      ));
      return;
    }

    await interaction.editReply(v2Message(
      successContainer(m.x1_widget_refreshed_title({}, { locale }), m.x1_widget_refreshed_body({}, { locale })),
    ));
    return;
  }

  if (sub === 'info') {
    const subscription = await prisma.widgetSubscription.findUnique({
      where: { guildId_userId: { guildId, userId } },
    });

    const isActive = subscription?.enabled ?? false;
    const since = subscription?.createdAt
      ? subscription.createdAt.toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
      : '-';

    await interaction.editReply(v2Message(
      kotboContainer({
        color: isActive ? 'success' : 'dark',
        title: `${E.profile} ${m.x1_widget_info_title({}, { locale })}`,
        titleThumbnail: { url: interaction.user.displayAvatarURL() },
        fields: [
          separator({ divider: true, spacing: 'small' }),
          [
            `${E.arrow} ${m.x1_widget_status({value: isActive ? `${E.online} ${m.x1_widget_active({}, { locale })}` : `${E.offline} ${m.x1_widget_inactive({}, { locale })}`}, { locale })}`,
            `${E.arrow} ${m.x1_widget_server({value: interaction.guild?.name ?? guildId}, { locale })}`,
            `${E.arrow} ${m.x1_widget_since({value: since}, { locale })}`,
          ].join('\n'),
          separator({ divider: true, spacing: 'small' }),
          `${E.link} ${m.x1_widget_authorize({url: getDashboardLoginUrl()}, { locale })}`,
        ],
        footerTitle: m.x1_widget_footer({}, { locale }),
      }),
    ));
    return;
  }
}

export const widgetCommand: SlashCommandDefinition = { data, execute };
