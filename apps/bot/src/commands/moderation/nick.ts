/** `/nick` : changer le pseudo d'un membre, ou le réinitialiser si `nickname` est absent. */
import type { SlashCommandDefinition } from '../../commands.js';
import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { errorEmbed, successEmbed } from '../../utils/embeds.js';
import { getEffectiveLocale, localized } from '../../utils/i18n.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import * as m from '../../lib/paraglide/messages.js';

const data = localized(new SlashCommandBuilder(), 'mt_nick')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames)
  .addUserOption((opt) => localized(opt, 'mt_nick_opt_member').setRequired(true))
  .addStringOption((opt) => localized(opt, 'mt_nick_opt_nickname').setMaxLength(32));

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const locale = await getEffectiveLocale(interaction);
  const fail = (description: string) =>
    interaction.reply({ embeds: [errorEmbed(m.mt_error_title({}, { locale }), description)], flags: [MessageFlags.Ephemeral] });

  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageNicknames)) {
    await fail(m.mt_no_permission({}, { locale }));
    return;
  }
  const target = interaction.options.getMember('member');
  if (!target) {
    await fail(m.mt_nick_not_member({}, { locale }));
    return;
  }
  const actor = interaction.member;
  // Se renommer soi-même reste permis ; pour les autres, la hiérarchie des rôles fait foi.
  if (target.id !== actor.id && actor.id !== interaction.guild.ownerId && target.roles.highest.comparePositionTo(actor.roles.highest) >= 0) {
    await fail(m.mt_nick_hierarchy({}, { locale }));
    return;
  }
  if (!target.manageable) {
    await fail(m.mt_nick_bot_cannot({}, { locale }));
    return;
  }

  const nickname = interaction.options.getString('nickname')?.trim() || null;
  try {
    await target.setNickname(nickname, m.mt_nick_audit({ moderator: interaction.user.tag }, { locale }));
  } catch (error) {
    await fail(publicErrorMessage(error, m.mt_nick_failed({}, { locale })));
    return;
  }
  const message = nickname
    ? m.mt_nick_set({ member: `<@${target.id}>`, nickname: nickname.replace(/[*_`~|\\]/g, '\\$&') }, { locale })
    : m.mt_nick_reset({ member: `<@${target.id}>` }, { locale });
  await interaction.reply({ embeds: [successEmbed(message)], flags: [MessageFlags.Ephemeral] });
}

export const nickCommand = { data, execute } satisfies SlashCommandDefinition;
