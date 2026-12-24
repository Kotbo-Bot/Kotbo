/**
 * `/channel info` : qui voit le salon, ses surcharges de permissions (les
 * dangereuses en gras), l'alerte @everyone et les modules Kotbo qui s'en servent.
 */
import {
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
  type Guild,
  type GuildBasedChannel,
  type ThreadChannel,
  type User,
} from 'discord.js';

type NonThreadChannel = Exclude<GuildBasedChannel, ThreadChannel>;
import { baseEmbed, COLORS, errorEmbed } from '../../utils/embeds.js';
import { getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';
import { DANGEROUS_PERMISSIONS, dangerousIn } from '../../services/moderation/dangerousPermissions.js';
import { findKotboReferences } from '../../services/moderation/kotboReferencesService.js';
import { joinWithin } from '../../commands/utility/info.js';
import { formatDangerous, formatReferences } from './roleInfoCard.js';
import * as m from '../../lib/paraglide/messages.js';

const FIELD_MAX = 1024;
const DANGEROUS_BITS = DANGEROUS_PERMISSIONS.reduce((bits, p) => bits | p.flag, 0n);

/** Permissions d'une surcharge : les dangereuses d'abord et lisibles, les autres sous leur nom Discord. */
export function formatPermissionSet(bits: bigint, locale: BotLocale): string {
  const dangerous = formatDangerous(dangerousIn(new PermissionsBitField(bits)), locale);
  const others = new PermissionsBitField(bits & ~DANGEROUS_BITS).toArray().map((name) => `\`${name}\``).join(', ');
  return [dangerous, others].filter(Boolean).join(', ');
}

export async function executeChannelInfo(interaction: ChatInputCommandInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.inCachedGuild()) {
    await interaction.reply({ embeds: [errorEmbed(m.fi_error_title({}, { locale }), m.fi_guild_only({}, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }
  const guild = interaction.guild;
  const channel = guild.channels.cache.get(interaction.options.getChannel('channel')?.id ?? interaction.channelId);
  if (!channel) {
    await interaction.reply({ embeds: [errorEmbed(m.fi_error_title({}, { locale }), m.fi_channel_not_found({}, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }
  if (channel.isThread()) {
    await interaction.reply({ embeds: [errorEmbed(m.fi_error_title({}, { locale }), m.fi_channel_thread({ parent: `${channel.parent ?? '#?'}` }, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const embed = await buildChannelInfoEmbed(guild, channel, interaction.user, locale);
  await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
}

/** Fiche d'un salon (hors fil), partagée par `/channel info` et le bouton « Salon » des journaux. */
export async function buildChannelInfoEmbed(guild: Guild, channel: NonThreadChannel, user: User, locale: BotLocale): Promise<EmbedBuilder> {
  const more = (count: number) => m.c6_info_and_more({ count }, { locale });
  const everyone = guild.roles.everyone;
  const view = PermissionFlagsBits.ViewChannel;

  const summary = [
    m.fi_channel_summary({ id: channel.id, category: channel.parent ? `${channel.parent}` : m.fi_channel_no_category({}, { locale }) }, { locale }),
    m.fi_role_created({ date: `<t:${Math.floor(channel.createdTimestamp / 1000)}:D>` }, { locale }),
    channel.parent ? m.fi_channel_synced({ synced: channel.permissionsLocked ? m.fi_yes({}, { locale }) : m.fi_no({}, { locale }) }, { locale }) : null,
  ].filter(Boolean).join('\n');

  // Qui voit : @everyone, sinon les rôles qui y ont accès (surcharges comprises).
  let viewers: string;
  if (channel.permissionsFor(everyone).has(view)) {
    viewers = m.fi_channel_viewers_everyone({}, { locale });
  } else {
    const roles = guild.roles.cache
      .filter((role) => role.id !== everyone.id && channel.permissionsFor(role).has(view))
      .sort((a, b) => b.position - a.position)
      .map((role) => role.toString());
    viewers = roles.length
      ? m.fi_channel_viewers_roles({ roles: joinWithin(roles, ', ', FIELD_MAX - 120, more) }, { locale })
      : m.fi_channel_viewers_none({}, { locale });
  }
  if (guild.members.cache.size >= guild.memberCount) {
    const count = guild.members.cache.filter((member) => channel.permissionsFor(member).has(view)).size;
    viewers += `\n${m.fi_channel_viewers_count({ count }, { locale })}`;
  }

  const overwrites = [...channel.permissionOverwrites.cache.values()]
    // Rôles du plus haut au plus bas, puis membres.
    .sort((a, b) => (a.type - b.type) || ((guild.roles.cache.get(b.id)?.position ?? 0) - (guild.roles.cache.get(a.id)?.position ?? 0)))
    .map((ow) => {
      const target = ow.type === OverwriteType.Role ? (ow.id === everyone.id ? '@everyone' : `<@&${ow.id}>`) : `<@${ow.id}>`;
      const parts = [
        ow.allow.bitfield ? `✅ ${formatPermissionSet(ow.allow.bitfield, locale)}` : null,
        ow.deny.bitfield ? `⛔ ${formatPermissionSet(ow.deny.bitfield, locale)}` : null,
      ].filter(Boolean).join(' · ');
      return `${target} : ${parts || '-'}`;
    });

  const refs = await findKotboReferences(guild.id, 'channel', channel.id, locale);
  const everyoneDangerous = dangerousIn(channel.permissionsFor(everyone));

  const embed = baseEmbed(everyoneDangerous.length ? COLORS.warning : COLORS.info, { user })
    .setTitle(`#${channel.name}`)
    .setDescription(summary)
    .addFields(
      { name: m.fi_channel_viewers_title({}, { locale }), value: viewers },
      { name: m.fi_channel_overrides_title({}, { locale }), value: overwrites.length ? joinWithin(overwrites, '\n', FIELD_MAX, more) : m.fi_channel_overrides_none({}, { locale }) },
      { name: m.fi_kotbo_refs_title({}, { locale }), value: formatReferences(refs, locale) },
    );
  if (everyoneDangerous.length) {
    embed.addFields({ name: m.fi_alerts_title({}, { locale }), value: `⚠️ ${m.fi_channel_alert_everyone({ perms: formatDangerous(everyoneDangerous, locale) }, { locale })}` });
  }

  return embed;
}
