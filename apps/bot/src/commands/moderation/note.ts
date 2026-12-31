import type { UserContextCommandDefinition, SlashCommandDefinition } from '../../commands.js';
import {
  ContextMenuCommandBuilder,
  ModalBuilder,
  LabelBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  ApplicationCommandType,
  type ChatInputCommandInteraction,
  type UserContextMenuCommandInteraction,
  type ButtonInteraction,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { getCommandMetadata, getEffectiveLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

/** Longueur maximale d'un champ de fenêtre Discord. */
export const NOTE_INPUT_MAX = 4000;

const meta = getCommandMetadata('b1_note');
const contextMeta = getCommandMetadata('b1_note_context');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addUserOption((option) =>
    option
      .setName('membre')
      .setDescription(m.b1_note_opt_membre({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.b1_note_opt_membre({}, { locale: 'fr' }) })
      .setRequired(true),
  );

const contextData = new ContextMenuCommandBuilder()
  .setName(contextMeta.name)
  .setNameLocalizations(contextMeta.nameLocalizations)
  .setType(ApplicationCommandType.User)
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers);

async function execute(interaction: ChatInputCommandInteraction | UserContextMenuCommandInteraction): Promise<void> {
  const targetUser = interaction.isChatInputCommand()
    ? interaction.options.getUser('membre', true)
    : interaction.targetUser;

  await showModeratorNoteModal(interaction, targetUser.id, targetUser.username);
}

export async function showModeratorNoteModal(
  interaction: ChatInputCommandInteraction | UserContextMenuCommandInteraction | ButtonInteraction,
  targetUserId: string,
  targetUsername: string,
): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  try {
    const guildId = interaction.guildId;
    if (!guildId) return;

    const profile = await prisma.memberProfile.findUnique({
      where: {
        guildId_userId: {
          guildId,
          userId: targetUserId,
        },
      },
      select: { moderatorNote: true },
    });

    // Le dashboard ne limite pas la note, Discord si : la fenêtre en montre le début.
    const currentNote = (profile?.moderatorNote ?? '').slice(0, NOTE_INPUT_MAX);

    const modal = new ModalBuilder()
      .setCustomId(`modal:moderator-note:${targetUserId}`)
      .setTitle(m.x1_note_modal_title({name: truncate(targetUsername, 35)}, { locale }));

    const noteInput = new TextInputBuilder()
      .setCustomId('note_content')
      .setStyle(TextInputStyle.Paragraph)
      .setPlaceholder(m.x1_note_placeholder({}, { locale }))
      .setValue(currentNote)
      .setRequired(false)
      .setMaxLength(Math.max(1000, currentNote.length));

    modal.addLabelComponents(new LabelBuilder().setLabel(m.x1_note_label({}, { locale })).setTextInputComponent(noteInput));

    await interaction.showModal(modal);
  } catch (error) {
    logger.error('Modal', `Erreur lors de l'affichage de la modal de note: ${String(error)}`);
    if (interaction.isRepliable()) {
      await interaction.reply({
        content: m.x1_note_error({}, { locale }),
        flags: ["Ephemeral"],
      }).catch(() => null);
    }
  }
}

function truncate(str: string, n: number) {
  return str.length > n ? str.slice(0, n - 1) + '…' : str;
}

export const noteCommand = { data, execute } satisfies SlashCommandDefinition;
export const noteContextCommand = { data: contextData, execute } satisfies UserContextCommandDefinition;
