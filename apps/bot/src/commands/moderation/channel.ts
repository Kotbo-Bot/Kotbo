import type { SlashCommandDefinition } from '../../commands.js';
import { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { errorEmbed, successEmbed } from '../../utils/embeds.js';
import { getCommandMetadata, getEffectiveLocale, localized } from '../../utils/i18n.js';
import { executeChannelInfo } from '../../services/moderation/channelInfoCard.js';
import * as m from '../../lib/paraglide/messages.js';
import { publicErrorMessage } from '../../utils/publicError.js';

const meta = getCommandMetadata('b4_channel');
const clearMeta = getCommandMetadata('b4_channel_clear');
const duplicateMeta = getCommandMetadata('b4_channel_duplicate');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .addSubcommand((sub) =>
    sub
      .setName(clearMeta.name)
      .setNameLocalizations(clearMeta.nameLocalizations)
      .setDescription(clearMeta.description)
      .setDescriptionLocalizations(clearMeta.descriptionLocalizations),
  )
  .addSubcommand((sub) =>
    sub
      .setName(duplicateMeta.name)
      .setNameLocalizations(duplicateMeta.nameLocalizations)
      .setDescription(duplicateMeta.description)
      .setDescriptionLocalizations(duplicateMeta.descriptionLocalizations)
      .addChannelOption((option) =>
        option
          .setName('salon')
          .setDescription(m.b4_channel_duplicate_opt_salon({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.b4_channel_duplicate_opt_salon({}, { locale: 'fr' }) })
          .setRequired(false),
      )
      .addStringOption((option) =>
        option
          .setName('nom')
          .setDescription(m.b4_channel_duplicate_opt_nom({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.b4_channel_duplicate_opt_nom({}, { locale: 'fr' }) })
          .setRequired(false),
      ),
  )
  .addSubcommand((sub) =>
    localized(sub, 'fi_channel_info')
      .addChannelOption((option) => localized(option, 'fi_channel_info_opt').setRequired(false)),
  );

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const subcommand = interaction.options.getSubcommand();
  if (subcommand === 'info') return executeChannelInfo(interaction);
  const locale = await getEffectiveLocale(interaction);
  const channel = interaction.channel;
  const guild = interaction.guild;

  if (!guild || !channel) {
    await interaction.reply({
      embeds: [errorEmbed(m.x1_channel_impossible_title({}, { locale }), m.x1_channel_guild_only({}, { locale }))],
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  if (subcommand === 'clear') {
    const currentGuildChannel = guild.channels.cache.get(channel.id);
    if (!currentGuildChannel || !('clone' in currentGuildChannel) || !currentGuildChannel.deletable) {
      await interaction.reply({
        embeds: [errorEmbed(m.x1_channel_impossible_title({}, { locale }), m.x1_channel_clear_unsupported({}, { locale }))],
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    try {
      // 1. Envoyer une réponse d'attente éphémère
      await interaction.reply({
        content: m.x1_channel_clearing({}, { locale }),
        flags: [MessageFlags.Ephemeral],
      }).catch(() => null);

      // 2. Cloner le salon avec la même position et configurations
      const position = currentGuildChannel.position;
      const cloned = await currentGuildChannel.clone({
        position,
        reason: m.x1_channel_clear_reason({user: interaction.user.tag}, { locale }),
      });

      // 3. Supprimer l'ancien salon
      await currentGuildChannel.delete(m.x1_channel_clear_reason({user: interaction.user.tag}, { locale })).catch(async (err) => {
        // L'ancien salon reste : sa copie vide ferait doublon.
        await cloned.delete().catch(() => null);
        throw err;
      });

      // 4. Envoyer un message dans le nouveau salon pour informer
      if (cloned.isTextBased() && cloned.isSendable()) await cloned.send({
        embeds: [
          successEmbed(
            m.x1_channel_cleaned_title({}, { locale }),
            m.x1_channel_cleaned_body({}, { locale })
          ).setFooter({ text: m.x1_channel_cleaned_footer({user: interaction.user.tag}, { locale }) }),
        ],
      });
    } catch (error) {
      await interaction.editReply({
        content: '',
        embeds: [
          errorEmbed(
            m.x1_channel_error_title({}, { locale }),
            m.x1_channel_clear_error({error: publicErrorMessage(error)}, { locale })
          ),
        ],
      }).catch(() => null);
    }
    return;
  }

  if (subcommand === 'duplicate') {
    const targetChannelOption = interaction.options.getChannel('salon');
    const targetGuildChannel = targetChannelOption
      ? (guild.channels.cache.get(targetChannelOption.id) || await guild.channels.fetch(targetChannelOption.id).catch(() => null))
      : guild.channels.cache.get(channel.id);

    const newName = interaction.options.getString('nom');

    if (!targetGuildChannel || !('clone' in targetGuildChannel)) {
      await interaction.reply({
        embeds: [errorEmbed(m.x1_channel_impossible_title({}, { locale }), m.x1_channel_dup_unsupported({}, { locale }))],
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      const finalName = newName || `${targetGuildChannel.name}-copy`;
      const cloned = await targetGuildChannel.clone({
        name: finalName,
        reason: m.x1_channel_dup_reason({user: interaction.user.tag}, { locale }),
      });

      await interaction.editReply({
        embeds: [
          successEmbed(
            m.x1_channel_dup_title({}, { locale }),
            m.x1_channel_dup_body({source: `${targetGuildChannel}`, copy: `${cloned}`}, { locale })
          ),
        ],
      });
    } catch (error) {
      await interaction.editReply({
        embeds: [
          errorEmbed(
            m.x1_channel_error_title({}, { locale }),
            m.x1_channel_dup_error({error: publicErrorMessage(error)}, { locale })
          ),
        ],
      });
    }
  }
}

export const channelCommand = { data, execute } satisfies SlashCommandDefinition;
