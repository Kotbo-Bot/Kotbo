import type { SlashCommandDefinition } from '../../commands.js';
import {
  ChannelType,
  EmbedBuilder,
  GuildMember,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { COLORS } from '../../utils/embeds.js';
import { getInviteLeaderboard, getUserInviteStats } from '../../services/analytics/inviteService.js';
import {
  createAdvancedInvite,
  getInviteOverview,
  parseUserIdList,
  renderSparkline,
} from '../../services/moderation/inviteControlService.js';
import prisma from '../../utils/db.js';
import { getEffectiveLocale, getCommandMetadata, getLocale, localized, localizedChoice, type BotLocale } from '../../utils/i18n.js';
import { parseDurationToMs } from '../../utils/sanctionDuration.js';
import { LocalizedError } from '../../utils/userFacingError.js';
import { localizedErrorMessage } from '../../utils/publicError.js';
import * as m from '../../lib/paraglide/messages.js';

const meta = getCommandMetadata('b5_invites');
const MAX_FILE_BYTES = 1_000_000;

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addSubcommand(sub =>
    sub
      .setName('stats')
      .setDescription(m.b5_invites_stats_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.b5_invites_stats_desc({}, { locale: 'fr' }) })
      .addUserOption(option =>
        option.setName('membre').setDescription(m.b5_invites_opt_member({}, { locale: 'en' })).setDescriptionLocalizations({ fr: m.b5_invites_opt_member({}, { locale: 'fr' }) }).setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('leaderboard')
      .setDescription(m.b5_invites_leaderboard_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.b5_invites_leaderboard_desc({}, { locale: 'fr' }) })
      .addBooleanOption(option =>
        option
          .setName('sans_suspectes')
          .setDescription(m.b5_invites_opt_genuine({}, { locale: 'en' }))
          .setDescriptionLocalizations({ fr: m.b5_invites_opt_genuine({}, { locale: 'fr' }) }))
  )
  .addSubcommand(sub =>
    localized(sub, 'b5_invites_create')
      .addStringOption(o => localized(o, 'b5_invites_opt_expires').setAutocomplete(true))
      .addIntegerOption(o => localized(o, 'b5_invites_opt_max_uses').setMinValue(0).setMaxValue(100).setAutocomplete(true))
      .addChannelOption(o => localized(o, 'b5_invites_opt_channel')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildStageVoice, ChannelType.GuildForum))
      .addBooleanOption(o => localized(o, 'b5_invites_opt_temporary'))
      .addRoleOption(o => localized(o, 'b5_invites_opt_role'))
      .addRoleOption(o => localized(o, 'b5_invites_opt_role2'))
      .addRoleOption(o => localized(o, 'b5_invites_opt_role3'))
      .addStringOption(o => localized(o, 'b5_invites_opt_users').setMaxLength(4000))
      .addAttachmentOption(o => localized(o, 'b5_invites_opt_users_file'))
  )
  .addSubcommand(sub =>
    localized(sub, 'b5_invites_info')
      .addStringOption(o => localized(o, 'b5_invites_opt_code').setRequired(true).setMaxLength(100))
  )
  .addSubcommand(sub =>
    localized(sub, 'b5_invites_overview')
      .addStringOption(o => localized(o, 'b5_invites_opt_sort')
        .addChoices(localizedChoice('b5_invites_sort_invited', 'invited'), localizedChoice('b5_invites_sort_created', 'created')))
  );

/** Secondes d'expiration ; `null` si illisible. Vide = 24 h, comme Discord. */
function parseExpires(raw: string | null): number | null {
  const value = raw?.trim().toLowerCase();
  if (!value) return 86400;
  if (['0', 'never', 'jamais'].includes(value)) return 0;
  const ms = parseDurationToMs(value);
  return ms === null ? null : Math.round(ms / 1000);
}

function canManageGuild(interaction: ChatInputCommandInteraction): boolean {
  return !!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
}

const timestamp = (ms: number | null, locale: BotLocale) => ms ? `<t:${Math.floor(ms / 1000)}:R>` : m.inv_never({}, { locale });

