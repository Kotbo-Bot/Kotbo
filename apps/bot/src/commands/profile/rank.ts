import type { SlashCommandDefinition } from '../../commands.js';
import {
  SlashCommandBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { getMemberRankData, generateRankCard } from '../../services/progression/levelingService.js';
import { refreshAchievementsInBackground } from '../../services/progression/achievementService.js';
import { getActiveXpBoost, xpBoostRankLine } from '../../services/progression/xpBoostService.js';
import { extractTrackingInfo, resolveModuleFromCommand, wrapModuleTracking } from '../../utils/moduleTracking.js';
import { kotboContainer } from '../../utils/embeds.js';
import { E } from '../../utils/emojis.js';
import { actionRow, mediaGallery, v2Message } from '@arcscord/components';
import { getEffectiveLocale, getCommandMetadata } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

const meta = getCommandMetadata('b5_rank');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addUserOption((option) =>
    option
      .setName('membre')
      .setDescription(m.b5_rank_opt_member({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.b5_rank_opt_member({}, { locale: 'fr' }) })
      .setRequired(false),
  );

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const { guildId, userId } = extractTrackingInfo(interaction);
  const moduleName = resolveModuleFromCommand('rank');

  await wrapModuleTracking(moduleName, executeInternal, [interaction], {
    actionType: 'command',
    actionName: 'rank',
    guildId,
    userId,
  });
}

async function executeInternal(interaction: ChatInputCommandInteraction): Promise<void> {
  const guildId = interaction.guildId;
  const locale = await getEffectiveLocale(interaction);
  if (!guildId) {
    await interaction.reply({
      content: `${E.error} ${m.b5_guild_only({}, { locale })}`,
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  await interaction.deferReply();

  const targetUser = interaction.options.getUser('membre') || interaction.user;
  const member = await interaction.guild?.members.fetch(targetUser.id).catch(() => null);
  if (!member) {
    await interaction.editReply({ content: `${E.error} ${m.b5_rank_member_not_found({}, { locale })}` });
    return;
  }

  try {
    const [rankData, boost] = await Promise.all([
      getMemberRankData(guildId, targetUser.id),
      getActiveXpBoost(guildId, targetUser.id).catch(() => null),
    ]);
    refreshAchievementsInBackground(targetUser.id);
    const imageBuffer = await generateRankCard(member, rankData.level, rankData.xp, rankData.rank, locale);
    const attachment = new AttachmentBuilder(imageBuffer, { name: 'rank-card.png' });

    // Le bouton ne sert qu'a qui regarde sa propre carte : un lien vers « Mon
    // espace » sous la carte d'un autre ouvrirait la sienne, pas celle affichee.
    const isOwnCard = targetUser.id === interaction.user.id;
    const dashboardUrl = process.env.DASHBOARD_URL || 'http://localhost:5173';

    await interaction.editReply({
      ...v2Message(
        kotboContainer({
          color: 'primary',
          fields: [
            mediaGallery({ items: [{ media: { url: 'attachment://rank-card.png' } }] }),
            ...(boost ? [`-# ${xpBoostRankLine(boost, locale)}`] : []),
            ...(isOwnCard
              ? [actionRow(
                new ButtonBuilder()
                  .setLabel(m.b5_rank_edit_button({}, { locale }))
                  .setURL(`${dashboardUrl}/me`)
                  .setStyle(ButtonStyle.Link),
              )]
              : []),
          ],
        }),
      ),
      files: [attachment],
    });
  } catch {
    await interaction.editReply({ content: `${E.error} ${m.b5_rank_gen_error({}, { locale })}` });
  }
}

export const rankCommand = { data, execute } satisfies SlashCommandDefinition;
