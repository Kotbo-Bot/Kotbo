import {
  SlashCommandBuilder,
  ContextMenuCommandBuilder,
  ApplicationCommandType,
  type ChatInputCommandInteraction,
  type MessageContextMenuCommandInteraction,
  type UserContextMenuCommandInteraction,
} from 'discord.js';
import type { SlashCommandDefinition, MessageContextCommandDefinition, UserContextCommandDefinition } from '../../commands.js';
import { showReportModal } from '../../services/moderation/reportInteractions.js';
import { getCommandMetadata } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

const meta = getCommandMetadata('b2_report');
const contextMeta = getCommandMetadata('b2_report_context');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addUserOption((opt) =>
    opt
      .setName('membre')
      .setDescription(m.b2_report_opt_membre({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.b2_report_opt_membre({}, { locale: 'fr' }) })
      .setRequired(true))
  // Facultative : la raison se saisit dans la fenêtre d'envoi, pré-remplie avec celle-ci.
  .addStringOption((opt) =>
    opt
      .setName('raison')
      .setDescription(m.b2_report_opt_raison({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.b2_report_opt_raison({}, { locale: 'fr' }) })
      .setRequired(false)
      .setMaxLength(1000));

const contextData = new ContextMenuCommandBuilder()
  .setName(contextMeta.name)
  .setNameLocalizations(contextMeta.nameLocalizations)
  .setType(ApplicationCommandType.Message);

/** Signalement de profil : la fenêtre demande ce qui est signalé (profil, vocal, MP…). */
async function executeSlash(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guild) return;
  const target = interaction.options.getUser('membre', true);
  await showReportModal(interaction, target, { prefill: interaction.options.getString('raison') });
}

/** Signalement d'un message ; la création est finalisée dans interactionHandler (`report_form:`). */
async function executeContext(interaction: MessageContextMenuCommandInteraction): Promise<void> {
  if (!interaction.guild) return;
  const message = interaction.targetMessage;
  await showReportModal(interaction, message.author, { channelId: message.channelId, messageId: message.id });
}

const userContextData = new ContextMenuCommandBuilder()
  .setName(m.rpi_user_context_name({}, { locale: 'en' }))
  .setNameLocalizations({ fr: m.rpi_user_context_name({}, { locale: 'fr' }) })
  .setType(ApplicationCommandType.User);

/** Clic droit sur un membre : signalement de profil (vocal, MP…). */
async function executeUserContext(interaction: UserContextMenuCommandInteraction): Promise<void> {
  if (!interaction.guild) return;
  await showReportModal(interaction, interaction.targetUser);
}

export const reportCommand: SlashCommandDefinition = { data, execute: executeSlash };
export const reportUserContextCommand: UserContextCommandDefinition = { data: userContextData, execute: executeUserContext };
export const reportMessageContextCommand: MessageContextCommandDefinition = {
  data: contextData,
  execute: executeContext,
};
