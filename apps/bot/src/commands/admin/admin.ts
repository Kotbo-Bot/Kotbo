import type { SlashCommandDefinition } from '../../commands.js';
import {
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  PermissionFlagsBits,
  MessageFlags,
} from 'discord.js';
import { errorContainer, kotboContainer, successContainer } from '../../utils/embeds.js';
import { E } from '../../utils/emojis.js';
import prisma from '../../utils/db.js';
import { upsertRetryingRace } from '../../utils/upsertRetry.js';
import { logger } from '../../utils/logger.js';
import { getModuleStatsSummary, getModuleActivationStats, getModuleUsageStats, getModulePerformanceStats , KOTBO_MODULES, type KotboModule } from '../../services/analytics/moduleStatsService.js';
import { separator, v2Message } from '@arcscord/components';
import { publicErrorMessage } from '../../utils/publicError.js';
import { getEffectiveLocale, localized, localizedChoice } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';



const data = localized(new SlashCommandBuilder(), 'adm')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand(sub => localized(sub, 'adm_info'));

data
  .addSubcommand(sub =>
    localized(sub, 'adm_releases_channel')
      .addChannelOption(option => localized(option, 'adm_opt_releases_channel').setRequired(true))
  )
  .addSubcommand(sub =>
    localized(sub, 'adm_stats')
      .addStringOption(option =>
        localized(option, 'adm_opt_type')
          .setRequired(true)
          .addChoices(
            localizedChoice('adm_choice_global', 'global'),
            localizedChoice('adm_choice_modules', 'modules'),
            localizedChoice('adm_choice_activation', 'activation'),
            localizedChoice('adm_choice_usage', 'usage'),
            localizedChoice('adm_choice_performance', 'performance'),
          )
      )
      .addIntegerOption(option =>
        localized(option, 'adm_opt_period').setRequired(false).setMinValue(1).setMaxValue(365)
      )
      // Filtre lu par les types `usage` et `performance`. Autocomplétion plutôt
      // que `addChoices` : Discord plafonne les choix à 25 et la liste des
      // modules Kotbo dépasse ce seuil.
      .addStringOption(option =>
        localized(option, 'adm_opt_module').setRequired(false).setAutocomplete(true)
      )
  )
  .addSubcommand(sub =>
    localized(sub, 'adm_rescan')
      .addBooleanOption(option => localized(option, 'adm_opt_force').setRequired(false))
  );

function isKotboModule(value: string | null): value is KotboModule {
  return value !== null && (KOTBO_MODULES as readonly string[]).includes(value);
}

