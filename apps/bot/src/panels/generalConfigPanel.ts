import { EmbedBuilder, type ChatInputCommandInteraction } from 'discord.js';
import prisma from '../utils/db.js';
import { errorEmbed } from '../utils/embeds.js';
import { acknowledgeInteraction, renderPanelTarget } from '../utils/interactionResponses.js';
import { getEffectiveLocale, type BotLocale } from '../utils/i18n.js';
import * as m from '../lib/paraglide/messages.js';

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
  interaction: ChatInputCommandInteraction,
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
        }, { locale }),
        inline: true,
      },
      {
        name: m.x2_gcp_main_auto_name({}, { locale }),
        value: m.x2_gcp_main_auto_value({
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

  await renderPanelTarget(interaction, {
    embeds: [embed],
    components: [],
  });
}
