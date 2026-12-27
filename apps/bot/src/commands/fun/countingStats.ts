import type { SlashCommandDefinition } from '../../commands.js';
import { InteractionContextType, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { getCachedGuild } from '../../utils/cache.js';
import { errorEmbed } from '../../utils/embeds.js';
import { getEffectiveLocale, getCommandMetadata, localized, localizedChoice } from '../../utils/i18n.js';
import { buildCountingStatsEmbed } from '../../services/features/countingStatsService.js';
import { buildGameStatsEmbed, type ScoredGame } from '../../services/features/funScoreService.js';
import * as m from '../../lib/paraglide/messages.js';

const GAME_CHANNELS = {
  counting: 'funCountingChannelId',
  word_chain: 'funWordChainChannelId',
  guess_number: 'funGuessNumberChannelId',
  emoji_riddle: 'funEmojiRiddleChannelId',
  never_say: 'funNeverSayChannelId',
} as const satisfies Record<ScoredGame | 'counting', string>;

const meta = getCommandMetadata('b2_counting_stats');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) => localized(option, 'b2_counting_stats_game').addChoices(
    localizedChoice('fun_game_counting', 'counting'),
    localizedChoice('fun_game_word_chain', 'word_chain'),
    localizedChoice('fun_game_guess_number', 'guess_number'),
    localizedChoice('fun_game_emoji_riddle', 'emoji_riddle'),
    localizedChoice('fun_game_never_say', 'never_say'),
  ));

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const locale = await getEffectiveLocale(interaction);
  const guild = await getCachedGuild(interaction.guildId);

  const game = (interaction.options.getString('game') ?? 'counting') as keyof typeof GAME_CHANNELS;
  const channelId = guild?.[GAME_CHANNELS[game]];

  if (!guild?.funEnabled || !channelId) {
    await interaction.reply({
      embeds: [errorEmbed(m.fun_stats_title({}, { locale }), m.fun_stats_disabled({}, { locale }))],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const embed = game === 'counting'
    ? await buildCountingStatsEmbed(interaction.guild, interaction.user.id, channelId, locale)
    : await buildGameStatsEmbed(interaction.guild, interaction.user.id, game, locale);
  await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

export const countingStatsCommand = { data, execute } satisfies SlashCommandDefinition;
