import {
  type ChannelSelectMenuInteraction,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
  MessageFlags,
} from 'discord.js';
import prisma from '../utils/db.js';
import {
  sendMainConfigPanel,
  sendNewsConfigSectionPanel,
  sendCodePoliceConfig,
  sendGitHubReleasesConfig,
  sendStatusConfig,
  sendAdvancedLogsConfig,
  buildSetReposModal,
} from '../panels/generalConfigPanel.js';
import { errorEmbed, successEmbed } from '../utils/embeds.js';
import { logger } from '../utils/logger.js';
import { replyOrFollowUp } from '../utils/interactionResponses.js';
import { toggleGuildBoolean } from '../utils/prismaToggles.js';
import { invalidateCodePoliceEnabledCache } from '../events/codePolice.js';
import { getEffectiveLocale } from '../utils/i18n.js';
import * as m from '../lib/paraglide/messages.js';

async function replyConfigError(interaction: ButtonInteraction | ModalSubmitInteraction | ChannelSelectMenuInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  await replyOrFollowUp(interaction, {
    embeds: [errorEmbed(m.x2_confighandler_error_title({}, { locale }), m.x2_confighandler_error_body({}, { locale }))],
    flags: [MessageFlags.Ephemeral],
  });
}

type ConfigInteraction =
  | ButtonInteraction
  | ModalSubmitInteraction
  | ChannelSelectMenuInteraction
  | StringSelectMenuInteraction;

/** Le Daily Algo a été supprimé : les boutons d'un ancien panneau n'écrivent plus rien. */
async function refusePausedDailyAlgo(interaction: ConfigInteraction, id: string): Promise<boolean> {
  if (!id.includes(':daily-algo')) return false;
  const locale = await getEffectiveLocale(interaction);
  await replyOrFollowUp(interaction, {
    embeds: [errorEmbed(m.x2_confighandler_daily_algo_title({}, { locale }), m.x2_confighandler_daily_algo_removed({}, { locale }))],
    flags: [MessageFlags.Ephemeral],
  });
  return true;
}

export async function handleConfigSelectMenu(interaction: StringSelectMenuInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const value = interaction.values[0]!;
  if (await refusePausedDailyAlgo(interaction, value)) return;

  switch (value) {
    case 'cfg:section:code-police':
      await sendCodePoliceConfig(interaction, guildId);
      break;
    case 'cfg:section:github-releases':
      await sendGitHubReleasesConfig(interaction, guildId);
      break;
    case 'cfg:section:status':
      await sendStatusConfig(interaction, guildId);
      break;
    case 'cfg:section:advanced-logs':
      await sendAdvancedLogsConfig(interaction, guildId);
      break;
    case 'cfg:section:news':
      await sendNewsConfigSectionPanel(interaction, guildId);
      break;
    case 'cfg:section:main':
      await sendMainConfigPanel(interaction, guildId);
      break;
  }
}

export async function handleConfigButton(interaction: ButtonInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const customId = interaction.customId;
  if (await refusePausedDailyAlgo(interaction, customId)) return;
  const locale = await getEffectiveLocale(interaction);

  try {
    if (customId === 'cfg:back:main') {
      await sendMainConfigPanel(interaction, guildId);
    } else if (customId === 'cfg:section:news') {
      await sendNewsConfigSectionPanel(interaction, guildId);
    } else if (customId === 'cfg:section:code-police') {
      await sendCodePoliceConfig(interaction, guildId);

    } else if (customId === 'cfg:section:github-releases') {
      await sendGitHubReleasesConfig(interaction, guildId);
    } else if (customId === 'cfg:section:status') {
      await sendStatusConfig(interaction, guildId);
    } else if (customId === 'cfg:section:advanced-logs') {
      await sendAdvancedLogsConfig(interaction, guildId);
    } else if (customId === 'cfg:refresh') {
      await sendMainConfigPanel(interaction, guildId);
    } else if (customId === 'cfg:toggle:code-police') {
      await interaction.deferUpdate();
      const next = await toggleGuildBoolean(guildId, 'codePoliceEnabled');
      if (next === null) return;

      invalidateCodePoliceEnabledCache(guildId);

      await interaction.followUp({
        embeds: [
          successEmbed(
            m.x2_confighandler_code_police_title({}, { locale }),
            next ? m.x2_confighandler_code_police_enabled({}, { locale }) : m.x2_confighandler_code_police_disabled({}, { locale })
          ),
        ],
        flags: [MessageFlags.Ephemeral],
      });

      await sendCodePoliceConfig(interaction, guildId);

    } else if (customId === 'cfg:toggle:github-releases') {
      await interaction.deferUpdate();
      const next = await toggleGuildBoolean(guildId, 'githubReleasesEnabled');
      if (next === null) return;

      await interaction.followUp({
        embeds: [
          successEmbed(
            m.x2_confighandler_github_title({}, { locale }),
            next ? m.x2_confighandler_toggle_on({}, { locale }) : m.x2_confighandler_toggle_off({}, { locale })
          ),
        ],
        flags: [MessageFlags.Ephemeral],
      });

      await sendGitHubReleasesConfig(interaction, guildId);

    } else if (customId === 'cfg:modal:github-releases:repos') {
      const modal = await buildSetReposModal(locale);
      await interaction.showModal(modal);


    } else if (customId === 'cfg:clear:github-releases:channel') {
      await interaction.deferUpdate();
      await prisma.guild.update({ where: { id: guildId }, data: { githubReleasesChannelId: null } });
      await interaction.followUp({ embeds: [successEmbed(m.x2_confighandler_github_title({}, { locale }), m.x2_confighandler_github_channel_removed({}, { locale }))], flags: [MessageFlags.Ephemeral] });
      await sendGitHubReleasesConfig(interaction, guildId);
    } else if (customId === 'cfg:clear:status:channel') {
      await interaction.deferUpdate();
      await prisma.guild.update({ where: { id: guildId }, data: { statusCheckChannelId: null } });
      await interaction.followUp({ embeds: [successEmbed(m.x2_confighandler_status_title({}, { locale }), m.x2_confighandler_status_restriction_removed({}, { locale }))], flags: [MessageFlags.Ephemeral] });
      await sendStatusConfig(interaction, guildId);
    } else if (customId === 'cfg:clear:advanced-logs:channel') {
      await interaction.deferUpdate();
      await prisma.guild.update({ where: { id: guildId }, data: { logChannelId: null } });
      await interaction.followUp({ embeds: [successEmbed(m.x2_confighandler_logs_title({}, { locale }), m.x2_confighandler_logs_channel_removed({}, { locale }))], flags: [MessageFlags.Ephemeral] });
      await sendAdvancedLogsConfig(interaction, guildId);
    }
  } catch (error) {
    logger.error('ConfigHandler', 'Erreur lors du traitement du bouton de configuration :', error);
    await replyConfigError(interaction);
  }
}

