import { MessageFlags, type AnySelectMenuInteraction, type ModalSubmitInteraction } from 'discord.js';
import { getEffectiveLocale } from './i18n.js';
import * as m from '../lib/paraglide/messages.js';

export async function requireSingleSelectedValue(
  interaction: AnySelectMenuInteraction,
  fieldLabel?: string,
): Promise<string | null> {
  const value = interaction.values[0]?.trim();
  if (value) return value;

  const locale = await getEffectiveLocale(interaction);
  await interaction.reply({
    content: m.x11_interaction_no_valid_selection({ field: fieldLabel ?? m.x11_interaction_default_field({}, { locale }) }, { locale }),
    flags: [MessageFlags.Ephemeral],
  });
  return null;
}

export async function validateTimeField(
  interaction: ModalSubmitInteraction,
  time: string,
  example = '08:00',
): Promise<boolean> {
  if (/^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/.test(time)) {
    return true;
  }

  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferUpdate();
  }

  const locale = await getEffectiveLocale(interaction);
  await interaction.followUp({
    content: m.x11_interaction_invalid_time({ example }, { locale }),
    flags: [MessageFlags.Ephemeral],
  });
  return false;
}

