/**
 * `/duty` (`/service`) : se déclarer en service ou hors service. Le rôle « En
 * service » (`Guild.onDutyRoleId`) signale aux membres et au staff qui est
 * disponible pour modérer. Aussi piloté par le panneau de service.
 */
import type { SlashCommandDefinition } from '../../commands.js';
import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type Role,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { cache, getCachedGuild } from '../../utils/cache.js';
import { errorEmbed, infoEmbed, successEmbed } from '../../utils/embeds.js';
import { getCommandMetadata, getEffectiveLocale, localized, type BotLocale } from '../../utils/i18n.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import * as m from '../../lib/paraglide/messages.js';

const data = localized(new SlashCommandBuilder(), 'mt_duty')
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addSubcommand((sub) => localized(sub, 'mt_duty_start'))
  .addSubcommand((sub) => localized(sub, 'mt_duty_end'))
  .addSubcommand((sub) => localized(sub, 'mt_duty_list'))
  .addSubcommand((sub) =>
    localized(sub, 'mt_duty_role').addRoleOption((opt) => localized(opt, 'mt_duty_opt_role').setRequired(true)),
  );

const SUB = {
  start: getCommandMetadata('mt_duty_start').name,
  end: getCommandMetadata('mt_duty_end').name,
  list: getCommandMetadata('mt_duty_list').name,
  role: getCommandMetadata('mt_duty_role').name,
};

/** Permissions qu'un rôle distribué en libre-service ne doit jamais porter. */
const SENSITIVE_PERMISSIONS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MentionEveryone,
];

/**
 * Un rôle qu'un clic suffit à prendre : sous le rôle de Kotbo, sous celui de
 * l'administrateur qui le configure, non géré par une intégration et sans
 * permission de modération (sinon le panneau deviendrait une escalade).
 */
export function isSelfServiceRole(role: Role, configuredBy?: GuildMember): boolean {
  if (role.managed || role.id === role.guild.id || !role.editable) return false;
  if (SENSITIVE_PERMISSIONS.some((perm) => role.permissions.has(perm))) return false;
  if (configuredBy && configuredBy.id !== role.guild.ownerId && role.comparePositionTo(configuredBy.roles.highest) >= 0) return false;
  return true;
}

/** Staff au sens de Kotbo : annuaire du staff (non suspendu), rôle modérateur ou permission de modérer. */
export async function isStaffMember(member: GuildMember): Promise<boolean> {
  if (member.permissions.has(PermissionFlagsBits.ModerateMembers)) return true;
  const config = await getCachedGuild(member.guild.id);
  if (config?.moderatorRoleId && member.roles.cache.has(config.moderatorRoleId)) return true;
  const staff = await prisma.staffMember.findUnique({
    where: { guildId_userId: { guildId: member.guild.id, userId: member.id } },
    select: { suspendedAt: true },
  });
  return Boolean(staff && !staff.suspendedAt);
}

/** Pose ou retire le rôle « En service ». Renvoie le message à afficher. */
export async function setOnDuty(member: GuildMember, onDuty: boolean, locale: BotLocale): Promise<{ ok: boolean; message: string }> {
  const config = await getCachedGuild(member.guild.id);
  const role = config?.onDutyRoleId ? member.guild.roles.cache.get(config.onDutyRoleId) : undefined;
  if (!role) return { ok: false, message: m.mt_duty_no_role({}, { locale }) };
  if (!(await isStaffMember(member))) return { ok: false, message: m.mt_duty_not_staff({}, { locale }) };
  if (!isSelfServiceRole(role)) return { ok: false, message: m.mt_role_unusable({ role: `<@&${role.id}>` }, { locale }) };

  const has = member.roles.cache.has(role.id);
  if (onDuty && has) return { ok: true, message: m.mt_duty_already_on({}, { locale }) };
  if (!onDuty && !has) return { ok: true, message: m.mt_duty_already_off({}, { locale }) };
  try {
    if (onDuty) await member.roles.add(role, 'Kotbo : en service');
    else await member.roles.remove(role, 'Kotbo : hors service');
  } catch (error) {
    return { ok: false, message: publicErrorMessage(error, m.mt_duty_failed({}, { locale })) };
  }
  return { ok: true, message: onDuty ? m.mt_duty_on({}, { locale }) : m.mt_duty_off({}, { locale }) };
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const locale = await getEffectiveLocale(interaction);
  const sub = interaction.options.getSubcommand();
  const title = m.mt_error_title({}, { locale });

  if (sub === SUB.role) {
    if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ embeds: [errorEmbed(title, m.mt_admin_only({}, { locale }))], flags: [MessageFlags.Ephemeral] });
      return;
    }
    const role = interaction.options.getRole('role', true);
    if (!isSelfServiceRole(role, interaction.member)) {
      await interaction.reply({ embeds: [errorEmbed(title, m.mt_role_unusable({ role: `<@&${role.id}>` }, { locale }))], flags: [MessageFlags.Ephemeral] });
      return;
    }
    await prisma.guild.upsert({ where: { id: interaction.guildId }, update: { onDutyRoleId: role.id }, create: { id: interaction.guildId, onDutyRoleId: role.id } });
    await cache.invalidateGuild(interaction.guildId);
    await interaction.reply({ embeds: [successEmbed(m.mt_duty_role_set({ role: `<@&${role.id}>` }, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }

  if (sub === SUB.list) {
    const config = await getCachedGuild(interaction.guildId);
    const role = config?.onDutyRoleId ? interaction.guild.roles.cache.get(config.onDutyRoleId) : undefined;
    if (!role) {
      await interaction.reply({ embeds: [errorEmbed(title, m.mt_duty_no_role({}, { locale }))], flags: [MessageFlags.Ephemeral] });
      return;
    }
    const members = [...role.members.values()];
    const body = members.length > 0
      ? members.slice(0, 40).map((member) => `<@${member.id}>`).join(' · ')
      : m.mt_duty_list_empty({}, { locale });
    await interaction.reply({
      embeds: [infoEmbed(m.mt_duty_list_title({ count: String(members.length) }, { locale }), body)],
      flags: [MessageFlags.Ephemeral],
      allowedMentions: { parse: [] },
    });
    return;
  }

  const result = await setOnDuty(interaction.member, sub === SUB.start, locale);
  await interaction.reply({
    embeds: [result.ok ? successEmbed(result.message) : errorEmbed(title, result.message)],
    flags: [MessageFlags.Ephemeral],
  });
}

/** Boutons `modtools:duty:on|off` du panneau de service. */
export async function handleDutyButton(interaction: ButtonInteraction<'cached'>, onDuty: boolean): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  const result = await setOnDuty(interaction.member, onDuty, locale);
  await interaction.reply({
    embeds: [result.ok ? successEmbed(result.message) : errorEmbed(m.mt_error_title({}, { locale }), result.message)],
    flags: [MessageFlags.Ephemeral],
  });
}

export const dutyCommand = { data, execute } satisfies SlashCommandDefinition;
