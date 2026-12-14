import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import type { SlashCommandDefinition } from '../../commands.js';
import { errorEmbed, successEmbed } from '../../utils/embeds.js';
import { getEffectiveLocale, localized } from '../../utils/i18n.js';
import { localizedErrorMessage } from '../../utils/publicError.js';
import { reverifyMember } from '../../services/moderation/reverifyService.js';
import * as m from '../../lib/paraglide/messages.js';

const data = localized(new SlashCommandBuilder(), 'rv_cmd')
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addUserOption((opt) => localized(opt, 'rv_opt_member').setRequired(true));

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const locale = await getEffectiveLocale(interaction);
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  try {
    const member = await interaction.guild.members.fetch(interaction.options.getUser('member', true).id);
    await reverifyMember(member, interaction.member);
    await interaction.editReply({ embeds: [successEmbed(m.rv_title({}, { locale }), m.rv_done({ member: `${member}` }, { locale }))] });
  } catch (err) {
    await interaction.editReply({ embeds: [errorEmbed(m.rv_title({}, { locale }), localizedErrorMessage(err, locale, m.rv_error({}, { locale })))] });
  }
}

export const reverifyCommand: SlashCommandDefinition = { data, execute };
