import type { SlashCommandDefinition } from '../../commands.js';
import { SlashCommandBuilder, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { getEffectiveLocale, localized } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import {
  InvalidBirthdayError,
  formatBirthday,
  getBirthday,
  removeBirthday,
  setBirthday,
} from '../../services/features/birthdayService.js';

/**
 * Chaque sous-commande n'agit que sur la date de la personne qui l'utilise :
 * aucune ne prend de membre en option.
 */
const data = localized(new SlashCommandBuilder(), 'bday')
  .addSubcommand((sub) =>
    localized(sub, 'bday_set')
      .addIntegerOption((option) => localized(option, 'bday_opt_day').setMinValue(1).setMaxValue(31).setRequired(true))
      .addIntegerOption((option) => localized(option, 'bday_opt_month').setMinValue(1).setMaxValue(12).setRequired(true)))
  .addSubcommand((sub) => localized(sub, 'bday_remove'))
  .addSubcommand((sub) => localized(sub, 'bday_show'));

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.reply({ content: m.b5_guild_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  const userId = interaction.user.id;
  const reply = (content: string) => interaction.reply({ content, flags: [MessageFlags.Ephemeral] });

  switch (interaction.options.getSubcommand()) {
    case 'set': {
      const date = { day: interaction.options.getInteger('day', true), month: interaction.options.getInteger('month', true) };
      try {
        await setBirthday(guildId, userId, date);
      } catch (error) {
        if (error instanceof InvalidBirthdayError) {
          await reply(m.bday_invalid_date({}, { locale }));
          return;
        }
        throw error;
      }
      await reply(m.bday_set_success({ date: formatBirthday(date, locale) }, { locale }));
      return;
    }

    case 'remove': {
      const removed = await removeBirthday(guildId, userId);
      await reply(removed ? m.bday_removed({}, { locale }) : m.bday_none({}, { locale }));
      return;
    }

    case 'show': {
      const date = await getBirthday(guildId, userId);
      await reply(date ? m.bday_show_current({ date: formatBirthday(date, locale) }, { locale }) : m.bday_none({}, { locale }));
      return;
    }
  }
}

export const anniversaireCommand = { data, execute } satisfies SlashCommandDefinition;
