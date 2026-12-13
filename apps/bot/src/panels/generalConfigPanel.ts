import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  LabelBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChannelSelectMenuInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
  type SelectMenuInteraction,
} from 'discord.js';
import prisma from '../utils/db.js';
import { errorEmbed } from '../utils/embeds.js';
import { acknowledgeInteraction, renderPanelTarget } from '../utils/interactionResponses.js';
import { getEffectiveLocale, type BotLocale } from '../utils/i18n.js';
import * as m from '../lib/paraglide/messages.js';

type PanelInteraction =
  | ChatInputCommandInteraction
  | ButtonInteraction
  | SelectMenuInteraction
  | ChannelSelectMenuInteraction
  | ModalSubmitInteraction;

function formatToggleState(enabled: boolean, locale: BotLocale): string {
  return enabled ? m.x2_gcp_toggle_on({}, { locale }) : m.x2_gcp_toggle_off({}, { locale });
}

function formatChannel(channelId: string | null | undefined, locale: BotLocale, fallback = m.x2_gcp_none({}, { locale })): string {
  return channelId ? `<#${channelId}>` : fallback;
}

function formatRole(roleId: string | null | undefined, locale: BotLocale, fallback = m.x2_gcp_none({}, { locale })): string {
  return roleId ? `<@&${roleId}>` : fallback;
}

function formatDigestFrequency(frequency: string, locale: BotLocale): string {
  return frequency === 'WEEKLY' ? m.x2_gcp_digest_weekly({}, { locale }) : m.x2_gcp_digest_daily({}, { locale });
}

