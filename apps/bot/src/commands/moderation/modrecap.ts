import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import type { SlashCommandDefinition } from '../../commands.js';
import prisma from '../../utils/db.js';
import { localized } from '../../utils/i18n.js';
import { buildRecapEmbed } from '../../services/moderation/modTransparencyService.js';

const data = localized(new SlashCommandBuilder(), 'mtr_cmd').setDMPermission(false);

/** Récap de modération de la dernière période, au rythme choisi pour le récap publié (7 jours par défaut). */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guildId) return;
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const config = await prisma.modTransparencyConfig.findUnique({ where: { guildId: interaction.guildId }, select: { recapFrequency: true } });
  const embed = await buildRecapEmbed(interaction.client, interaction.guildId, config?.recapFrequency === 'monthly' ? 'monthly' : 'weekly');
  await interaction.editReply({ embeds: [embed] });
}

export const modRecapCommand: SlashCommandDefinition = { data, execute };