export async function handleConfigModal(interaction: ModalSubmitInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const customId = interaction.customId;
  if (await refusePausedDailyAlgo(interaction, customId)) return;
  const locale = await getEffectiveLocale(interaction);

  try {
    if (customId === 'cfg:modal:github-releases:repos') {
      await interaction.deferUpdate();
      const reposText = interaction.fields.getTextInputValue('repos');
      const repos = reposText
        .split('\n')
        .map(r => r.trim())
        .filter(r => r.length > 0 && r.includes('/'));

      if (repos.length === 0) {
        await interaction.followUp({
          embeds: [errorEmbed(m.x2_confighandler_error_title({}, { locale }), m.x2_confighandler_repos_required({}, { locale }))],
          flags: [MessageFlags.Ephemeral],
        });
        return;
      }

      await prisma.guild.update({
        where: { id: guildId },
        data: { githubRepositories: repos },
      });

      await interaction.followUp({
        embeds: [successEmbed(m.x2_confighandler_github_title({}, { locale }), m.x2_confighandler_repos_configured({ count: repos.length }, { locale }))],
        flags: [MessageFlags.Ephemeral],
      });

      await sendGitHubReleasesConfig(interaction, guildId);
    }
  } catch (error) {
    logger.error('ConfigHandler', 'Erreur lors du traitement de la modal de configuration :', error);
    await replyConfigError(interaction);
  }
}

export async function handleConfigChannelSelect(interaction: ChannelSelectMenuInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const customId = interaction.customId;
  const channelId = interaction.values[0]!;
  if (await refusePausedDailyAlgo(interaction, customId)) return;
  const locale = await getEffectiveLocale(interaction);

  try {
    await interaction.deferUpdate();

    if (customId === 'cfg:select:github-releases:channel') {
      await prisma.guild.update({ where: { id: guildId }, data: { githubReleasesChannelId: channelId } });
      await interaction.followUp({ embeds: [successEmbed(m.x2_confighandler_github_title({}, { locale }), m.x2_confighandler_channel_configured({ channelId }, { locale }))], flags: [MessageFlags.Ephemeral] });
      await sendGitHubReleasesConfig(interaction, guildId);
      return;
    }

    if (customId === 'cfg:select:status:channel') {
      await prisma.guild.update({ where: { id: guildId }, data: { statusCheckChannelId: channelId } });
      await interaction.followUp({ embeds: [successEmbed(m.x2_confighandler_status_title({}, { locale }), m.x2_confighandler_channel_allowed({ channelId }, { locale }))], flags: [MessageFlags.Ephemeral] });
      await sendStatusConfig(interaction, guildId);
      return;
    }

    if (customId === 'cfg:select:advanced-logs:channel') {
      await prisma.guild.update({ where: { id: guildId }, data: { logChannelId: channelId } });
      await interaction.followUp({ embeds: [successEmbed(m.x2_confighandler_logs_title({}, { locale }), m.x2_confighandler_channel_configured({ channelId }, { locale }))], flags: [MessageFlags.Ephemeral] });
      await sendAdvancedLogsConfig(interaction, guildId);
      return;
    }
  } catch (error) {
    logger.error('ConfigHandler', 'Erreur lors du traitement de la sélection de salon :', error);
    await replyConfigError(interaction);
  }
}