export async function sendMainConfigPanel(
  interaction: PanelInteraction,
  guildId: string
): Promise<void> {
  await acknowledgeInteraction(interaction);
  const locale = await getEffectiveLocale(interaction);
  const guild = await prisma.guild.findUnique({
    where: { id: guildId },
    include: { feeds: { select: { enabled: true } } },
  });

  if (!guild) {
    await renderPanelTarget(interaction, {
      embeds: [errorEmbed(m.x2_gcp_error_title({}, { locale }), m.x2_gcp_guild_missing({}, { locale }))],
      flags: 64,
    });
    return;
  }

  const feedCount = guild.feeds.length;
  const activeFeeds = guild.feeds.filter((feed) => feed.enabled).length;
  const notConfigured = m.x2_gcp_not_configured_plain({}, { locale });

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(m.x2_gcp_main_title({}, { locale }))
    .setDescription(m.x2_gcp_main_desc({}, { locale }))
    .addFields(
      {
        name: m.x2_gcp_main_news_name({}, { locale }),
        value: m.x2_gcp_main_news_value({
          active: activeFeeds,
          total: feedCount,
          youtube: formatToggleState(guild.youtubeEnabled, locale),
          digest: formatToggleState(guild.digestEnabled, locale),
          translation: formatToggleState(guild.translationEnabled, locale),
        }, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_main_auto_name({}, { locale }),
        value: m.x2_gcp_main_auto_value({
          codePolice: formatToggleState(guild.codePoliceEnabled, locale),
          github: formatToggleState(guild.githubReleasesEnabled, locale),
          logs: formatChannel(guild.logChannelId, locale, notConfigured),
        }, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_main_channels_name({}, { locale }),
        value: m.x2_gcp_main_channels_value({
          public: formatChannel(guild.publicChannelId, locale),
          digest: formatChannel(guild.digestChannelId ?? guild.publicChannelId, locale),
          youtube: formatChannel(guild.youtubeChannelId ?? guild.nathanChannelId, locale),
          logs: formatChannel(guild.logChannelId, locale, notConfigured),
          status: guild.statusCheckChannelId ? `<#${guild.statusCheckChannelId}>` : m.x2_gcp_no_restriction({}, { locale }),
        }, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_main_github_name({}, { locale }),
        value: guild.githubReleasesEnabled
          ? m.x2_gcp_main_github_value({
            count: guild.githubRepositories.length,
            plural: guild.githubRepositories.length > 1 ? 's' : '',
            channel: formatChannel(guild.githubReleasesChannelId, locale, notConfigured),
          }, { locale })
          : m.x2_gcp_disabled_plain({}, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_main_staff_name({}, { locale }),
        value: m.x2_gcp_main_staff_value({
          role: formatRole(guild.moderatorRoleId, locale),
          frequency: formatDigestFrequency(guild.digestFrequency, locale),
        }, { locale }),
        inline: true,
      }
    )
    .setFooter({ text: m.x2_gcp_main_footer({}, { locale }) })
    .setTimestamp();

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:feeds').setLabel(m.x2_gcp_btn_feeds({}, { locale })).setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('cfg:section:code-police').setLabel(m.x2_gcp_btn_code({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('cfg:section:github-releases').setLabel(m.x2_gcp_btn_github({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('cfg:section:status').setLabel(m.x2_gcp_btn_status({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:channels').setLabel(m.x2_gcp_btn_channels({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('cfg:section:advanced-logs').setLabel(m.x2_gcp_btn_logs({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:set_mod_role').setLabel(m.x2_gcp_btn_mod_role({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:set_yt_channel').setLabel(m.x2_gcp_btn_yt_channel({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('cfg:refresh').setLabel(m.x2_gcp_btn_refresh({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  await renderPanelTarget(interaction, {
    embeds: [embed],
    components: [row1, row2],
  });
}

export async function sendNewsConfigSectionPanel(
  interaction: PanelInteraction,
  guildId: string
): Promise<void> {
  await acknowledgeInteraction(interaction);
  const locale = await getEffectiveLocale(interaction);
  const guild = await prisma.guild.findUnique({
    where: { id: guildId },
    include: { feeds: true },
  });

  if (!guild) {
    await renderPanelTarget(interaction, {
      embeds: [errorEmbed(m.x2_gcp_error_title({}, { locale }), m.x2_gcp_guild_missing({}, { locale }))],
      flags: 64,
    });
    return;
  }

  const activeFeeds = guild.feeds.filter((f) => f.enabled).length;

  const embed = new EmbedBuilder()
    .setColor(0x3a86ff)
    .setTitle(m.x2_gcp_news_title({}, { locale }))
    .setDescription(m.x2_gcp_news_desc({}, { locale }))
    .addFields(
      {
        name: m.x2_gcp_news_rss_name({}, { locale }),
        value: m.x2_gcp_news_rss_value({ active: activeFeeds, total: guild.feeds.length }, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_news_youtube_name({}, { locale }),
        value: guild.youtubeEnabled ? m.x2_gcp_enabled_check({}, { locale }) : m.x2_gcp_disabled_cross({}, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_news_digest_name({}, { locale }),
        value: guild.digestEnabled ? `✅ ${guild.digestTime}` : m.x2_gcp_disabled_cross({}, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_news_translation_name({}, { locale }),
        value: guild.translationEnabled ? `✅ -> ${guild.defaultTranslateTo}` : m.x2_gcp_news_translation_off({}, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_news_moderation_name({}, { locale }),
        value: guild.moderatorRoleId ? `<@&${guild.moderatorRoleId}>` : m.x2_gcp_news_admins_only({}, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_news_yt_channel_name({}, { locale }),
        value: guild.youtubeChannelId ? `<#${guild.youtubeChannelId}>` : m.x2_gcp_news_default({}, { locale }),
        inline: true,
      },
    )
    .setTimestamp();

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:feeds').setLabel(m.x2_gcp_news_btn_rss({}, { locale })).setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('config:youtube_panel').setLabel(m.x2_gcp_news_btn_youtube({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:digest').setLabel(m.x2_gcp_news_btn_digest({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:translation').setLabel(m.x2_gcp_news_btn_translation({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:keywords').setLabel(m.x2_gcp_news_btn_keywords({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:set_mod_role').setLabel(m.x2_gcp_news_btn_mod_role({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:set_yt_channel').setLabel(m.x2_gcp_btn_yt_channel({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('cfg:back:main').setLabel(m.x2_gcp_news_btn_back({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  await renderPanelTarget(interaction, {
    embeds: [embed],
    components: [row1, row2],
  });
}

export async function sendCodePoliceConfig(
  interaction: PanelInteraction,
  guildId: string
): Promise<void> {
  await acknowledgeInteraction(interaction);
  const locale = await getEffectiveLocale(interaction);
  const guild = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guild) return;

  const embed = new EmbedBuilder()
    .setColor(0xff006e)
    .setTitle(m.x2_gcp_cp_title({}, { locale }))
    .setDescription(m.x2_gcp_cp_desc({}, { locale }))
    .addFields(
      {
        name: m.x2_gcp_cp_status_name({}, { locale }),
        value: guild.codePoliceEnabled ? m.x2_gcp_cp_status_on({}, { locale }) : m.x2_gcp_cp_status_off({}, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_cp_detection_name({}, { locale }),
        value: m.x2_gcp_cp_detection_value({}, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_cp_action_name({}, { locale }),
        value: m.x2_gcp_cp_action_value({}, { locale }),
        inline: false,
      },
      {
        name: m.x2_gcp_cp_tip_name({}, { locale }),
        value: m.x2_gcp_cp_tip_value({}, { locale }),
        inline: false,
      }
    );

  const toggleBtn = new ButtonBuilder()
    .setCustomId('cfg:toggle:code-police')
    .setLabel(guild.codePoliceEnabled ? m.x2_gcp_cp_btn_disable({}, { locale }) : m.x2_gcp_cp_btn_enable({}, { locale }))
    .setStyle(guild.codePoliceEnabled ? ButtonStyle.Danger : ButtonStyle.Success);

  const backBtn = new ButtonBuilder()
    .setCustomId('cfg:back:main')
    .setLabel(m.x2_gcp_btn_back_dashboard({}, { locale }))
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(toggleBtn, backBtn);

  await renderPanelTarget(interaction, {
    embeds: [embed],
    components: [row],
  });
}

export async function sendGitHubReleasesConfig(
  interaction: PanelInteraction,
  guildId: string
): Promise<void> {
  await acknowledgeInteraction(interaction);
  const locale = await getEffectiveLocale(interaction);
  const guild = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guild) return;

  const repoList = guild.githubRepositories.join('\n• ');

  const embed = new EmbedBuilder()
    .setColor(0x8338ec)
    .setTitle(m.x2_gcp_gh_title({}, { locale }))
    .setDescription(m.x2_gcp_gh_desc({}, { locale }))
    .addFields(
      {
        name: m.x2_gcp_cp_status_name({}, { locale }),
        value: guild.githubReleasesEnabled ? m.x2_gcp_gh_status_on({}, { locale }) : m.x2_gcp_gh_status_off({}, { locale }),
        inline: false,
      },
      {
        name: m.x2_gcp_gh_channel_name({}, { locale }),
        value: guild.githubReleasesChannelId ? `<#${guild.githubReleasesChannelId}>` : m.x2_gcp_not_configured_cross({}, { locale }),
        inline: false,
      },
      {
        name: m.x2_gcp_gh_repos_name({ count: guild.githubRepositories.length }, { locale }),
        value: `• ${repoList}`,
        inline: false,
      }
    );

  const toggleBtn = new ButtonBuilder()
    .setCustomId('cfg:toggle:github-releases')
    .setLabel(guild.githubReleasesEnabled ? m.x2_gcp_gh_btn_disable({}, { locale }) : m.x2_gcp_gh_btn_enable({}, { locale }))
    .setStyle(guild.githubReleasesEnabled ? ButtonStyle.Danger : ButtonStyle.Success);

  const reposBtn = new ButtonBuilder()
    .setCustomId('cfg:modal:github-releases:repos')
    .setLabel(m.x2_gcp_gh_btn_repos({}, { locale }))
    .setStyle(ButtonStyle.Primary);

  const clearChannelBtn = new ButtonBuilder()
    .setCustomId('cfg:clear:github-releases:channel')
    .setLabel(m.x2_gcp_gh_btn_clear_channel({}, { locale }))
    .setStyle(ButtonStyle.Danger);

  const backBtn = new ButtonBuilder()
    .setCustomId('cfg:back:main')
    .setLabel(m.x2_gcp_btn_back({}, { locale }))
    .setStyle(ButtonStyle.Secondary);

  const channelSelect = new ChannelSelectMenuBuilder()
    .setCustomId('cfg:select:github-releases:channel')
    .setPlaceholder(m.x2_gcp_gh_select_placeholder({}, { locale }))
    .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    .setMinValues(1)
    .setMaxValues(1);

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(toggleBtn, reposBtn, clearChannelBtn, backBtn);
  const row2 = new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(channelSelect);

  await renderPanelTarget(interaction, {
    embeds: [embed],
    components: [row1, row2],
  });
}

export async function sendStatusConfig(interaction: PanelInteraction, guildId: string): Promise<void> {
  await acknowledgeInteraction(interaction);
  const locale = await getEffectiveLocale(interaction);
  const guild = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guild) return;

  const embed = new EmbedBuilder()
    .setColor(0x06d6a0)
    .setTitle(m.x2_gcp_status_title({}, { locale }))
    .setDescription(m.x2_gcp_status_desc({}, { locale }))
    .addFields(
      {
        name: m.x2_gcp_status_channel_name({}, { locale }),
        value: guild.statusCheckChannelId ? `<#${guild.statusCheckChannelId}>` : m.x2_gcp_no_restriction({}, { locale }),
        inline: false,
      },
      {
        name: m.x2_gcp_status_behavior_name({}, { locale }),
        value: guild.statusCheckChannelId
          ? m.x2_gcp_status_limited({}, { locale })
          : m.x2_gcp_status_anywhere({}, { locale }),
        inline: false,
      },
    );

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('cfg:clear:status:channel').setLabel(m.x2_gcp_status_btn_clear({}, { locale })).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('cfg:back:main').setLabel(m.x2_gcp_btn_back({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  const row2 = new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId('cfg:select:status:channel')
      .setPlaceholder(m.x2_gcp_status_select_placeholder({}, { locale }))
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setMinValues(1)
      .setMaxValues(1),
  );

  await renderPanelTarget(interaction, {
    embeds: [embed],
    components: [row1, row2],
  });
}

export async function sendAdvancedLogsConfig(interaction: PanelInteraction, guildId: string): Promise<void> {
  await acknowledgeInteraction(interaction);
  const locale = await getEffectiveLocale(interaction);
  const guild = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guild) return;

  const isEnabled = !!guild.logChannelId;

  const embed = new EmbedBuilder()
    .setColor(0x1d3557)
    .setTitle(m.x2_gcp_logs_title({}, { locale }))
    .setDescription(m.x2_gcp_logs_desc({}, { locale }))
    .addFields(
      {
        name: m.x2_gcp_logs_channel_name({}, { locale }),
        value: guild.logChannelId ? `<#${guild.logChannelId}>` : m.x2_gcp_not_configured_cross({}, { locale }),
        inline: false,
      },
      {
        name: m.x2_gcp_logs_events_name({}, { locale }),
        value: m.x2_gcp_logs_events_value({}, { locale }),
        inline: false,
      },
      {
        name: m.x2_gcp_cp_status_name({}, { locale }),
        value: isEnabled
          ? m.x2_gcp_logs_active({}, { locale })
          : m.x2_gcp_logs_inactive({}, { locale }),
        inline: false,
      },
    );

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('cfg:clear:advanced-logs:channel')
      .setLabel(m.x2_gcp_logs_btn_clear({}, { locale }))
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('cfg:back:main').setLabel(m.x2_gcp_btn_back({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  const row2 = new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId('cfg:select:advanced-logs:channel')
      .setPlaceholder(m.x2_gcp_logs_select_placeholder({}, { locale }))
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setMinValues(1)
      .setMaxValues(1),
  );

  await renderPanelTarget(interaction, {
    embeds: [embed],
    components: [row1, row2],
  });
}

export async function buildSetReposModal(locale: BotLocale): Promise<ModalBuilder> {
  return new ModalBuilder()
    .setCustomId('cfg:modal:github-releases:repos')
    .setTitle(m.x2_gcp_modal_title({}, { locale }))
    .addLabelComponents(
      new LabelBuilder().setLabel(m.x2_gcp_modal_label({}, { locale })).setTextInputComponent(new TextInputBuilder()
        .setCustomId('repos')
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('facebook/react\ndocker/compose\nmicrosoft/typescript')
        .setRequired(true))
    );
}