async function handleCreate(interaction: ChatInputCommandInteraction, locale: BotLocale): Promise<void> {
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const guild = interaction.guild;
  if (!guild || !canManageGuild(interaction)) {
    await interaction.editReply({ content: m.inv_err_manage_guild({}, { locale }) });
    return;
  }

  try {
    const maxAgeSec = parseExpires(interaction.options.getString('expires'));
    if (maxAgeSec === null) throw new LocalizedError((l) => m.inv_err_duration({}, { locale: l }));

    let idsText = interaction.options.getString('users') ?? '';
    const file = interaction.options.getAttachment('users_file');
    if (file) {
      if (file.size > MAX_FILE_BYTES || (file.contentType && !file.contentType.startsWith('text/'))) {
        throw new LocalizedError((l) => m.inv_err_file({}, { locale: l }));
      }
      const response = await fetch(file.url).catch(() => null);
      const text = response?.ok ? (await response.text()).trim() : '';
      // Fichier joint mais illisible ou vide : sans liste, l'invitation serait ouverte à tous.
      if (!text) throw new LocalizedError((l) => m.inv_err_file_unreadable({}, { locale: l }));
      idsText += `\n${text}`;
    }

    const roleIds = ['role', 'role2', 'role3']
      .map((name) => interaction.options.getRole(name)?.id)
      .filter((id): id is string => !!id);
    const actor = interaction.member instanceof GuildMember
      ? interaction.member
      : await guild.members.fetch(interaction.user.id).catch(() => null);

    const maxUses = interaction.options.getInteger('max_uses') ?? 0;
    const temporary = interaction.options.getBoolean('temporary') ?? false;
    const allowedUserIds = parseUserIdList(idsText);
    const invite = await createAdvancedInvite(guild, {
      channelId: interaction.options.getChannel('channel')?.id ?? null,
      maxAgeSec,
      maxUses,
      temporary,
      roleIds,
      allowedUserIds,
      actor,
      reason: `[Kotbo] /invites create par ${interaction.user.tag}`,
    });

    const embed = new EmbedBuilder()
      .setColor(COLORS.success)
      .setTitle(m.inv_created_title({}, { locale }))
      .addFields(
        { name: m.inv_field_link({}, { locale }), value: invite.url, inline: false },
        { name: m.inv_field_expires({}, { locale }), value: timestamp(invite.expiresAt?.getTime() ?? null, locale), inline: true },
        { name: m.inv_field_uses({}, { locale }), value: maxUses === 0 ? m.inv_unlimited({}, { locale }) : String(maxUses), inline: true },
        { name: m.inv_field_temporary({}, { locale }), value: temporary ? m.inv_yes({}, { locale }) : m.inv_no({}, { locale }), inline: true },
      );
    if (roleIds.length > 0) embed.addFields({ name: m.inv_field_roles({}, { locale }), value: roleIds.map((id) => `<@&${id}>`).join(' ') });
    if (allowedUserIds.length > 0) embed.addFields({ name: m.inv_field_allowed({}, { locale }), value: m.inv_allowed_count({ n: allowedUserIds.length }, { locale }) });
    await interaction.editReply({ embeds: [embed] });
  } catch (err) {
    await interaction.editReply({ content: localizedErrorMessage(err, locale, m.inv_err_create({}, { locale }), 'Invites') });
  }
}

async function handleInfo(interaction: ChatInputCommandInteraction, locale: BotLocale): Promise<void> {
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const code = interaction.options.getString('code', true).trim().replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/^.*\//, '');
  const invite = /^[\w-]{2,32}$/.test(code) ? await interaction.client.fetchInvite(code).catch(() => null) : null;
  if (!invite) {
    await interaction.editReply({ content: m.inv_err_not_found({}, { locale }) });
    return;
  }

  const unknown = m.inv_unknown({}, { locale });
  const embed = new EmbedBuilder()
    .setColor(COLORS.info)
    .setTitle(m.inv_info_title({ code: invite.code }, { locale }))
    .setURL(invite.url)
    .addFields(
      { name: m.inv_field_server({}, { locale }), value: invite.guild ? `${invite.guild.name} (\`${invite.guild.id}\`)` : unknown, inline: false },
      { name: m.inv_field_channel({}, { locale }), value: invite.channel && 'name' in invite.channel ? `#${invite.channel.name}` : unknown, inline: true },
      { name: m.inv_field_creator({}, { locale }), value: invite.inviter ? `${invite.inviter.tag} (\`${invite.inviter.id}\`)` : unknown, inline: true },
      { name: m.inv_field_expires({}, { locale }), value: timestamp(invite.expiresTimestamp, locale), inline: true },
    );
  if (invite.memberCount) {
    embed.addFields({ name: m.inv_field_members({}, { locale }), value: m.inv_members_value({ total: invite.memberCount, online: invite.presenceCount ?? 0 }, { locale }), inline: true });
  }
  if (invite.guild?.icon) embed.setThumbnail(invite.guild.iconURL());

  // Usages et règles Kotbo : seulement pour une invitation de ce serveur.
  if (interaction.guild && invite.guild?.id === interaction.guild.id) {
    const [live, rules] = await Promise.all([
      interaction.guild.invites.fetch({ code: invite.code, cache: false }).catch(() => null),
      prisma.guildInvite.findUnique({ where: { code: invite.code }, select: { joinRoleIds: true, allowedUserIds: true } }),
    ]);
    if (live) {
      const max = live.maxUses ? String(live.maxUses) : '∞';
      embed.addFields(
        { name: m.inv_field_uses({}, { locale }), value: `${live.uses ?? 0} / ${max}`, inline: true },
        { name: m.inv_field_temporary({}, { locale }), value: live.temporary ? m.inv_yes({}, { locale }) : m.inv_no({}, { locale }), inline: true },
      );
    }
    if (rules?.joinRoleIds.length) embed.addFields({ name: m.inv_field_roles({}, { locale }), value: rules.joinRoleIds.map((id) => `<@&${id}>`).join(' ') });
    if (rules?.allowedUserIds.length) embed.addFields({ name: m.inv_field_allowed({}, { locale }), value: m.inv_allowed_count({ n: rules.allowedUserIds.length }, { locale }) });
  }
  await interaction.editReply({ embeds: [embed] });
}

