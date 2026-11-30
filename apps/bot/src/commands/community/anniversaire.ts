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
      .addIntegerOption((option) => localized(option, 'bday_opt_month').setMinValue(1).setMaxValue(12).setRequired(true))
      // Facultative : sans elle, l'accord déjà donné reste, et une première date reste privée.
      // C'est aussi la seule façon de changer cet accord : il se règle avec la date.
      .addBooleanOption((option) => localized(option, 'bday_opt_visible').setRequired(false)))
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
      const visible = interaction.options.getBoolean('visible') ?? undefined;
      let showInCalendar: boolean;
      try {
        ({ showInCalendar } = await setBirthday(guildId, userId, date, visible));
      } catch (error) {
        if (error instanceof InvalidBirthdayError) {
          await reply(m.bday_invalid_date({}, { locale }));
          return;
        }
        throw error;
      }
      // La réponse rappelle l'accord en vigueur, choisi ici ou gardé d'avant.
      const consent = showInCalendar ? m.bday_calendar_on({}, { locale }) : m.bday_calendar_off({}, { locale });
      await reply(`${m.bday_set_success({ date: formatBirthday(date, locale) }, { locale })}\n${consent}`);
      return;
    }

    case 'remove': {
      const removed = await removeBirthday(guildId, userId);
      await reply(removed ? m.bday_removed({}, { locale }) : m.bday_none({}, { locale }));
      return;
    }

    case 'show': {
      const date = await getBirthday(guildId, userId);
      if (!date) {
        await reply(m.bday_none({}, { locale }));
        return;
      }
      const consent = date.showInCalendar ? m.bday_calendar_on({}, { locale }) : m.bday_calendar_off({}, { locale });
      await reply(`${m.bday_show_current({ date: formatBirthday(date, locale) }, { locale })}\n${consent}`);
      return;
    }
  }
}

export const anniversaireCommand = { data, execute } satisfies SlashCommandDefinition;
