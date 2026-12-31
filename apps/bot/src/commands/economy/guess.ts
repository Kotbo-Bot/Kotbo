import type { SlashCommandDefinition } from '../../commands.js';
import { SlashCommandBuilder, type ChatInputCommandInteraction, type Message, EmbedBuilder, MessageFlags } from 'discord.js';
import { getOrCreateRpgProfile, getOrCreateEconomyConfig, registerGambleAttempt, creditBalance } from '../../services/features/economyService.js';
import { errorEmbed, COLORS } from '../../utils/embeds.js';
import { getEffectiveLocale, getCommandMetadata } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { localizedErrorMessage } from '../../utils/publicError.js';

const meta = getCommandMetadata('b3_guess');

/** Proposition contenue dans un message, ou `null` : « 3 minutes svp » n'en est pas une. */
export function parseGuess(content: string): number | null {
  const value = /^\s*\d{1,3}\s*$/.test(content) ? Number(content) : 0;
  return value >= 1 && value <= 100 ? value : null;
}

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations);

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const userId = interaction.user.id;
  const locale = await getEffectiveLocale(interaction);

  try {
    const config = await getOrCreateEconomyConfig(guildId);
    if (!config.enabled) {
      await interaction.reply({
        embeds: [errorEmbed(m.b3_module_disabled_title({}, { locale }), m.b3_economy_disabled_desc({}, { locale }))],
        flags: [MessageFlags.Ephemeral]
      });
      return;
    }

    // Une partie compte dans le quota quotidien des jeux d'argent : gratuite et toujours
    // gagnable par dichotomie, elle distribuait sinon des pièces sans aucune limite.
    await registerGambleAttempt(guildId, userId, 0);

    const secret = Math.floor(Math.random() * 100) + 1;
    let attempts = 0;
    const maxAttempts = 7;

    const initialEmbed = new EmbedBuilder()
      .setTitle(m.b3_guess_title({}, { locale }))
      .setDescription(m.b3_guess_intro({ maxAttempts }, { locale }))
      .setColor(COLORS.primary)
      .setFooter({ text: m.b3_guess_footer({}, { locale }) });

    await interaction.reply({ embeds: [initialEmbed] });

    const filter = (msg: Message) => msg.author.id === userId && parseGuess(msg.content) !== null;
    const channel = interaction.channel;
    const collector = channel && 'createMessageCollector' in channel
      ? channel.createMessageCollector({
      filter,
          time: 60000 // 1 minute globale
        })
      : null;

    if (!collector) {
      await interaction.followUp({ content: m.b3_guess_no_collector({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    collector.on('collect', async (msg) => {
      // Tout se décide avant la première attente : un message suivant ferait avancer le compteur.
      const attempt = ++attempts;
      const guess = parseGuess(msg.content)!;
      const ended = guess === secret || attempt >= maxAttempts;
      if (ended) collector.stop(guess === secret ? 'win' : 'loss');

      // Delete user's message to avoid cluttering if permissions allow, or just react / reply
      try {
        if (msg.deletable) await msg.delete();
      } catch {
        // Ignore delete errors
      }
      if (ended) return;

      const hint = guess < secret ? m.b3_guess_hint_higher({}, { locale }) : m.b3_guess_hint_lower({}, { locale });
      await interaction.followUp({
        content: m.b3_guess_incorrect({ userId, guess, hint, attempts: attempt, maxAttempts }, { locale })
      }).catch(() => null);
    });

    collector.on('end', async (_, reason) => {
      try {
        const profile = await getOrCreateRpgProfile(guildId, userId);

        if (reason === 'win') {
          // Reward formula: base 200 minus attempts
          const reward = Math.max(20, 200 - (attempts - 1) * 25);
          const newBalance = await creditBalance(profile.id, reward);

          const winEmbed = new EmbedBuilder()
            .setTitle(m.b3_guess_win_title({}, { locale }))
            .setDescription(m.b3_guess_win_desc({ secret, attempts, reward, currency: config.currencyEmoji, newBalance }, { locale }))
            .setColor(COLORS.success)
            .setTimestamp();

          await interaction.followUp({ embeds: [winEmbed] });
        } else if (reason === 'loss') {
          const lossEmbed = new EmbedBuilder()
            .setTitle(m.b3_guess_loss_title({}, { locale }))
            .setDescription(m.b3_guess_loss_desc({ maxAttempts, secret }, { locale }))
            .setColor(COLORS.danger)
            .setTimestamp();

          await interaction.followUp({ embeds: [lossEmbed] });
        } else {
          // Timeout
          const timeoutEmbed = new EmbedBuilder()
            .setTitle(m.b3_guess_timeout_title({}, { locale }))
            .setDescription(m.b3_guess_timeout_desc({ secret }, { locale }))
            .setColor(COLORS.warning)
            .setTimestamp();

          await interaction.followUp({ embeds: [timeoutEmbed] });
        }
      } catch (err: unknown) {
        // Handle end-of-collector db errors silently or log them
      }
    });
  } catch (err: unknown) {
    await interaction.reply({
      embeds: [errorEmbed(m.b3_error_title({}, { locale }), localizedErrorMessage(err, locale, m.b3_guess_start_error({}, { locale })))],
      flags: [MessageFlags.Ephemeral]
    });
  }
}

export const guessCommand = { data, execute } satisfies SlashCommandDefinition;
