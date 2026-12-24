/**
 * `/staff-panel` : panneaux à poster dans les salons du staff (Components V2).
 *  - `roles`    : boutons pour prendre ou retirer des rôles en libre-service ;
 *  - `duty`     : boutons En service / Hors service (voir `/duty`) ;
 *  - `commands` : rappel des commandes de modération utiles.
 */
import type { SlashCommandDefinition } from '../../commands.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Role,
} from 'discord.js';
import { errorEmbed, separatorOld, successEmbed, text, truncate } from '../../utils/embeds.js';
import { getCommandMetadata, getEffectiveLocale, localized, type BotLocale } from '../../utils/i18n.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import { isSelfServiceRole } from './duty.js';
import * as m from '../../lib/paraglide/messages.js';

const ROLE_OPTIONS = ['role1', 'role2', 'role3', 'role4', 'role5'] as const;
const ACCENT = 0x6366f1;

const data = localized(new SlashCommandBuilder(), 'mt_panel')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((sub) => {
    localized(sub, 'mt_panel_roles');
    sub.addRoleOption((opt) => localized(opt, 'mt_panel_opt_role1').setRequired(true));
    sub.addRoleOption((opt) => localized(opt, 'mt_panel_opt_role2'));
    sub.addRoleOption((opt) => localized(opt, 'mt_panel_opt_role3'));
    sub.addRoleOption((opt) => localized(opt, 'mt_panel_opt_role4'));
    sub.addRoleOption((opt) => localized(opt, 'mt_panel_opt_role5'));
    return sub.addChannelOption((opt) => localized(opt, 'mt_panel_opt_channel').addChannelTypes(ChannelType.GuildText));
  })
  .addSubcommand((sub) =>
    localized(sub, 'mt_panel_duty').addChannelOption((opt) => localized(opt, 'mt_panel_opt_channel').addChannelTypes(ChannelType.GuildText)),
  )
  .addSubcommand((sub) =>
    localized(sub, 'mt_panel_commands').addChannelOption((opt) => localized(opt, 'mt_panel_opt_channel').addChannelTypes(ChannelType.GuildText)),
  );

const SUB = {
  roles: getCommandMetadata('mt_panel_roles').name,
  duty: getCommandMetadata('mt_panel_duty').name,
};

function panelHeader(title: string, body: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents(text(`### ${title}\n${body}`))
    .addSeparatorComponents(separatorOld(true));
}

function rolesPanel(roles: Role[], locale: BotLocale): ContainerBuilder {
  return panelHeader(m.mt_panel_roles_title({}, { locale }), m.mt_panel_roles_body({}, { locale }))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      roles.map((role) => new ButtonBuilder()
        .setCustomId(`modtools:role:${role.id}`)
        .setLabel(truncate(role.name, 80))
        .setStyle(ButtonStyle.Secondary)),
    ));
}

function dutyPanel(locale: BotLocale): ContainerBuilder {
  return panelHeader(m.mt_panel_duty_title({}, { locale }), m.mt_panel_duty_body({}, { locale }))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('modtools:duty:on').setLabel(m.mt_panel_duty_on_button({}, { locale })).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('modtools:duty:off').setLabel(m.mt_panel_duty_off_button({}, { locale })).setStyle(ButtonStyle.Secondary),
    ));
}

function commandsPanel(locale: BotLocale): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents(text(`### ${m.mt_panel_commands_title({}, { locale })}\n${m.mt_panel_commands_body({}, { locale })}`));
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const locale = await getEffectiveLocale(interaction);
  const fail = (description: string) =>
    interaction.reply({ embeds: [errorEmbed(m.mt_error_title({}, { locale }), description)], flags: [MessageFlags.Ephemeral] });

  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    await fail(m.mt_admin_only({}, { locale }));
    return;
  }

  const sub = interaction.options.getSubcommand();
  let panel: ContainerBuilder;
  if (sub === SUB.roles) {
    const roles = ROLE_OPTIONS
      .map((name) => interaction.options.getRole(name))
      .filter((role): role is Role => Boolean(role))
      .filter((role, index, all) => all.findIndex((r) => r.id === role.id) === index);
    const refused = roles.find((role) => !isSelfServiceRole(role, interaction.member));
    if (refused) {
      await fail(m.mt_role_unusable({ role: `<@&${refused.id}>` }, { locale }));
      return;
    }
    panel = rolesPanel(roles, locale);
  } else if (sub === SUB.duty) {
    panel = dutyPanel(locale);
  } else {
    panel = commandsPanel(locale);
  }

  const target = interaction.options.getChannel('channel', false, [ChannelType.GuildText]) ?? interaction.channel;
  if (!target?.isSendable()) {
    await fail(m.mt_panel_post_failed({ channel: `<#${interaction.channelId}>` }, { locale }));
    return;
  }
  try {
    await target.send({ components: [panel], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  } catch (error) {
    await fail(publicErrorMessage(error, m.mt_panel_post_failed({ channel: `<#${target.id}>` }, { locale })));
    return;
  }
  await interaction.reply({ embeds: [successEmbed(m.mt_panel_posted({ channel: `<#${target.id}>` }, { locale }))], flags: [MessageFlags.Ephemeral] });
}

/** Bouton `modtools:role:<id>` : prend ou retire le rôle. Le rôle est revérifié au clic. */
export async function handleRolePanelButton(interaction: ButtonInteraction<'cached'>, roleId: string): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  const fail = (description: string) =>
    interaction.reply({ embeds: [errorEmbed(m.mt_error_title({}, { locale }), description)], flags: [MessageFlags.Ephemeral] });

  const role = interaction.guild.roles.cache.get(roleId);
  if (!role) {
    await fail(m.mt_panel_role_gone({}, { locale }));
    return;
  }
  // Ses permissions ont pu changer depuis la pose du panneau.
  if (!isSelfServiceRole(role)) {
    await fail(m.mt_role_unusable({ role: `<@&${role.id}>` }, { locale }));
    return;
  }
  const has = interaction.member.roles.cache.has(role.id);
  try {
    if (has) await interaction.member.roles.remove(role, 'Kotbo : panneau de rôles du staff');
    else await interaction.member.roles.add(role, 'Kotbo : panneau de rôles du staff');
  } catch (error) {
    await fail(publicErrorMessage(error, m.mt_duty_failed({}, { locale })));
    return;
  }
  const message = has
    ? m.mt_panel_role_removed({ role: `<@&${role.id}>` }, { locale })
    : m.mt_panel_role_added({ role: `<@&${role.id}>` }, { locale });
  await interaction.reply({ embeds: [successEmbed(message)], flags: [MessageFlags.Ephemeral] });
}

export const staffPanelCommand = { data, execute } satisfies SlashCommandDefinition;
