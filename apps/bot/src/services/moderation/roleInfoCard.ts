/**
 * `/role info` : fiche d'un rôle. Tout le monde voit ses permissions
 * dangereuses, y compris celles que lui donnent des salons ; les modérateurs
 * voient en plus les réglages Kotbo qui l'utilisent et les alertes.
 */
import { MessageFlags, PermissionFlagsBits, type ChatInputCommandInteraction, type EmbedBuilder, type Guild, type Role, type User } from 'discord.js';
import { baseEmbed, COLORS, errorEmbed } from '../../utils/embeds.js';
import { getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';
import { dangerousIn, dangerousLabel, type DangerousPermission } from '../../services/moderation/dangerousPermissions.js';
import { roleBlockReasons, type HierarchyReason } from '../../services/moderation/roleHierarchyService.js';
import { findKotboReferences, type KotboReference } from '../../services/moderation/kotboReferencesService.js';
import { joinWithin } from '../../commands/utility/info.js';
import * as m from '../../lib/paraglide/messages.js';

const FIELD_MAX = 1024;
const timestamp = (ms: number) => `<t:${Math.floor(ms / 1000)}:D>`;

export function formatDangerous(perms: DangerousPermission[], locale: BotLocale): string {
  return perms.map((p) => (p.critical ? `**${dangerousLabel(p, locale)}**` : dangerousLabel(p, locale))).join(', ');
}

export function reasonLabel(reason: HierarchyReason, locale: BotLocale): string {
  const labels: Record<HierarchyReason, () => string> = {
    above_bot: () => m.fi_reason_above_bot({}, { locale }),
    bot_top_role: () => m.fi_reason_bot_top_role({}, { locale }),
    bot_managed: () => m.fi_reason_bot_managed({}, { locale }),
    booster: () => m.fi_reason_booster({}, { locale }),
    integration: () => m.fi_reason_integration({}, { locale }),
  };
  return labels[reason]();
}

export function formatReferences(refs: KotboReference[], locale: BotLocale): string {
  const more = (count: number) => m.c6_info_and_more({ count }, { locale });
  return refs.length
    ? joinWithin(refs.map((r) => `• **${r.source}** : ${r.field}`), '\n', FIELD_MAX, more)
    : m.fi_kotbo_refs_none({}, { locale });
}

export async function executeRoleInfo(interaction: ChatInputCommandInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.inCachedGuild()) {
    await interaction.reply({ embeds: [errorEmbed(m.fi_error_title({}, { locale }), m.fi_guild_only({}, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }
  const guild = interaction.guild;
  const role = guild.roles.cache.get(interaction.options.getRole('role', true).id);
  if (!role) {
    await interaction.reply({ embeds: [errorEmbed(m.fi_error_title({}, { locale }), m.fi_role_not_found({}, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }
  const isMod = interaction.memberPermissions.has(PermissionFlagsBits.ManageRoles);
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const embed = await buildRoleInfoEmbed(guild, role, interaction.user, locale, isMod);
  await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
}

/** Fiche d'un rôle, partagée par `/role info` et le bouton « Rôle » des journaux. */
export async function buildRoleInfoEmbed(guild: Guild, role: Role, user: User, locale: BotLocale, isMod: boolean): Promise<EmbedBuilder> {
  const more = (count: number) => m.c6_info_and_more({ count }, { locale });
  const yesNo = (value: boolean) => (value ? m.fi_yes({}, { locale }) : m.fi_no({}, { locale }));
  const me = guild.members.me;
  const reasons = me ? roleBlockReasons(role, me.roles.highest) : [];
  const managedReason = reasons.find((r) => r !== 'above_bot' && r !== 'bot_top_role');

  const summary = [
    m.fi_role_summary({ id: role.id, color: role.hexColor, position: role.position, total: guild.roles.cache.size - 1 }, { locale }),
    guild.members.cache.size >= guild.memberCount ? m.fi_role_members({ count: role.members.size }, { locale }) : null,
    m.fi_role_created({ date: timestamp(role.createdTimestamp) }, { locale }),
    m.fi_role_flags({ hoist: yesNo(role.hoist), mentionable: yesNo(role.mentionable) }, { locale }),
    managedReason ? m.fi_role_managed({ reason: reasonLabel(managedReason, locale) }, { locale }) : null,
  ].filter(Boolean).join('\n');

  const own = dangerousIn(role.permissions);
  // Une surcharge de salon prime sur le rôle : elle peut donner ce que le rôle n'a pas.
  const viaChannels: string[] = [];
  for (const channel of guild.channels.cache.values()) {
    if (!('permissionOverwrites' in channel)) continue;
    const overwrite = channel.permissionOverwrites.cache.get(role.id);
    if (!overwrite) continue;
    const granted = dangerousIn(overwrite.allow);
    if (granted.length) viaChannels.push(`${channel} : ${formatDangerous(granted, locale)}`);
  }

  const embed = baseEmbed(role.color || COLORS.info, { user })
    .setTitle(`@${role.name}`)
    .setDescription(summary)
    .addFields(
      { name: m.fi_role_dangerous_title({}, { locale }), value: own.length ? formatDangerous(own, locale) : m.fi_none({}, { locale }) },
      { name: m.fi_role_channels_title({}, { locale }), value: viaChannels.length ? joinWithin(viaChannels, '\n', FIELD_MAX, more) : m.fi_role_channels_none({}, { locale }) },
    );
  const icon = role.iconURL({ size: 128 });
  if (icon) embed.setThumbnail(icon);

  if (isMod) {
    const refs = await findKotboReferences(guild.id, 'role', role.id, locale);
    const alerts: string[] = [];
    if (reasons.includes('above_bot')) alerts.push(m.fi_alert_above_bot({ botRole: `${me?.roles.highest}` }, { locale }));
    if (reasons.includes('bot_top_role')) alerts.push(m.fi_alert_bot_top({}, { locale }));
    if (role.mentionable) {
      alerts.push(own.some((p) => p.critical) ? m.fi_alert_mentionable_dangerous({}, { locale }) : m.fi_alert_mentionable({}, { locale }));
    }
    embed.addFields(
      { name: m.fi_kotbo_refs_title({}, { locale }), value: formatReferences(refs, locale) },
      { name: m.fi_alerts_title({}, { locale }), value: alerts.length ? alerts.map((a) => `⚠️ ${a}`).join('\n') : m.fi_alerts_none({}, { locale }) },
    );
  }

  return embed;
}
