import { boostMonths } from '@kotbo/contracts';
import type { SlashCommandDefinition } from '../../commands.js';
import { SlashCommandBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { getPublicProfileSnapshot } from '../../services/progression/profileService.js';
import { getStaffMember } from '../../services/staff/staffManagementService.js';
import { generateProfileCard } from '../../services/core/imageService.js';
import { getMemberBoostStats } from '../../services/analytics/boostService.js';
import { getGuildLevelCurve, getMemberRankData } from '../../services/progression/levelingService.js';
import { kotboContainer, truncate } from '../../utils/embeds.js';
import { E } from '../../utils/emojis.js';
import { actionRow, ContainerChild, mediaGallery, separator, v2Message } from '@arcscord/components';
import { getCommandMetadata, getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

const meta = getCommandMetadata('c5_profile');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addUserOption((option) =>
    option
      .setName('membre')
      .setDescription(m.c5_profile_opt_membre({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c5_profile_opt_membre({}, { locale: 'fr' }) })
      .setRequired(false),
  )
  .addStringOption((option) =>
    option
      .setName('style')
      .setDescription(m.c5_profile_opt_style({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c5_profile_opt_style({}, { locale: 'fr' }) })
      .setRequired(false)
      .addChoices(
        {
          name: m.c5_profile_choice_card({}, { locale: 'en' }),
          name_localizations: { fr: m.c5_profile_choice_card({}, { locale: 'fr' }) },
          value: 'card',
        },
        {
          name: m.c5_profile_choice_detail({}, { locale: 'en' }),
          name_localizations: { fr: m.c5_profile_choice_detail({}, { locale: 'fr' }) },
          value: 'detail',
        },
      ),
  );

const numTag = (locale: BotLocale) => (locale === 'fr' ? 'fr-FR' : 'en-GB');

function formatDate(date: Date | null | undefined, locale: BotLocale): string {
  if (!date) return '-';
  return date.toLocaleDateString(numTag(locale), { day: '2-digit', month: 'long', year: 'numeric' });
}

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return '0m';
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}j ${remainingHours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function formatEventType(eventType: string, locale: BotLocale): string {
  const key = eventType.toUpperCase();
  if (key.includes('QUIZ')) return 'Quiz';
  if (key.includes('TALK')) return 'Talk';
  if (key.includes('GAME')) return m.x1_profile_ev_game({}, { locale });
  return eventType;
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.reply({
      content: `${E.error} ${m.x1_profile_guild_only({}, { locale })}`,
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  await interaction.deferReply();

  const user = interaction.options.getUser('membre') ?? interaction.user;
  const style = interaction.options.getString('style') ?? 'card';
  let snapshot = await getPublicProfileSnapshot(user.id, guildId);

  if (!snapshot) {
    snapshot = {
      memberProfile: {
        id: `${guildId}:${user.id}`, guildId, userId: user.id,
        userTag: user.tag, username: user.username,
        globalName: user.globalName ?? null,
        displayName: user.globalName ?? user.username,
        avatarUrl: user.displayAvatarURL(), bannerUrl: null,
        accentColor: user.accentColor || null, locale: null,
        isBot: user.bot, bio: null, isProfilePrivate: false,
        accountCreatedAt: user.createdAt, guildJoinedAt: null, guildLeftAt: null,
        firstSeenAt: new Date(), lastSeenAt: new Date(),
        lastMessageAt: null, lastMessageChannelId: null,
        messageCount: 0, voiceSessionCount: 0, voiceTimeSeconds: 0,
        voiceLastChannelId: null, voiceLastJoinedAt: null, voiceLastLeftAt: null,
        rolesSnapshot: [], isSuspectedDC: false, moderatorNote: null,
        createdAt: new Date(), updatedAt: new Date(),
      },
      invite: null,
      eventParticipations: [],
    };
  }

  const requesterStaff = await getStaffMember(guildId, interaction.user.id);
  const canSeePrivate = interaction.user.id === user.id || !!requesterStaff;
  const profile = snapshot.memberProfile;
  const publicName = profile.displayName ?? profile.globalName ?? profile.username ?? user.username;
  const hasPrivateProfile = profile.isProfilePrivate && !canSeePrivate;

  // Le boost est public sur Discord : il reste visible même sur un profil privé.
  const boostingSince = interaction.guild?.members.cache.get(user.id)?.premiumSince
    ?? (await interaction.guild?.members.fetch(user.id).catch(() => null))?.premiumSince
    ?? null;
  const boosterLabel = boostingSince ? m.x1_profile_booster({duration: boostDurationLabel(boostingSince, locale)}, { locale }) : undefined;

  const dashboardUrl = process.env.DASHBOARD_URL || 'http://localhost:5173';
  const profileLink = `${dashboardUrl}/profile/${user.id}`;

  // Private profile
  if (hasPrivateProfile) {
    await interaction.editReply(v2Message(
      kotboContainer({
        color: 'warning',
        title: `${E.lock} ${m.x1_profile_private_title({name: publicName}, { locale })}`,
        titleThumbnail: { url: profile.avatarUrl ?? user.displayAvatarURL() },
        fields: [
          separator({ divider: true, spacing: 'small' }),
          m.x1_profile_private_desc({}, { locale }),
          `${E.arrow} ${m.x1_profile_private_fields({username: profile.username ?? user.username, arrow: E.arrow}, { locale })}`,
        ],
        footerOverwrite: `-# ${E.info} ${m.x1_profile_private_footer({}, { locale })}`,
      }),
    ));
    return;
  }

  // Le profil garde les identifiants des rôles, pas leurs noms.
  const roleNames = profile.rolesSnapshot
    .flatMap((id) => interaction.guild?.roles.cache.get(id) ?? [])
    .filter((role) => role.id !== guildId)
    .sort((a, b) => b.position - a.position)
    .map((role) => role.name);

  // Card mode (image)
  if (style === 'card') {
    let rankData: { level: number; xp: number; rank: number } | null = null;
    try {
      rankData = await getMemberRankData(guildId, user.id);
    } catch { /* leveling may be disabled */ }

    const imageBuffer = await generateProfileCard({
      displayName: publicName,
      username: profile.username ?? user.username,
      avatarUrl: profile.avatarUrl ?? user.displayAvatarURL(),
      bannerColor: profile.accentColor ? `#${profile.accentColor.toString(16).padStart(6, '0')}` : undefined,
      bio: profile.bio ?? undefined,
      messageCount: profile.messageCount,
      voiceTime: formatDuration(profile.voiceTimeSeconds),
      level: rankData?.level,
      xp: rankData?.xp,
      rank: rankData?.rank,
      joinedAt: formatDate(profile.guildJoinedAt, locale),
      roles: roleNames.slice(0, 10),
      booster: boosterLabel,
      curve: await getGuildLevelCurve(guildId),
      locale: await getEffectiveLocale(interaction),
    });

    const attachment = new AttachmentBuilder(imageBuffer, { name: 'profile.png' });

    await interaction.editReply({
      ...v2Message(
        kotboContainer({
          color: 'primary',
          fields: [
            mediaGallery({ items: [{ media: { url: 'attachment://profile.png' } }] }),
            actionRow(
              new ButtonBuilder().setLabel(m.x1_profile_btn_full({}, { locale })).setURL(profileLink).setStyle(ButtonStyle.Link)
            ),
          ],
        }),
      ),
      files: [attachment],
    });
    return;
  }

  // Detail mode (V2 text)
  const inviteText = snapshot.invite
    ? m.x1_profile_invite_code({inviter: snapshot.invite.inviterTag ?? snapshot.invite.inviterId ?? m.x1_profile_unknown({}, { locale }), code: snapshot.invite.inviteCode ?? '-'}, { locale })
    : m.x1_profile_no_invite({}, { locale });

  const roles = roleNames.length > 0
    ? truncate(roleNames.map(r => `\`${r}\``).join(' '), 900)
    : m.x1_profile_no_roles({}, { locale });

  const eventHistory = snapshot.eventParticipations.length > 0
    ? truncate(snapshot.eventParticipations.slice(0, 5).map((entry) =>
      `${E.arrow} ${formatDate(entry.createdAt, locale)} - ${formatEventType(entry.eventType, locale)} · ${entry.eventTitle}`
    ).join('\n'), 900)
    : m.x1_profile_no_events({}, { locale });

  const fields: ContainerChild[] = [
    profile.bio?.trim() || m.x1_profile_no_bio({}, { locale }),
    separator({ divider: true, spacing: 'small' }),
    [
      `**${E.stats}** ${m.x1_profile_overview({}, { locale })}`,
      `${E.dot} ${m.x1_profile_discord({id: profile.userId}, { locale })}`,
      `${E.dot} ${m.x1_profile_roles_count({n: roleNames.length}, { locale })}`,
    ].join('\n'),
    [
      `**${E.xp}** ${m.x1_profile_activity({}, { locale })}`,
      `${E.dot} ${m.x1_profile_messages({n: profile.messageCount.toLocaleString(numTag(locale))}, { locale })}`,
      `${E.dot} ${m.x1_profile_voice({value: formatDuration(profile.voiceTimeSeconds)}, { locale })}`,
    ].join('\n'),
    [
      `**${E.calendar}** ${m.x1_profile_arrival({}, { locale })}`,
      `${E.dot} ${m.x1_profile_server({value: formatDate(profile.guildJoinedAt, locale)}, { locale })}`,
      `${E.dot} ${m.x1_profile_account({value: formatDate(profile.accountCreatedAt, locale)}, { locale })}`,
      `${E.dot} ${m.x1_profile_last_seen({value: formatDate(profile.lastSeenAt, locale)}, { locale })}`,
      `${E.dot} ${inviteText}`,
    ].join('\n'),
    await boostSection(guildId, user.id, boostingSince, locale),
    separator({ divider: true, spacing: 'small' }),
    `**${E.shield}** ${m.x1_profile_roles({}, { locale })}\n${roles}`,
    `**${E.calendar}** ${m.x1_profile_events({}, { locale })}\n${eventHistory}`,
  ];

  if (profile.guildLeftAt) {
    fields.push(`${E.warning} ${m.x1_profile_left({value: formatDate(profile.guildLeftAt, locale)}, { locale })}`);
  }

  fields.push(
    separator({ divider: false, spacing: 'small' }),
    actionRow(
      new ButtonBuilder().setLabel(m.x1_profile_btn_view_full({}, { locale })).setURL(profileLink).setStyle(ButtonStyle.Link)
    ),
  );

  await interaction.editReply(v2Message(
    kotboContainer({
      color: 'primary',
      title: `${E.profile} ${publicName}`,
      titleThumbnail: { url: profile.avatarUrl ?? user.displayAvatarURL() },
      fields,
    }),
  ));
}

function boostDurationLabel(since: Date, locale: BotLocale): string {
  const months = boostMonths(since);
  if (months >= 1) return m.x1_profile_months({n: months}, { locale });
  const days = Math.max(1, Math.floor((Date.now() - since.getTime()) / 86_400_000));
  return `${days} ${locale === 'fr' ? 'j' : 'd'}`;
}

async function boostSection(guildId: string, userId: string, boostingSince: Date | null, locale: BotLocale): Promise<string> {
  const stats = await getMemberBoostStats(guildId, userId, boostingSince).catch(() => null);
  const lines = ['**💎 Boost**'];
  lines.push(boostingSince
    ? `${E.dot} ${m.x1_profile_boost_since({date: formatDate(boostingSince, locale), duration: boostDurationLabel(boostingSince, locale)}, { locale })}`
    : `${E.dot} ${m.x1_profile_boost_no({}, { locale })}`);
  if (stats && stats.periodCount > 0) {
    lines.push(`${E.dot} ${m.x1_profile_boost_total({days: stats.totalDays, count: stats.periodCount, plural: stats.periodCount > 1 ? 's' : ''}, { locale })}`);
  }
  return lines.join('\n');
}

export const profileCommand = { data, execute } satisfies SlashCommandDefinition;
