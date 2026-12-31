import type { SlashCommandDefinition } from '../../commands.js';
import {
  MessageFlags,
  SlashCommandBuilder,
  AttachmentBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { generateServerStatsImage } from '../../services/core/imageService.js';
import { kotboContainer } from '../../utils/embeds.js';
import { E } from '../../utils/emojis.js';
import { mediaGallery, v2Message } from '@arcscord/components';
import { getServerTops } from '../../services/analytics/serverTops.js';
import { shiftDateKey } from '../../services/analytics/dateKeys.js';
import { getCommandMetadata, getEffectiveLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

const meta = getCommandMetadata('c6_serverstats');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addIntegerOption((option) =>
    option
      .setName('periode')
      .setDescription(m.c6_serverstats_opt_periode({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c6_serverstats_opt_periode({}, { locale: 'fr' }) })
      .setRequired(false)
      .addChoices(
        {
          name: m.c6_period_choice_7({}, { locale: 'en' }),
          name_localizations: { fr: m.c6_period_choice_7({}, { locale: 'fr' }) },
          value: 7,
        },
        {
          name: m.c6_period_choice_30({}, { locale: 'en' }),
          name_localizations: { fr: m.c6_period_choice_30({}, { locale: 'fr' }) },
          value: 30,
        },
        {
          name: m.c6_period_choice_90({}, { locale: 'en' }),
          name_localizations: { fr: m.c6_period_choice_90({}, { locale: 'fr' }) },
          value: 90,
        },
      ),
  );

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const guildId = interaction.guildId;
  const locale = await getEffectiveLocale(interaction);
  const guildName = interaction.guild?.name ?? m.x1_serverstats_unknown_guild({}, { locale });

  if (!guildId) {
    await interaction.reply({
      content: `${E.error} ${m.x1_serverstats_guild_only({}, { locale })}`,
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  await interaction.deferReply();

  const periodDays = interaction.options.getInteger('periode') ?? 30;
  const startDateKey = shiftDateKey(-(periodDays - 1));

  const dailyStats = await prisma.guildDailyStat.findMany({
    where: { guildId, dateKey: { gte: startDateKey } },
    select: { dateKey: true, messagesCount: true, voiceMinutes: true, membersJoined: true },
  });

  const totalMessages = dailyStats.reduce((sum, d) => sum + d.messagesCount, 0);
  const totalVoice = dailyStats.reduce((sum, d) => sum + d.voiceMinutes, 0);
  const newMembers = dailyStats.reduce((sum, d) => sum + d.membersJoined, 0);

  const discordGuild = interaction.client.guilds.cache.get(guildId);
  const totalMembers = discordGuild?.memberCount ?? 0;

  const activeMembersAgg = await prisma.memberDailyStat.groupBy({
    by: ['userId'],
    where: { guildId, dateKey: { gte: startDateKey }, OR: [{ messagesCount: { gt: 0 } }, { voiceMinutes: { gt: 0 } }] },
  });
  const activeMembers = activeMembersAgg.length;

  const imageBuffer = await generateServerStatsImage(guildName, periodDays, {
    totalMessages, totalVoice, newMembers, activeMembers, totalMembers,
  },
    [...dailyStats].sort((a, b) => a.dateKey.localeCompare(b.dateKey)).map((d) => d.messagesCount),
    await getServerTops(interaction.guild!, startDateKey, interaction.channelId, await getEffectiveLocale(interaction)),
    interaction.guild?.iconURL({ extension: 'png', size: 128 }),
    await getEffectiveLocale(interaction));

  const attachment = new AttachmentBuilder(imageBuffer, { name: 'serverstats.png' });

  await interaction.editReply({
    ...v2Message(
      kotboContainer({
        color: 'primary',
        fields: [
          mediaGallery({ items: [{ media: { url: 'attachment://serverstats.png' } }] }),
          m.x1_serverstats_footer({ user: interaction.user.username }, { locale }),
        ],
      }),
    ),
    files: [attachment],
  });
}

export const serverstatsCommand = { data, execute } satisfies SlashCommandDefinition;
