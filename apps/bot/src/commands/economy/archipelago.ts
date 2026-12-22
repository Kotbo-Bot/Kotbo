import { SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import type { SlashCommandDefinition } from '../../commands.js';
import { buildArchipelagoHome } from '../../services/features/archipelago/archipelagoPanel.js';
import { renderPanelView } from '../../services/features/rpgPanelService.js';
import { getCommandMetadata, getEffectiveLocale } from '../../utils/i18n.js';

/** L'Archipel : un seul panneau, comme la Tour. Toute la navigation se joue aux boutons. */
const meta = getCommandMetadata('archipelago_cmd');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations);

async function execute(interaction: ChatInputCommandInteraction) {
  // La première image d'une mer peut dépasser les trois secondes laissées par Discord.
  await interaction.deferReply();
  const locale = await getEffectiveLocale(interaction);
  const view = await buildArchipelagoHome(interaction.guildId!, interaction.user.id, locale);
  await interaction.editReply(renderPanelView(view));
}

export const archipelagoCommand = { data, execute } satisfies SlashCommandDefinition;