async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const focused = interaction.options.getFocused(true);
  if (focused.name !== 'module') {
    await interaction.respond([]);
    return;
  }

  const query = focused.value.toLowerCase();
  const matches = KOTBO_MODULES
    .filter(moduleName => moduleName.toLowerCase().includes(query))
    .slice(0, 25)
    .map(moduleName => ({ name: moduleName, value: moduleName }));

  await interaction.respond(matches);
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const subcommand = interaction.options.getSubcommand() as string;
  const guildId = interaction.guildId;
  const locale = await getEffectiveLocale(interaction);
  const errTitle = m.adm_error({}, { locale });
  const notSet = `${E.error} ${m.adm_not_configured({}, { locale })}`;
  const onOff = (on: boolean, detail = '') => (on ? `${E.success} ${m.adm_enabled({}, { locale })}${detail}` : `${E.error} ${m.adm_disabled({}, { locale })}`);

  if (!guildId) {
    await interaction.reply(v2Message(
      { flags: MessageFlags.Ephemeral },
      errorContainer(errTitle, m.adm_guild_only({}, { locale })),
    ));
    return;
  }

  await upsertRetryingRace(() => prisma.guild.upsert({ where: { id: guildId }, update: {}, create: { id: guildId } }));

  if (subcommand === 'info') {
    const guild = await prisma.guild.findUnique({
      where: { id: guildId },
      select: {
        githubReleasesChannelId: true,
        githubReleasesEnabled: true,
        githubRepositories: true,
      },
    });

    await interaction.reply(v2Message(
      { flags: MessageFlags.Ephemeral },
      kotboContainer({
        color: 'info',
        title: `${E.settings} ${m.adm_info_title({}, { locale })}`,
        fields: [
          m.adm_info_subtitle({}, { locale }),
          separator({ divider: true, spacing: 'small' }),
          `**${m.adm_info_releases_channel({}, { locale })}**\n${guild?.githubReleasesChannelId ? `<#${guild.githubReleasesChannelId}>` : notSet}`,
          `**${m.adm_info_releases({}, { locale })}**\n${onOff(!!guild?.githubReleasesEnabled, ` (${guild?.githubRepositories.length} repos)`)}`,
        ],
      }),
    ));
  } else if (subcommand === 'set-releases-channel') {
    const channel = interaction.options.getChannel('channel', true);

    if (channel.type !== 0 && channel.type !== 5) { // 5 = GUILD_NEWS (announce channel)
      await interaction.reply(v2Message(
        { flags: MessageFlags.Ephemeral },
        errorContainer(errTitle, m.adm_not_text({}, { locale })),
      ));
      return;
    }

    await interaction.reply(v2Message(
      { flags: MessageFlags.Ephemeral },
      successContainer(m.adm_releases_set_title({}, { locale }), m.adm_releases_set_desc({ channel: channel.toString() }, { locale })),
    ));

    await prisma.guild.update({
      where: { id: guildId },
      data: { githubReleasesChannelId: channel.id },
    });

  } else if (subcommand === 'stats') {
    const type = interaction.options.getString('type', true);
    const period = interaction.options.getInteger('period') || 30;
    // L'autocomplétion n'empêche pas la saisie libre : on ne garde que les noms
    // réellement connus, sinon le filtre ne renverrait jamais rien.
    const requestedModule = interaction.options.getString('module');
    const moduleName = isKotboModule(requestedModule) ? requestedModule : undefined;

    if (requestedModule && !moduleName) {
      await interaction.reply(v2Message(
        { flags: MessageFlags.Ephemeral },
        errorContainer(m.adm_unknown_module_title({}, { locale }), m.adm_unknown_module_desc({ module: requestedModule }, { locale })),
      ));
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      if (type === 'global') {
        const guilds = await prisma.guild.findMany({ select: { id: true } });
        const guildCount = guilds.length;

        const totalMembers = await prisma.memberProfile.groupBy({
          by: ['guildId'],
          _count: true,
        });
        const userCount = totalMembers.reduce((acc, g) => acc + g._count, 0);

        const activeSanctions = await prisma.sanction.count({ where: { status: 'ACTIVE' } });

        const uptime = Math.floor(process.uptime());
        const uptimeHours = Math.floor(uptime / 3600);
        const uptimeMinutes = Math.floor((uptime % 3600) / 60);
        const uptimeSeconds = uptime % 60;

        const memoryUsage = process.memoryUsage();
        const memoryMB = Math.round(memoryUsage.heapUsed / 1024 / 1024);

        await interaction.editReply(v2Message(
          kotboContainer({
            color: 'info',
            title: `${E.stats} ${m.adm_global_title({}, { locale })}`,
            fields: [
              m.adm_period({ days: period }, { locale }),
              separator({ divider: true, spacing: 'small' }),
              `**${m.adm_global_servers({}, { locale })}**\n${guildCount}`,
              `**${m.adm_global_users({}, { locale })}**\n${userCount}`,
              `**${m.adm_global_sanctions({}, { locale })}**\n${activeSanctions}`,
              `**Uptime**\n${uptimeHours}h ${uptimeMinutes}m ${uptimeSeconds}s`,
              `**${m.adm_global_memory({}, { locale })}**\n${memoryMB} MB`,
            ],
          }),
        ));
      } else if (type === 'modules') {
        const summary = await getModuleStatsSummary({ guildId, periodDays: period });

        const lines = summary.topModules.slice(0, 10).map((mod, i) =>
          `**${i + 1}. ${mod.moduleName}**\n${m.adm_modules_line({ usage: mod.totalUsage, ms: Math.round(mod.avgExecutionTimeMs), errors: Math.round(mod.errorRate) }, { locale })}`
        );

        await interaction.editReply(v2Message(
          kotboContainer({
            color: 'info',
            title: `${E.stats} ${m.adm_modules_title({}, { locale })}`,
            fields: [
              m.adm_period_top({ days: period }, { locale }),
              separator({ divider: true, spacing: 'small' }),
              ...lines,
            ],
          }),
        ));
      } else if (type === 'activation') {
        const activation = await getModuleActivationStats(guildId);
        const enabledCount = activation.filter(a => a.enabled).length;
        const disabledCount = activation.length - enabledCount;

        const lines = activation.slice(0, 15).map(a =>
          `**${a.moduleName}**\n${onOff(a.enabled)}`
        );

        await interaction.editReply(v2Message(
          kotboContainer({
            color: 'info',
            title: `${E.stats} ${m.adm_activation_title({}, { locale })}`,
            fields: [
              `${E.success} ${m.adm_activation_summary({ enabled: enabledCount }, { locale })} | ${E.error} ${m.adm_activation_summary_off({ disabled: disabledCount }, { locale })}`,
              separator({ divider: true, spacing: 'small' }),
              ...lines,
            ],
          }),
        ));
      } else if (type === 'usage') {
        const usage = await getModuleUsageStats({ guildId, moduleName, periodDays: period });

        const groupedByModule = new Map<string, { totalUsage: number; commandExecutions: number; apiCalls: number; eventTriggers: number }>();
        for (const u of usage) {
          const existing = groupedByModule.get(u.moduleName) || { totalUsage: 0, commandExecutions: 0, apiCalls: 0, eventTriggers: 0 };
          existing.totalUsage += u.totalUsage;
          existing.commandExecutions += u.commandExecutions;
          existing.apiCalls += u.apiCalls;
          existing.eventTriggers += u.eventTriggers;
          groupedByModule.set(u.moduleName, existing);
        }

        const sorted = Array.from(groupedByModule.entries())
          .map(([moduleName, stats]) => ({ moduleName, ...stats }))
          .sort((a, b) => b.totalUsage - a.totalUsage)
          .slice(0, 15);

        const lines = sorted.map((mod, i) =>
          `**${i + 1}. ${mod.moduleName}**\nTotal: ${mod.totalUsage} | Cmd: ${mod.commandExecutions} | API: ${mod.apiCalls} | Events: ${mod.eventTriggers}`
        );

        await interaction.editReply(v2Message(
          kotboContainer({
            color: 'info',
            title: `${E.stats} ${m.adm_usage_title({}, { locale })}`,
            fields: [
              `${m.adm_period({ days: period }, { locale })}${moduleName ? m.adm_period_module({ module: moduleName }, { locale }) : ''}`,
              separator({ divider: true, spacing: 'small' }),
              ...lines,
            ],
          }),
        ));
      } else if (type === 'performance') {
        const performance = await getModulePerformanceStats({ guildId, moduleName, periodDays: period });

        const groupedByModule = new Map<string, { avgExecutionTimeMs: number; totalExecutions: number; errorCount: number; errorRate: number }>();
        for (const p of performance) {
          const existing = groupedByModule.get(p.moduleName) || { avgExecutionTimeMs: 0, totalExecutions: 0, errorCount: 0, errorRate: 0 };
          existing.avgExecutionTimeMs = (existing.avgExecutionTimeMs * existing.totalExecutions + p.avgExecutionTimeMs * p.totalExecutions) / (existing.totalExecutions + p.totalExecutions);
          existing.totalExecutions += p.totalExecutions;
          existing.errorCount += p.errorCount;
          existing.errorRate = (existing.errorCount / existing.totalExecutions) * 100;
          groupedByModule.set(p.moduleName, existing);
        }

        const sorted = Array.from(groupedByModule.entries())
          .map(([moduleName, stats]) => ({ moduleName, ...stats }))
          .sort((a, b) => b.totalExecutions - a.totalExecutions)
          .slice(0, 15);

        const lines = sorted.map((mod, i) =>
          `**${i + 1}. ${mod.moduleName}**\n${m.adm_performance_line({ runs: mod.totalExecutions, ms: Math.round(mod.avgExecutionTimeMs), errors: Math.round(mod.errorRate) }, { locale })}`
        );

        await interaction.editReply(v2Message(
          kotboContainer({
            color: 'info',
            title: `${E.stats} ${m.adm_performance_title({}, { locale })}`,
            fields: [
              `${m.adm_period({ days: period }, { locale })}${moduleName ? m.adm_period_module({ module: moduleName }, { locale }) : ''}`,
              separator({ divider: true, spacing: 'small' }),
              ...lines,
            ],
          }),
        ));
      }
    } catch (err) {
      logger.error('AdminCommand', 'Error fetching stats:', err);
      await interaction.editReply(v2Message(
        errorContainer(errTitle, m.adm_stats_failed({}, { locale })),
      ));
    }
  } else if (subcommand === 'rescan-stats') {
    const force = interaction.options.getBoolean('force') ?? false;

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      const { startHistoricalScraping } = await import('../../services/analytics/messageScraperService.js');
      await startHistoricalScraping(interaction.client, guildId, force);

      await interaction.editReply(v2Message(
        successContainer(
          m.adm_rescan_title({}, { locale }),
          m.adm_rescan_desc({ arrow: E.arrow, forced: force ? m.adm_rescan_forced_yes({}, { locale }) : m.adm_rescan_forced_no({}, { locale }) }, { locale }),
        ),
      ));
    } catch (err) {
      console.error('Error starting historical scraping from admin:', err);
      await interaction.editReply(v2Message(
        errorContainer(errTitle, m.adm_rescan_failed({ error: publicErrorMessage(err) }, { locale })),
      ));
    }
  }
}

export const adminCommand = { data, execute, autocomplete } satisfies SlashCommandDefinition;