async function handleOverview(interaction: ChatInputCommandInteraction, locale: BotLocale): Promise<void> {
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const guild = interaction.guild;
  if (!guild || !canManageGuild(interaction)) {
    await interaction.editReply({ content: m.inv_err_manage_guild({}, { locale }) });
    return;
  }

  try {
    const overview = await getInviteOverview(guild);
    const percent = overview.count > 0 ? Math.round((overview.inactive / overview.count) * 100) : 0;
    const empty = m.inv_overview_empty({}, { locale });
    const invites = overview.topInvites.map((i) => {
      const line = m.inv_overview_invite_line({ code: i.code, uses: i.uses }, { locale });
      return i.isVanity ? `${m.inv_overview_vanity({}, { locale })} · ${line}` : line;
    });
    const sort = interaction.options.getString('sort') === 'created' ? 'created' : 'invited';
    const creators = (sort === 'created' ? overview.topByCreated : overview.topByInvited)
      .map((c) => m.inv_overview_creator_line({ user: c.userId, invited: c.invited, created: c.created }, { locale }));

    const embed = new EmbedBuilder()
      .setColor(COLORS.info)
      .setTitle(m.inv_overview_title({}, { locale }))
      .setDescription([
        m.inv_overview_count({ count: overview.count, limit: overview.limit }, { locale }),
        m.inv_overview_inactive({ percent, count: overview.inactive }, { locale }),
        overview.autoLimit
          ? m.inv_overview_autolimit({ limit: overview.autoLimit }, { locale })
          : m.inv_overview_autolimit_off({}, { locale }),
      ].join('\n'))
      .addFields(
        { name: m.inv_overview_top_invites({}, { locale }), value: invites.join('\n') || empty },
        { name: m.inv_overview_top_creators({}, { locale }), value: creators.join('\n') || empty },
        {
          name: m.inv_overview_chart({ days: overview.daily.length }, { locale }),
          value: `\`${renderSparkline(overview.daily.map((d) => d.created))}\`\n${m.inv_overview_chart_value({
            created: overview.daily.reduce((n, d) => n + d.created, 0),
            deleted: overview.daily.reduce((n, d) => n + d.deleted, 0),
          }, { locale })}`,
        },
      );
    await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (err) {
    await interaction.editReply({ content: localizedErrorMessage(err, locale, m.inv_err_overview({}, { locale }), 'Invites') });
  }
}

async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const focused = interaction.options.getFocused(true);
  const locale = getLocale(interaction);
  const typed = String(focused.value).trim();

  if (focused.name === 'expires') {
    const presets: Array<[string, string]> = [
      ['30m', m.inv_ac_minutes({ n: 30 }, { locale })],
      ['1h', m.inv_ac_hours({ n: 1 }, { locale })],
      ['6h', m.inv_ac_hours({ n: 6 }, { locale })],
      ['12h', m.inv_ac_hours({ n: 12 }, { locale })],
      ['1d', m.inv_ac_days({ n: 1 }, { locale })],
      ['7d', m.inv_ac_days({ n: 7 }, { locale })],
      ['never', m.inv_ac_never({}, { locale })],
    ];
    const choices = presets.map(([value, name]) => ({ name, value }));
    // Valeur libre : proposée telle quelle en tête.
    if (typed && !presets.some(([value]) => value === typed)) choices.unshift({ name: typed.slice(0, 100), value: typed.slice(0, 100) });
    await interaction.respond(choices);
    return;
  }

  if (focused.name === 'max_uses') {
    await interaction.respond([0, 1, 5, 10, 25, 50, 100].map((n) => ({
      name: n === 0 ? m.inv_ac_unlimited({}, { locale }) : m.inv_ac_uses({ n }, { locale }),
      value: n,
    })));
    return;
  }
  await interaction.respond([]);
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const guildId = interaction.guildId;
  const subcommand = interaction.options.getSubcommand();
  const locale = await getEffectiveLocale(interaction);

  if (!guildId) {
    await interaction.reply({
      content: m.b5_guild_only({}, { locale }),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  if (subcommand === 'create') return handleCreate(interaction, locale);
  if (subcommand === 'info') return handleInfo(interaction, locale);
  if (subcommand === 'overview') return handleOverview(interaction, locale);

  await interaction.deferReply();

  if (subcommand === 'stats') {
    const targetUser = interaction.options.getUser('membre') ?? interaction.user;
    const stats = await getUserInviteStats(guildId, targetUser.id);

    if (!stats || stats.totalJoined === 0) {
      await interaction.editReply({
        content: targetUser.id === interaction.user.id
          ? m.b5_invites_none_self({}, { locale })
          : m.b5_invites_none_other({ user: targetUser.username }, { locale }),
      });
      return;
    }

    const retentionRate = stats.totalJoined > 0 ? Math.round((stats.totalStayed / stats.totalJoined) * 100) : 0;

    const embed = new EmbedBuilder()
      .setColor(COLORS.info)
      .setTitle(m.b5_invites_title({ user: targetUser.username }, { locale }))
      .setThumbnail(targetUser.displayAvatarURL())
      .addFields(
        { name: m.b5_invites_field_total({}, { locale }), value: String(stats.totalJoined), inline: true },
        { name: m.b5_invites_field_active({}, { locale }), value: String(stats.totalStayed), inline: true },
        { name: m.b5_invites_field_lost({}, { locale }), value: String(stats.totalLeft), inline: true },
        { name: m.b5_invites_field_retention({}, { locale }), value: `${retentionRate}%`, inline: false }
      )
      .setFooter({ text: m.b5_invites_footer({ user: interaction.user.username }, { locale }) })
      .setTimestamp();

    // Ajouter les 5 dernières invitations
    const recentInvites = await prisma.memberInvite.findMany({
      where: { guildId, inviterId: targetUser.id },
      orderBy: { joinedAt: 'desc' },
      take: 5,
    });

    if (recentInvites.length > 0) {
      const list = recentInvites.map(inv => {
        const date = `<t:${Math.floor(inv.joinedAt.getTime() / 1000)}:d>`;
        const status = inv.leftAt ? m.b5_invites_status_left({}, { locale }) : m.b5_invites_status_present({}, { locale });
        return `• <@${inv.userId}> (${date}) - ${status}`;
      }).join('\n');

      embed.addFields({ name: m.b5_invites_field_recent({}, { locale }), value: list, inline: false });
    }

    await interaction.editReply({ embeds: [embed] });
  } else if (subcommand === 'leaderboard') {
    const leaderboard = await getInviteLeaderboard(guildId, 10, interaction.options.getBoolean('sans_suspectes') ?? false);

    if (leaderboard.length === 0) {
      await interaction.editReply({
        content: m.b5_invites_leaderboard_empty({}, { locale }),
      });
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(COLORS.info)
      .setTitle(m.b5_invites_leaderboard_title({}, { locale }))
      .setDescription(m.b5_invites_leaderboard_intro({}, { locale }))
      .setTimestamp();

    const list = leaderboard.map((s, i) => {
      const rank = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
      return m.b5_invites_leaderboard_line({ rank, tag: s.inviterTag, stayed: s.totalStayed, joined: s.totalJoined, left: s.totalLeft }, { locale });
    }).join('\n');

    embed.addFields({ name: m.b5_invites_top10({}, { locale }), value: list });

    await interaction.editReply({ embeds: [embed] });
  }
}

export const invitesCommand = { data, execute, autocomplete } satisfies SlashCommandDefinition;
