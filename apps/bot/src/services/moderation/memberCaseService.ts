import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, PermissionFlagsBits, SeparatorSpacingSize, type Guild, type GuildMember, type User } from 'discord.js';
import { Prisma, SanctionType, type MemberProfile } from '@prisma/client';
import prisma from '../../utils/db.js';
import { upsertRetryingRace } from '../../utils/upsertRetry.js';
import { kotboEventBus } from '@kotbo/core';
import { resolveMemberAvatarUrl, resolveUserAvatarUrl } from './memberIdentityService.js';
import { mediaGallery, sectionOld, separatorOld, text, thumbnailOld, truncate } from '../../utils/embeds.js';
import { E, buildProgressBar } from '../../utils/emojis.js';
import { getCurrentInstance } from '../../utils/instanceContext.js';
import { formatDurationFr, getSanctionTypeBreakdown, listSanctionsByMember, type ListedSanction } from './sanctionService.js';
import * as altAccountService from './altAccountService.js';
import { collapseSanctionGroups } from './linkedSanctionSettings.js';
import { getCrossServerSanctionSummary, type CrossServerSanctionSummary } from './crossServerSanctionService.js';
import { extractPrimaryGuildTag } from '../core/serverTagService.js';
import { generateMemberStatsImage } from '../core/imageService.js';
import { compareAndRecordIdentityChanges } from './memberHistoryService.js';
import { getAuthorDeletedSnipes } from './messageSnipeCache.js';
import { FALLBACK_LOCALE, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

export type MemberCaseSection = 'resume' | 'sanctions' | 'identite' | 'activite';

// 4 sanctions par page : chaque carte active consomme jusqu'à 3 composants V2
// (section + texte + bouton Révoquer) et le message est plafonné à 40 composants.
export const MEMBER_CASE_PAGE_SIZE = 4;

export type MemberCasePanel = {
  components: Array<ContainerBuilder | ActionRowBuilder<ButtonBuilder>>;
  section: MemberCaseSection;
  pageIndex: number;
  totalPages: number;
  files?: import('discord.js').AttachmentBuilder[];
};

type MemberCaseContext = {
  guild: Guild;
  userId: string;
  user: User | null;
  member: GuildMember | null;
  profile: MemberProfile | null;
  banned: boolean;
  /** Page de sanctions, les copies d'une sanction de groupe repliées sur une seule ligne. */
  sanctions: Array<ListedSanction & { groupTargets: Array<{ userId: string }> }>;
  sanctionsTotal: number;
  sanctionsBreakdown: Record<SanctionType, number>;
  crossServer: CrossServerSanctionSummary;
  linkedUserIds: string[];
  pageIndex: number;
  totalPages: number;
  locale: BotLocale;
};

type MemberProfileSnapshot = {
  guildId: string;
  userId: string;
  userTag?: string | null;
  username?: string | null;
  globalName?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  accentColor?: number | null;
  locale?: string | null;
  isBot?: boolean;
  accountCreatedAt?: Date | null;
  guildJoinedAt?: Date | null;
  guildLeftAt?: Date | null;
  lastSeenAt?: Date | null;
  lastMessageAt?: Date | null;
  lastMessageChannelId?: string | null;
  messageCountDelta?: number;
  voiceSessionCountDelta?: number;
  voiceTimeSecondsDelta?: number;
  voiceLastChannelId?: string | null;
  voiceLastJoinedAt?: Date | null;
  voiceLastLeftAt?: Date | null;
  rolesSnapshot?: string[];
  primaryGuildId?: string | null;
  primaryGuildTag?: string | null;
  primaryGuildBadge?: string | null;
  primaryGuildUpdatedAt?: Date | null;
  /** Le tag n'est écrit qu'à la création de la fiche : ses changements appartiennent à `syncMemberServerTag`. */
  tagOnCreateOnly?: boolean;
};

async function upsertMemberProfile(snapshot: MemberProfileSnapshot): Promise<void> {
  const now = new Date();
  const tagUpdate = snapshot.tagOnCreateOnly ? {} : {
    ...(snapshot.primaryGuildId !== undefined ? { primaryGuildId: snapshot.primaryGuildId } : {}),
    ...(snapshot.primaryGuildTag !== undefined ? { primaryGuildTag: snapshot.primaryGuildTag } : {}),
    ...(snapshot.primaryGuildBadge !== undefined ? { primaryGuildBadge: snapshot.primaryGuildBadge } : {}),
    ...(snapshot.primaryGuildUpdatedAt !== undefined ? { primaryGuildUpdatedAt: snapshot.primaryGuildUpdatedAt } : {}),
  };

  const updateData: Prisma.MemberProfileUpdateInput = {
    userTag: snapshot.userTag ?? undefined,
    username: snapshot.username ?? undefined,
    globalName: snapshot.globalName ?? undefined,
    displayName: snapshot.displayName ?? undefined,
    avatarUrl: snapshot.avatarUrl ?? undefined,
    bannerUrl: snapshot.bannerUrl ?? undefined,
    accentColor: snapshot.accentColor ?? undefined,
    locale: snapshot.locale ?? undefined,
    isBot: snapshot.isBot ?? undefined,
    accountCreatedAt: snapshot.accountCreatedAt ?? undefined,
    guildJoinedAt: snapshot.guildJoinedAt ?? undefined,
    // `null` efface la date de départ, `undefined` n'y touche pas. Réduire les
    // deux à `undefined` laissait « parti » un membre revenu sur le serveur.
    guildLeftAt: snapshot.guildLeftAt,
    lastSeenAt: snapshot.lastSeenAt ?? now,
    lastMessageAt: snapshot.lastMessageAt ?? undefined,
    lastMessageChannelId: snapshot.lastMessageChannelId ?? undefined,
    voiceLastChannelId: snapshot.voiceLastChannelId ?? undefined,
    voiceLastJoinedAt: snapshot.voiceLastJoinedAt ?? undefined,
    voiceLastLeftAt: snapshot.voiceLastLeftAt ?? undefined,
    // Rôles inconnus de l'appelant (message, vocal) : ceux de la fiche restent.
    rolesSnapshot: snapshot.rolesSnapshot,
    ...tagUpdate,
  };

  if (snapshot.messageCountDelta && snapshot.messageCountDelta > 0) {
    updateData.messageCount = { increment: snapshot.messageCountDelta };
  }

  if (snapshot.voiceSessionCountDelta && snapshot.voiceSessionCountDelta > 0) {
    updateData.voiceSessionCount = { increment: snapshot.voiceSessionCountDelta };
  }

  if (snapshot.voiceTimeSecondsDelta && snapshot.voiceTimeSecondsDelta > 0) {
    updateData.voiceTimeSeconds = { increment: snapshot.voiceTimeSecondsDelta };
  }

  try {
    const existing = await prisma.memberProfile.findUnique({
      where: {
        guildId_userId: {
          guildId: snapshot.guildId,
          userId: snapshot.userId,
        },
      },
      select: {
        username: true,
        displayName: true,
        avatarUrl: true,
        bio: true,
        primaryGuildTag: true,
      },
    }).catch(() => null);

    if (existing) {
      void compareAndRecordIdentityChanges(
        snapshot.guildId,
        snapshot.userId,
        {
          username: existing.username,
          displayName: existing.displayName,
          avatarUrl: existing.avatarUrl,
          bio: existing.bio,
          primaryGuildTag: existing.primaryGuildTag,
        },
        {
          username: snapshot.username ?? existing.username,
          displayName: snapshot.displayName ?? existing.displayName,
          avatarUrl: snapshot.avatarUrl ?? existing.avatarUrl,
          primaryGuildTag: tagUpdate.primaryGuildTag !== undefined ? tagUpdate.primaryGuildTag : existing.primaryGuildTag,
        },
      ).catch(() => {});
    }

    const saved = await upsertRetryingRace(() => prisma.memberProfile.upsert({
      where: {
        guildId_userId: {
          guildId: snapshot.guildId,
          userId: snapshot.userId,
        },
      },
      select: { messageCount: true, voiceTimeSeconds: true },
      create: {
        guildId: snapshot.guildId,
        userId: snapshot.userId,
        userTag: snapshot.userTag ?? null,
        username: snapshot.username ?? null,
        globalName: snapshot.globalName ?? null,
        displayName: snapshot.displayName ?? snapshot.globalName ?? snapshot.username ?? null,
        avatarUrl: snapshot.avatarUrl ?? null,
        bannerUrl: snapshot.bannerUrl ?? null,
        accentColor: snapshot.accentColor ?? null,
        locale: snapshot.locale ?? null,
        isBot: snapshot.isBot ?? false,
        accountCreatedAt: snapshot.accountCreatedAt ?? null,
        guildJoinedAt: snapshot.guildJoinedAt ?? null,
        guildLeftAt: snapshot.guildLeftAt ?? null,
        lastSeenAt: snapshot.lastSeenAt ?? now,
        lastMessageAt: snapshot.lastMessageAt ?? null,
        lastMessageChannelId: snapshot.lastMessageChannelId ?? null,
        messageCount: snapshot.messageCountDelta && snapshot.messageCountDelta > 0 ? snapshot.messageCountDelta : 0,
        voiceSessionCount: snapshot.voiceSessionCountDelta && snapshot.voiceSessionCountDelta > 0 ? snapshot.voiceSessionCountDelta : 0,
        voiceTimeSeconds: snapshot.voiceTimeSecondsDelta && snapshot.voiceTimeSecondsDelta > 0 ? snapshot.voiceTimeSecondsDelta : 0,
        voiceLastChannelId: snapshot.voiceLastChannelId ?? null,
        voiceLastJoinedAt: snapshot.voiceLastJoinedAt ?? null,
        voiceLastLeftAt: snapshot.voiceLastLeftAt ?? null,
        rolesSnapshot: snapshot.rolesSnapshot ?? [],
        primaryGuildId: snapshot.primaryGuildId ?? null,
        primaryGuildTag: snapshot.primaryGuildTag ?? null,
        primaryGuildBadge: snapshot.primaryGuildBadge ?? null,
        primaryGuildUpdatedAt: snapshot.primaryGuildUpdatedAt ?? null,
      },
      update: updateData,
    }));
    publishActivityCounted(snapshot.guildId, snapshot.userId, saved, {
      messages: snapshot.messageCountDelta,
      voiceSeconds: snapshot.voiceTimeSecondsDelta,
    });
  } catch (err: unknown) {
    // Defensive: if DB schema is not in sync with Prisma (missing columns), avoid crashing the whole flow.
    // Log the error and continue. Migration should be applied to fix the root cause.
    try {
      const { logger } = await import('../../utils/logger.js');
      logger.error('MemberProfile', `Upsert failed for ${snapshot.guildId}/${snapshot.userId}: ${String(err)}`);
    } catch { /* ignored */ }
    return;
  }
}

async function fetchGuildUserContext(guild: Guild, userId: string, locale: BotLocale, pageIndex = 0): Promise<MemberCaseContext> {
  const linkedUserIds = await altAccountService.getAllLinkedUserIds(guild.id, userId);

  const [user, member, profile, bans, sanctions] = await Promise.all([
    guild.client.users.fetch(userId, { force: true }).catch(() => guild.client.users.cache.get(userId) ?? null),
    guild.members.cache.get(userId) ?? guild.members.fetch(userId).catch(() => null),
    prisma.memberProfile.findUnique({
      where: {
        guildId_userId: {
          guildId: guild.id,
          userId,
        },
      },
    }),
    guild.bans.fetch(userId).catch(() => null),
    listSanctionsByMember({
      guildId: guild.id,
      targetUserId: userId,
      targetUserIds: linkedUserIds,
      page: pageIndex,
      pageSize: MEMBER_CASE_PAGE_SIZE,
    }),
  ]);

  const [sanctionsBreakdown, crossServer] = await Promise.all([
    getSanctionTypeBreakdown(guild.id, userId, linkedUserIds),
    getCrossServerSanctionSummary(guild.client, guild.id, linkedUserIds),
  ]);
  const totalPages = Math.max(1, Math.ceil(sanctions.total / MEMBER_CASE_PAGE_SIZE));
  const safePageIndex = Math.min(Math.max(0, pageIndex), totalPages - 1);
  const pageSanctions = safePageIndex === pageIndex
    ? sanctions.sanctions
    : (await listSanctionsByMember({
      guildId: guild.id,
      targetUserId: userId,
      targetUserIds: linkedUserIds,
      page: safePageIndex,
      pageSize: MEMBER_CASE_PAGE_SIZE,
    })).sanctions;

  return {
    guild,
    userId,
    user,
    member,
    profile,
    banned: Boolean(bans),
    sanctions: collapseSanctionGroups(pageSanctions),
    sanctionsTotal: sanctions.total,
    sanctionsBreakdown,
    crossServer,
    linkedUserIds: linkedUserIds.filter((id) => id !== userId),
    pageIndex: safePageIndex,
    totalPages,
    locale,
  };
}

const CROSS_SERVER_TYPE_LABELS: Record<SanctionType, string> = {
  WARN: 'Warn',
  KICK: 'Kick',
  TIMEOUT: 'Timeout',
  TEMP_BAN: 'Tempban',
  BAN: 'Ban',
  SOFTBAN: 'Softban',
  JAIL: 'Jail',
};

/**
 * Construit le texte du bloc "casier cross-serveur" affiché dans l'embed des sanctions.
 * Retourne null s'il n'y a rien de pertinent à montrer.
 */
function buildCrossServerFieldValue(crossServer: CrossServerSanctionSummary, locale: BotLocale): string | null {
  if (!crossServer.enabled || crossServer.total === 0) return null;

  const lines = crossServer.recent.slice(0, 5).map((entry) => {
    const label = CROSS_SERVER_TYPE_LABELS[entry.type] ?? entry.type;
    const duration = entry.durationSeconds ? ` · ${formatDurationFr(entry.durationSeconds * 1000, locale)}` : '';
    const when = `<t:${Math.floor(new Date(entry.createdAt).getTime() / 1000)}:R>`;
    const state = entry.status === 'ACTIVE' ? '🔴' : '⚪';
    const reason = entry.reason.trim() ? `\n┗ *${truncate(entry.reason.trim(), 90)}*` : '';
    return `${state} **${label}**${duration} · ${truncate(entry.guildName, 30)} · ${when}${reason}`;
  });

  const breakdown = Object.entries(crossServer.breakdown)
    .filter(([, count]) => count > 0)
    .map(([type, count]) => `${CROSS_SERVER_TYPE_LABELS[type as SanctionType]} ×${count}`)
    .join(' · ');

  const extra = crossServer.total > 5 ? `\n${m.y4_memberCase_cross_more({ count: crossServer.total - 5 }, { locale })}` : '';
  const footer = breakdown ? `\n\`${breakdown}\`` : '';

  return `${lines.join('\n')}${extra}${footer}`;
}

function getDashboardMemberUrl(userId: string): string {
  let base = process.env.DASHBOARD_URL || 'http://localhost:5173';
  try {
    base = getCurrentInstance().dashboardUrl || base;
  } catch { /* instance non initialisée : fallback env */ }
  return `${base.replace(/\/$/, '')}/members/${userId}`;
}

const SECTION_TABS: Array<{ section: MemberCaseSection; label: (locale: BotLocale) => string; emojiKey: string }> = [
  { section: 'resume', label: (locale) => m.y4_memberCase_tab_resume({}, { locale }), emojiKey: 'info' },
  { section: 'sanctions', label: (locale) => m.y4_memberCase_tab_sanctions({}, { locale }), emojiKey: 'moderation' },
  { section: 'identite', label: (locale) => m.y4_memberCase_tab_identity({}, { locale }), emojiKey: 'profile' },
  { section: 'activite', label: (locale) => m.y4_memberCase_tab_activity({}, { locale }), emojiKey: 'stats' },
];

function buildTabsRow(userId: string, active: MemberCaseSection, locale: BotLocale): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    SECTION_TABS.map(({ section: tabSection, label, emojiKey }) =>
      new ButtonBuilder()
        // Réutilise la route `refresh` : cliquer un onglet = re-rendre la section demandée
        // (l'onglet actif sert donc aussi de bouton "Actualiser").
        .setCustomId(`case:refresh:${userId}:${tabSection}:0`)
        .setLabel(label(locale))
        .setEmoji(E[emojiKey])
        .setStyle(active === tabSection ? ButtonStyle.Primary : ButtonStyle.Secondary),
    ),
  );
}

function buildQuickSanctionRow(userId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`case:sanction:${userId}:warn`).setLabel('Warn').setEmoji(E.warning).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`case:sanction:${userId}:timeout`).setLabel('Timeout').setEmoji(E.mute).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`case:sanction:${userId}:kick`).setLabel('Kick').setEmoji(E.kick).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`case:sanction:${userId}:ban`).setLabel('Ban').setEmoji(E.ban).setStyle(ButtonStyle.Danger),
  );
}

function buildFooterRow(userId: string, section: MemberCaseSection, pageIndex: number, totalPages: number, locale: BotLocale): ActionRowBuilder<ButtonBuilder> {
  const row = new ActionRowBuilder<ButtonBuilder>();

  if (section === 'sanctions') {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`case:prev:${userId}:${section}:${pageIndex}`)
        .setLabel(m.y4_memberCase_prev({}, { locale }))
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(pageIndex <= 0 || totalPages <= 1),
      new ButtonBuilder()
        .setCustomId(`case:next:${userId}:${section}:${pageIndex}`)
        .setLabel(m.y4_memberCase_next({}, { locale }))
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(pageIndex >= totalPages - 1 || totalPages <= 1),
    );
  }

  row.addComponents(
    new ButtonBuilder().setLabel('Dashboard').setEmoji(E.link).setStyle(ButtonStyle.Link).setURL(getDashboardMemberUrl(userId)),
    new ButtonBuilder().setCustomId(`case:close:${userId}`).setLabel(m.y4_memberCase_close({}, { locale })).setStyle(ButtonStyle.Danger),
  );

  return row;
}

function buildCaseTargetRow(userId: string, locale: BotLocale): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`case:open:${userId}`)
      .setLabel(m.y4_memberCase_view_case({}, { locale }))
      .setEmoji(E.moderation)
      .setStyle(ButtonStyle.Primary),
  );
}

const MODERATOR_PERMISSIONS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageMessages,
];

function getPermissionLabel(member: GuildMember | null, locale: BotLocale): string {
  if (!member) return m.y4_memberCase_perm_unknown({}, { locale });
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return m.y4_memberCase_perm_admin({}, { locale });
  if (MODERATOR_PERMISSIONS.some((perm) => member.permissions.has(perm))) return m.y4_memberCase_perm_mod({}, { locale });
  return m.y4_memberCase_perm_member({}, { locale });
}

const USER_FLAG_EMOJIS: Record<string, string> = {
  Staff: '🛠️',
  Partner: '🎫',
  Hypesquad: '🎉',
  HypeSquadOnlineHouse1: '🦁',
  HypeSquadOnlineHouse2: '🧠',
  HypeSquadOnlineHouse3: '⚖️',
  BugHunterLevel1: '🐛',
  BugHunterLevel2: '🐞',
  PremiumEarlySupporter: '🌟',
  VerifiedDeveloper: '👨‍💻',
  CertifiedModerator: '🛡️',
  VerifiedBot: '✅',
  ActiveDeveloper: '💻',
};

function getFlagsDisplay(user: User | null, isBot: boolean, locale: BotLocale): string {
  const emojis: string[] = [];
  for (const flag of user?.flags?.toArray() ?? []) {
    const emoji = USER_FLAG_EMOJIS[flag];
    if (emoji && !emojis.includes(emoji)) emojis.push(emoji);
  }
  if (isBot) emojis.push('🤖');
  return emojis.length > 0 ? emojis.join(' ') : m.y4_memberCase_none({}, { locale });
}

function getRolesCount(member: GuildMember | null): number {
  if (!member) return 0;
  return member.roles.cache.filter((role) => role.id !== member.guild.id).size;
}

const SANCTION_TYPE_EMOJI_KEY: Record<SanctionType, string> = {
  WARN: 'warning',
  KICK: 'kick',
  TIMEOUT: 'mute',
  TEMP_BAN: 'ban',
  BAN: 'ban',
  SOFTBAN: 'ban',
  JAIL: 'mute',
};

type CaseIdentity = {
  userId: string;
  username: string;
  globalName: string;
  displayName: string;
  statusLabel: string;
  avatarUrl: string | null;
  bannerUrl: string | null;
};

function getCaseIdentity(context: MemberCaseContext): CaseIdentity {
  const { userId, profile, user, member } = context;
  const username = user?.username ?? profile?.username ?? member?.user.username ?? m.y4_memberCase_unknown_lc({}, { locale: context.locale });
  const globalName = user?.globalName ?? profile?.globalName ?? member?.user.globalName ?? username;

  return {
    userId,
    username,
    globalName,
    displayName: member?.displayName ?? profile?.displayName ?? globalName,
    statusLabel: member
      ? m.y4_memberCase_status_member({ emoji: E.success }, { locale: context.locale })
      : context.banned
        ? m.y4_memberCase_status_banned({ emoji: E.ban }, { locale: context.locale })
        : m.y4_memberCase_status_former({ emoji: E.error }, { locale: context.locale }),
    avatarUrl: resolveMemberAvatarUrl(member, 256) ?? resolveUserAvatarUrl(user, 256) ?? profile?.avatarUrl ?? null,
    bannerUrl: user?.bannerURL({ size: 1024 }) ?? profile?.bannerUrl ?? null,
  };
}

/**
 * Tronc commun de toutes les sections du casier : en-tête identité (avatar,
 * statut), bannière optionnelle, puis rangée d'onglets de navigation.
 */
function addCaseHeader(
  container: ContainerBuilder,
  context: MemberCaseContext,
  active: MemberCaseSection,
  opts?: { withBanner?: boolean },
): CaseIdentity {
  const identity = getCaseIdentity(context);
  const headerText = `### ${E.moderation} ${identity.displayName}\n<@${identity.userId}> (\`${identity.username}\`)\n${identity.statusLabel}`;

  if (identity.avatarUrl) {
    container.addSectionComponents(sectionOld(headerText, thumbnailOld(identity.avatarUrl)));
  } else {
    container.addTextDisplayComponents(text(headerText));
  }

  if (opts?.withBanner && identity.bannerUrl) {
    container.addMediaGalleryComponents(mediaGallery(identity.bannerUrl));
  }

  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));
  container.addActionRowComponents(buildTabsRow(identity.userId, active, context.locale));
  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Large));

  return identity;
}

function addCaseFooter(container: ContainerBuilder, context: MemberCaseContext, sectionName: MemberCaseSection, identity: CaseIdentity): void {
  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Large));
  if (sectionName === 'resume') {
    container.addActionRowComponents(buildQuickSanctionRow(identity.userId));
  }
  container.addActionRowComponents(buildFooterRow(identity.userId, sectionName, context.pageIndex, context.totalPages, context.locale));
}

function crossSanctionsLabel(count: number, locale: BotLocale): string {
  return count > 1 ? m.y4_memberCase_cross_sanctions_many({ count }, { locale }) : m.y4_memberCase_cross_sanctions_one({ count }, { locale });
}

function crossServersLabel(count: number, locale: BotLocale): string {
  return count > 1 ? m.y4_memberCase_cross_servers_many({ count }, { locale }) : m.y4_memberCase_cross_servers_one({ count }, { locale });
}

function buildSummaryContainer(context: MemberCaseContext): ContainerBuilder {
  const locale = context.locale;
  const profile = context.profile;
  const user = context.user;
  const member = context.member;

  const container = new ContainerBuilder()
    .setAccentColor(context.banned ? 0xd62828 : member ? 0x2a9d8f : 0x5865f2);
  const identity = addCaseHeader(container, context, 'resume', { withBanner: true });

  const accountCreatedAt = user?.createdTimestamp
    ? `<t:${Math.floor(user.createdTimestamp / 1000)}:d> (<t:${Math.floor(user.createdTimestamp / 1000)}:R>)`
    : profile?.accountCreatedAt
      ? `<t:${Math.floor(profile.accountCreatedAt.getTime() / 1000)}:d> (<t:${Math.floor(profile.accountCreatedAt.getTime() / 1000)}:R>)`
      : m.y4_memberCase_unknown_f({}, { locale });

  const joinedAt = member?.joinedTimestamp
    ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:d> (<t:${Math.floor(member.joinedTimestamp / 1000)}:R>)`
    : profile?.guildJoinedAt
      ? `<t:${Math.floor(profile.guildJoinedAt.getTime() / 1000)}:d> (<t:${Math.floor(profile.guildJoinedAt.getTime() / 1000)}:R>)`
      : m.y4_memberCase_unknown_f({}, { locale });

  const rolesCount = getRolesCount(member);
  const dateLines = [
    `${E.calendar} ${m.y4_memberCase_created_at({ date: accountCreatedAt }, { locale })}`,
    `${E.clock} ${m.y4_memberCase_member_since({ date: joinedAt }, { locale })}`,
  ];
  if (!member && !context.banned) {
    const leftAt = profile?.guildLeftAt
      ? `<t:${Math.floor(profile.guildLeftAt.getTime() / 1000)}:d> (<t:${Math.floor(profile.guildLeftAt.getTime() / 1000)}:R>)`
      : m.y4_memberCase_unknown_f({}, { locale });
    dateLines.push(`${E.arrow} ${m.y4_memberCase_last_left({ date: leftAt }, { locale })}`);
  }
  if (member?.premiumSinceTimestamp) {
    const boostTs = Math.floor(member.premiumSinceTimestamp / 1000);
    dateLines.push(`${E.star} ${m.y4_memberCase_boost_since({ date: `<t:${boostTs}:d> (<t:${boostTs}:R>)` }, { locale })}`);
  }
  const permsParams = { label: getPermissionLabel(member, locale), count: rolesCount };
  dateLines.push(`${E.shield} ${rolesCount > 1 ? m.y4_memberCase_perms_many(permsParams, { locale }) : m.y4_memberCase_perms_one(permsParams, { locale })}`);
  dateLines.push(`${E.dot} ${m.y4_memberCase_flags_line({ flags: getFlagsDisplay(user, profile?.isBot ?? user?.bot ?? false, locale) }, { locale })}`);
  container.addTextDisplayComponents(text(dateLines.join('\n')));

  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));

  const msgCount = profile?.messageCount ?? 0;
  const lastMsg = profile?.lastMessageAt ? `<t:${Math.floor(profile.lastMessageAt.getTime() / 1000)}:R>` : m.y4_memberCase_none({}, { locale });
  const voiceTime = formatDurationFr((profile?.voiceTimeSeconds ?? 0) * 1000, locale);
  const lastVoice = profile?.voiceLastChannelId ? `<#${profile.voiceLastChannelId}>` : m.y4_memberCase_none({}, { locale });
  container.addTextDisplayComponents(
    text(`${E.messages} ${m.y4_memberCase_msg_line({ count: msgCount, last: lastMsg }, { locale })}\n${E.voice} ${m.y4_memberCase_voice_line({ time: voiceTime, last: lastVoice }, { locale })}`),
  );

  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));

  const noteButton = new ButtonBuilder()
    .setCustomId(`case:note:${identity.userId}`)
    .setLabel(m.y4_memberCase_note_edit({}, { locale }))
    .setEmoji('📝')
    .setStyle(ButtonStyle.Primary);
  container.addSectionComponents(
    sectionOld(m.y4_memberCase_note_block({ note: profile?.moderatorNote ? `> ${truncate(profile.moderatorNote, 1500).replace(/\n/g, '\n> ')}` : m.y4_memberCase_note_none({}, { locale }) }, { locale }), noteButton),
  );

  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));

  const recentSanctions = context.sanctions.length > 0
    ? context.sanctions.slice(0, 3).map((s) => {
      const emoji = E[SANCTION_TYPE_EMOJI_KEY[s.type]] ?? E.moderation;
      return `${emoji} **${s.type}** · ${truncate(s.reason, 60)} · <t:${Math.floor(s.createdAt.getTime() / 1000)}:R>`;
    }).join('\n')
    : m.y4_memberCase_no_sanctions({}, { locale });
  const crossServerLine = context.crossServer.enabled && context.crossServer.total > 0
    ? m.y4_memberCase_cross_line({ sanctions: crossSanctionsLabel(context.crossServer.total, locale), servers: crossServersLabel(context.crossServer.serverCount, locale) }, { locale })
    : '';
  container.addTextDisplayComponents(
    text(m.y4_memberCase_recent_title({ emoji: E.moderation, shown: Math.min(3, context.sanctions.length), total: context.sanctionsTotal, list: recentSanctions, cross: crossServerLine }, { locale })),
  );

  if (context.linkedUserIds.length > 0) {
    container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));
    const linked = context.linkedUserIds.slice(0, 3);
    container.addTextDisplayComponents(
      text(m.y4_memberCase_linked_title({ emoji: E.link, count: context.linkedUserIds.length, list: linked.map((id) => `<@${id}>`).join(' · '), more: context.linkedUserIds.length > 3 ? m.y4_memberCase_linked_more({ count: context.linkedUserIds.length - 3 }, { locale }) : '' }, { locale })),
    );
    container.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        linked.map((id, index) =>
          new ButtonBuilder()
            .setCustomId(`case:open:${id}`)
            .setLabel(m.y4_memberCase_linked_btn({ n: index + 1 }, { locale }))
            .setEmoji(E.link)
            .setStyle(ButtonStyle.Secondary),
        ),
      ),
    );
  }

  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));
  container.addTextDisplayComponents(text(`-# \`ID\` \`${identity.userId}\``));

  addCaseFooter(container, context, 'resume', identity);
  return container;
}

function buildIdentityContainer(context: MemberCaseContext): ContainerBuilder {
  const locale = context.locale;
  const profile = context.profile;
  const user = context.user;

  const container = new ContainerBuilder().setAccentColor(0x8ecae6);
  const identity = addCaseHeader(container, context, 'identite');

  const userTag = user?.tag ?? profile?.userTag ?? context.member?.user.tag ?? m.y4_memberCase_user_fallback({ id: identity.userId }, { locale });
  const memberLocale = profile?.locale ?? (user as { locale?: string | null } | null)?.locale ?? m.y4_memberCase_unknown_f({}, { locale });
  const accentColor = profile?.accentColor != null
    ? `#${profile.accentColor.toString(16).padStart(6, '0')}`
    : m.y4_memberCase_unknown_f({}, { locale });

  container.addTextDisplayComponents(
    text([
      `${E.profile} ${m.y4_memberCase_tag_full({ value: userTag }, { locale })}`,
      `${E.dot} ${m.y4_memberCase_username({ value: identity.username }, { locale })}`,
      `${E.dot} ${m.y4_memberCase_global_name({ value: identity.globalName }, { locale })}`,
      `${E.dot} ${m.y4_memberCase_server_nick({ value: identity.displayName }, { locale })}`,
      `${E.dot} ${m.y4_memberCase_locale_line({ value: memberLocale }, { locale })}`,
      `${E.dot} ${m.y4_memberCase_bot_account({ value: profile?.isBot || user?.bot ? m.y4_memberCase_yes_bot({}, { locale }) : m.y4_memberCase_no({}, { locale }) }, { locale })}`,
      `${E.dot} ${m.y4_memberCase_accent({ value: accentColor }, { locale })}`,
      `${E.dot} ${m.y4_memberCase_flags_plain({ value: getFlagsDisplay(user, profile?.isBot ?? user?.bot ?? false, locale) }, { locale })}`,
    ].join('\n')),
  );

  if (identity.bannerUrl) {
    container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));
    container.addMediaGalleryComponents(mediaGallery(identity.bannerUrl));
  }

  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));
  container.addTextDisplayComponents(text(`-# \`ID\` \`${identity.userId}\``));

  addCaseFooter(container, context, 'identite', identity);
  return container;
}

export type ActivityExtras = {
  activeDays: number;
  totalMessages14d: number;
  totalVoiceMinutes14d: number;
  serverAvgMessages: number;
  serverAvgVoiceSeconds: number;
};

function buildActivityBar(value: number, average: number, locale: BotLocale): string {
  // 50 % de barre = pile dans la moyenne du serveur, 100 % = double ou plus.
  const ratio = value / Math.max(average, 1);
  const percent = Math.max(0, Math.min(100, ratio * 50));
  const label = ratio >= 0.95 && ratio <= 1.05 ? m.y4_memberCase_bar_avg({}, { locale }) : m.y4_memberCase_bar_ratio({ ratio: ratio.toFixed(1) }, { locale });
  return `${buildProgressBar(percent, 8)} *${label}*`;
}

function buildActivityContainer(context: MemberCaseContext, extras?: ActivityExtras, withChart = false): ContainerBuilder {
  const locale = context.locale;
  const profile = context.profile;

  const container = new ContainerBuilder().setAccentColor(0xffb703);
  const identity = addCaseHeader(container, context, 'activite');

  const kpiParts = [
    `${E.messages} ${m.y4_memberCase_kpi_messages({ count: profile?.messageCount ?? 0 }, { locale })}`,
    `${E.voice} ${m.y4_memberCase_kpi_voice({ time: formatDurationFr((profile?.voiceTimeSeconds ?? 0) * 1000, locale) }, { locale })}`,
    `${E.calendar} ${m.y4_memberCase_kpi_sessions({ count: profile?.voiceSessionCount ?? 0 }, { locale })}`,
  ];
  if (extras) {
    kpiParts.push(`${E.fire} ${m.y4_memberCase_kpi_days({ count: extras.activeDays }, { locale })}`);
  }
  container.addTextDisplayComponents(text(kpiParts.join(' · ')));

  if (extras) {
    container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));
    container.addTextDisplayComponents(
      text([
        m.y4_memberCase_compared({ emoji: E.stats }, { locale }),
        `${E.messages} ${m.y4_memberCase_cmp_messages({ bar: buildActivityBar(profile?.messageCount ?? 0, extras.serverAvgMessages, locale) }, { locale })}`,
        `${E.voice} ${m.y4_memberCase_cmp_voice({ bar: buildActivityBar(profile?.voiceTimeSeconds ?? 0, extras.serverAvgVoiceSeconds, locale) }, { locale })}`,
      ].join('\n')),
    );
  }

  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));

  const lastVoice = profile?.voiceLastChannelId ? `<#${profile.voiceLastChannelId}>` : m.y4_memberCase_none({}, { locale });
  const lastVoiceJoin = profile?.voiceLastJoinedAt
    ? `<t:${Math.floor(profile.voiceLastJoinedAt.getTime() / 1000)}:R>`
    : m.y4_memberCase_perm_unknown({}, { locale });
  container.addTextDisplayComponents(
    text([
      `${E.messages} ${m.y4_memberCase_last_message({ when: profile?.lastMessageAt ? `<t:${Math.floor(profile.lastMessageAt.getTime() / 1000)}:R>` : m.y4_memberCase_none({}, { locale }), where: profile?.lastMessageChannelId ? m.y4_memberCase_in_channel({ id: profile.lastMessageChannelId }, { locale }) : '' }, { locale })}`,
      `${E.voice} ${m.y4_memberCase_last_voice({ when: lastVoiceJoin, channel: lastVoice }, { locale })}`,
    ].join('\n')),
  );

  const roles = context.member
    ? [...context.member.roles.cache.values()]
      .filter((role) => role.id !== context.guild.id)
      .sort((a, b) => b.position - a.position)
      .map((role) => `<@&${role.id}>`)
    : (profile?.rolesSnapshot ?? []).map((roleId) => `<@&${roleId}>`);
  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));
  container.addTextDisplayComponents(
    text(m.y4_memberCase_roles_title({ emoji: E.crown, count: roles.length, list: roles.length > 0 ? truncate(roles.slice(0, 20).join(' '), 900) : m.y4_memberCase_none({}, { locale }) }, { locale })),
  );

  if (withChart) {
    container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));
    container.addMediaGalleryComponents(mediaGallery('attachment://activity_stats.png'));
  }

  addCaseFooter(container, context, 'activite', identity);
  return container;
}

// Fonction (et non constante) : E est un proxy rafraîchi après le chargement
// des emojis d'application, il faut donc résoudre au moment du rendu.
function sanctionStatusLabel(status: string, locale: BotLocale): string {
  if (status === 'ACTIVE') return m.y4_memberCase_st_active({ emoji: E.dnd }, { locale });
  if (status === 'RESOLVED') return m.y4_memberCase_st_resolved({ emoji: E.offline }, { locale });
  if (status === 'FAILED') return m.y4_memberCase_st_failed({ emoji: E.error }, { locale });
  return status;
}

/** Sanction de groupe : une seule ligne pour tous les comptes liés touchés, levée d'un coup par « Révoquer ». */
function groupMarker(sanction: { groupId: string | null; groupTargets: unknown[] }, locale: BotLocale): string {
  if (!sanction.groupId) return '';
  return sanction.groupTargets.length > 0 ? m.y4_memberCase_group_linked({ count: sanction.groupTargets.length }, { locale }) : m.y4_memberCase_group({}, { locale });
}

function buildSanctionsContainer(context: MemberCaseContext): ContainerBuilder {
  const locale = context.locale;
  const container = new ContainerBuilder().setAccentColor(0xef476f);
  const identity = addCaseHeader(container, context, 'sanctions');

  if (context.sanctions.length === 0) {
    container.addTextDisplayComponents(text(m.y4_memberCase_none_on_page({ emoji: E.success }, { locale })));
  }

  context.sanctions.forEach((sanction, index) => {
    if (index > 0) container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));

    const emoji = E[SANCTION_TYPE_EMOJI_KEY[sanction.type]] ?? E.moderation;
    const statusLabel = sanctionStatusLabel(sanction.status, locale);
    const duration = sanction.durationSeconds ? ` · ${formatDurationFr(sanction.durationSeconds * 1000, locale)}` : '';
    const moderator = sanction.moderatorTag ?? `<@${sanction.moderatorUserId}>`;
    const cardText = [
      `${emoji} **${sanction.type}**${duration} · ${statusLabel} · <t:${Math.floor(sanction.createdAt.getTime() / 1000)}:R>`,
      `> ${truncate(sanction.reason, 140)}`,
      `${m.y4_memberCase_by({ moderator }, { locale })}${groupMarker(sanction, locale)}`,
    ].join('\n');

    if (sanction.status === 'ACTIVE' && sanction.type !== 'KICK') {
      container.addSectionComponents(
        sectionOld(
          cardText,
          new ButtonBuilder()
            .setCustomId(`case:revoke:${identity.userId}:${sanction.id}:${context.pageIndex}`)
            .setLabel(m.y4_memberCase_revoke({}, { locale }))
            .setEmoji(E.unlock)
            .setStyle(ButtonStyle.Danger),
        ),
      );
    } else {
      container.addTextDisplayComponents(text(cardText));
    }
  });

  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));

  const b = context.sanctionsBreakdown;
  container.addTextDisplayComponents(
    text(`**Total ${context.sanctionsTotal}** · ${E.warning} ${b.WARN ?? 0} · ${E.mute} ${b.TIMEOUT ?? 0} · ${E.kick} ${b.KICK ?? 0} · ${E.ban} ${(b.BAN ?? 0) + (b.TEMP_BAN ?? 0) + (b.SOFTBAN ?? 0)}`),
  );

  const crossServerValue = buildCrossServerFieldValue(context.crossServer, locale);
  if (crossServerValue) {
    container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));
    container.addTextDisplayComponents(
      text(m.y4_memberCase_cross_header({ total: context.crossServer.total, servers: crossServersLabel(context.crossServer.serverCount, locale), list: truncate(crossServerValue, 1000) }, { locale })),
    );
  }

  container.addSeparatorComponents(separatorOld(false, SeparatorSpacingSize.Small));
  container.addTextDisplayComponents(text(m.y4_memberCase_page({ page: context.pageIndex + 1, pages: context.totalPages }, { locale })));

  addCaseFooter(container, context, 'sanctions', identity);
  return container;
}

export async function touchMemberProfileFromMember(member: GuildMember, options: { tagOnCreateOnly?: boolean } = {}): Promise<void> {
  const tag = extractPrimaryGuildTag(member.user);
  await upsertMemberProfile({
    guildId: member.guild.id,
    userId: member.id,
    userTag: member.user.tag,
    username: member.user.username,
    globalName: member.user.globalName,
    displayName: member.displayName,
    avatarUrl: resolveMemberAvatarUrl(member, 256),
    bannerUrl: null,
    accentColor: member.user.accentColor,
    locale: null,
    isBot: member.user.bot,
    accountCreatedAt: member.user.createdAt,
    guildJoinedAt: member.joinedAt ?? null,
    guildLeftAt: null,
    lastSeenAt: new Date(),
    rolesSnapshot: [...member.roles.cache.keys()].filter((roleId) => roleId !== member.guild.id),
    primaryGuildId: tag?.guildId ?? null,
    primaryGuildTag: tag?.tag ?? null,
    primaryGuildBadge: tag?.badge ?? null,
    primaryGuildUpdatedAt: new Date(),
    ...options,
  });
}

export async function touchMemberProfileFromUser(guildId: string, user: User, extra?: Partial<MemberProfileSnapshot>): Promise<void> {
  await upsertMemberProfile({
    guildId,
    userId: user.id,
    userTag: user.tag,
    username: user.username,
    globalName: user.globalName,
    displayName: extra?.displayName ?? user.globalName ?? user.username,
    avatarUrl: resolveUserAvatarUrl(user, 256),
    bannerUrl: null,
    accentColor: user.accentColor,
    locale: extra?.locale ?? null,
    isBot: user.bot,
    accountCreatedAt: user.createdAt,
    guildJoinedAt: extra?.guildJoinedAt ?? null,
    guildLeftAt: extra?.guildLeftAt ?? null,
    lastSeenAt: extra?.lastSeenAt ?? new Date(),
    lastMessageAt: extra?.lastMessageAt ?? null,
    lastMessageChannelId: extra?.lastMessageChannelId ?? null,
    rolesSnapshot: extra?.rolesSnapshot,
  });
}

/**
 * Publie l'avant et l'après des cumuls qu'une écriture de la fiche vient de
 * faire avancer : les déclencheurs « N messages » et « N heures de vocal »
 * partent quand leur palier tombe entre les deux. Le vocal part en heures.
 */
function publishActivityCounted(
  guildId: string,
  userId: string,
  saved: { messageCount: number; voiceTimeSeconds: number },
  deltas: { messages?: number; voiceSeconds?: number },
): void {
  const timestamp = Date.now();
  if (deltas.messages && deltas.messages > 0) {
    kotboEventBus.publish('member:messages-counted', {
      guildId, userId, before: saved.messageCount - deltas.messages, after: saved.messageCount, timestamp,
    });
  }
  if (deltas.voiceSeconds && deltas.voiceSeconds > 0) {
    kotboEventBus.publish('member:voice-counted', {
      guildId, userId, before: (saved.voiceTimeSeconds - deltas.voiceSeconds) / 3600, after: saved.voiceTimeSeconds / 3600, timestamp,
    });
  }
}

const lastProfileTouch = new Map<string, number>();
const profileMessageCountBuffer = new Map<string, number>();

export async function flushProfileMessageCounts(): Promise<void> {
  const entries = [...profileMessageCountBuffer.entries()];
  if (entries.length === 0) return;

  for (const [key, delta] of entries) {
    const [guildId, userId] = key.split(':');
    if (!guildId || !userId) continue;

    profileMessageCountBuffer.delete(key);
    lastProfileTouch.set(key, Date.now());

    const saved = await prisma.memberProfile.update({
      where: { guildId_userId: { guildId, userId } },
      data: {
        messageCount: { increment: delta },
        guildLeftAt: null,
        lastSeenAt: new Date(),
      },
      select: { messageCount: true, voiceTimeSeconds: true },
    }).catch(() => {
      // Ignorer si le profil n'existe pas en base encore
      return null;
    });
    if (saved) publishActivityCounted(guildId, userId, saved, { messages: delta });
  }
}

setInterval(() => setTimeout(() => void flushProfileMessageCounts(), 55_000), 60_000);

process.on('beforeExit', () => {
  void flushProfileMessageCounts();
});

/** Même avatar que `touchMemberProfileFromMember` : celui du serveur d'abord. Sinon la fiche en change à chaque message. */
function activityAvatarUrl(guildId: string, user: User): string | null {
  return resolveMemberAvatarUrl(user.client?.guilds.cache.get(guildId)?.members.cache.get(user.id)) ?? resolveUserAvatarUrl(user);
}

export async function touchMemberMessageActivity(params: {
  guildId: string;
  user: User;
  channelId: string;
  displayName?: string | null;
}): Promise<void> {
  const key = `${params.guildId}:${params.user.id}`;
  const now = Date.now();
  const lastTouch = lastProfileTouch.get(key) ?? 0;

  profileMessageCountBuffer.set(key, (profileMessageCountBuffer.get(key) ?? 0) + 1);

  if (now - lastTouch < 30_000) {
    return;
  }

  lastProfileTouch.set(key, now);
  const delta = profileMessageCountBuffer.get(key) ?? 1;
  profileMessageCountBuffer.delete(key);

  await upsertMemberProfile({
    guildId: params.guildId,
    userId: params.user.id,
    userTag: params.user.tag,
    username: params.user.username,
    globalName: params.user.globalName,
    displayName: params.displayName,
    avatarUrl: activityAvatarUrl(params.guildId, params.user),
    accentColor: params.user.accentColor,
    isBot: params.user.bot,
    accountCreatedAt: params.user.createdAt,
    // Écrire sur le serveur, c'est y être : rattrape un retour dont l'arrivée
    // n'a pas été vue (bot coupé, module de journaux éteint).
    guildLeftAt: null,
    lastSeenAt: new Date(),
    lastMessageAt: new Date(),
    lastMessageChannelId: params.channelId,
    messageCountDelta: delta,
  });
}

export async function touchMemberVoiceJoin(params: {
  guildId: string;
  user: User;
  channelId: string;
  displayName?: string | null;
  joinedAt?: Date | null;
}): Promise<void> {
  await upsertMemberProfile({
    guildId: params.guildId,
    userId: params.user.id,
    userTag: params.user.tag,
    username: params.user.username,
    globalName: params.user.globalName,
    displayName: params.displayName,
    avatarUrl: activityAvatarUrl(params.guildId, params.user),
    accentColor: params.user.accentColor,
    isBot: params.user.bot,
    accountCreatedAt: params.user.createdAt,
    lastSeenAt: new Date(),
    voiceSessionCountDelta: 1,
    voiceLastChannelId: params.channelId,
    voiceLastJoinedAt: params.joinedAt ?? new Date(),
    voiceLastLeftAt: null,
  });
}

export async function touchMemberVoiceLeave(params: {
  guildId: string;
  user: User;
  channelId: string;
  displayName?: string | null;
  joinedAt?: Date | null;
  durationSeconds?: number | null;
}): Promise<void> {
  await upsertMemberProfile({
    guildId: params.guildId,
    userId: params.user.id,
    userTag: params.user.tag,
    username: params.user.username,
    globalName: params.user.globalName,
    displayName: params.displayName,
    avatarUrl: activityAvatarUrl(params.guildId, params.user),
    accentColor: params.user.accentColor,
    isBot: params.user.bot,
    accountCreatedAt: params.user.createdAt,
    lastSeenAt: new Date(),
    voiceLastChannelId: params.channelId,
    voiceLastJoinedAt: params.joinedAt ?? undefined,
    voiceLastLeftAt: new Date(),
    voiceTimeSecondsDelta: params.durationSeconds && params.durationSeconds > 0 ? params.durationSeconds : 0,
  });
}

export async function touchMemberJoin(member: GuildMember): Promise<void> {
  await touchMemberProfileFromMember(member);
}

export async function touchMemberLeave(params: {
  guildId: string;
  user: User;
  displayName?: string | null;
  guildJoinedAt?: Date | null;
}): Promise<void> {
  // Ses derniers messages partent avec son départ : écrits plus tard, ils le remettraient « présent ».
  const key = `${params.guildId}:${params.user.id}`;
  const messageCountDelta = profileMessageCountBuffer.get(key) ?? 0;
  profileMessageCountBuffer.delete(key);

  await upsertMemberProfile({
    guildId: params.guildId,
    userId: params.user.id,
    messageCountDelta,
    userTag: params.user.tag,
    username: params.user.username,
    globalName: params.user.globalName,
    displayName: params.displayName,
    // Pas d'avatar : le membre n'est plus en cache, seul celui du compte resterait, et il remplacerait celui du serveur.
    accentColor: params.user.accentColor,
    isBot: params.user.bot,
    accountCreatedAt: params.user.createdAt,
    guildJoinedAt: params.guildJoinedAt ?? undefined,
    guildLeftAt: new Date(),
    lastSeenAt: new Date(),
  });
}

export async function touchSanctionTargetIdentity(params: {
  guildId: string;
  userId: string;
  userTag?: string | null;
}): Promise<void> {
  await upsertMemberProfile({
    guildId: params.guildId,
    userId: params.userId,
    userTag: params.userTag ?? null,
    lastSeenAt: new Date(),
  });
}

export async function buildMemberCasePanel(
  guild: Guild,
  userId: string,
  section: MemberCaseSection = 'resume',
  pageIndex = 0,
  locale?: BotLocale,
): Promise<MemberCasePanel> {
  const contextPageIndex = section === 'sanctions' ? pageIndex : 0;
  const resolvedLocale = locale ?? await resolveGuildLocale(guild.id, guild.preferredLocale);
  const context = await fetchGuildUserContext(guild, userId, resolvedLocale, contextPageIndex);

  let panelContainer: ContainerBuilder;
  let files: import('discord.js').AttachmentBuilder[] | undefined;

  if (section === 'sanctions') {
    panelContainer = buildSanctionsContainer(context);
  } else if (section === 'identite') {
    panelContainer = buildIdentityContainer(context);
  } else if (section === 'activite') {
    let extras: ActivityExtras | undefined;
    let chartAttachment: AttachmentBuilder | undefined;

    try {
      const periodDays = 14;
      const sinceDate = new Date();
      // Aujourd'hui compte parmi les quatorze jours.
      sinceDate.setDate(sinceDate.getDate() - (periodDays - 1));
      const startDateKey = `${sinceDate.getFullYear()}-${String(sinceDate.getMonth() + 1).padStart(2, '0')}-${String(sinceDate.getDate()).padStart(2, '0')}`;

      const [dailyStats, serverAvg] = await Promise.all([
        prisma.memberDailyStat.findMany({
          where: { guildId: guild.id, userId, dateKey: { gte: startDateKey } },
          orderBy: { dateKey: 'asc' },
          select: { dateKey: true, messagesCount: true, voiceMinutes: true },
        }),
        prisma.memberProfile.aggregate({
          where: { guildId: guild.id, isBot: false },
          _avg: { messageCount: true, voiceTimeSeconds: true },
        }),
      ]);

      const activeDays = dailyStats.length;
      let totalMessages = 0;
      let totalVoice = 0;
      let peakDayMessages = 0;

      const dailyData = dailyStats.map(stat => {
        totalMessages += stat.messagesCount;
        totalVoice += stat.voiceMinutes;
        if (stat.messagesCount > peakDayMessages) peakDayMessages = stat.messagesCount;
        return {
          date: stat.dateKey,
          messages: stat.messagesCount,
          voice: stat.voiceMinutes,
        };
      });

      extras = {
        activeDays,
        totalMessages14d: totalMessages,
        totalVoiceMinutes14d: totalVoice,
        serverAvgMessages: serverAvg._avg.messageCount ?? 0,
        serverAvgVoiceSeconds: serverAvg._avg.voiceTimeSeconds ?? 0,
      };

      const username = context.user?.username ?? context.profile?.username ?? context.member?.user.username ?? m.y4_memberCase_unknown_lc({}, { locale: resolvedLocale });

      const imageBuffer = await generateMemberStatsImage(
        username,
        periodDays,
        { totalMessages, totalVoice, activeDays, peakDayMessages },
        dailyData
      );

      chartAttachment = new AttachmentBuilder(imageBuffer, { name: 'activity_stats.png' });
    } catch (error) {
      import('../../utils/logger.js').then(({ logger }) => {
        logger.error('Casier', `Erreur de génération du graphique d'activité: ${String(error)}`);
      });
    }

    panelContainer = buildActivityContainer(context, extras, Boolean(chartAttachment));
    if (chartAttachment) files = [chartAttachment];
  } else {
    panelContainer = buildSummaryContainer(context);
  }

  return {
    components: [panelContainer],
    section,
    pageIndex: context.pageIndex,
    totalPages: context.totalPages,
    files,
  };
}

export function buildMemberCaseActionRow(userId: string, locale: BotLocale = FALLBACK_LOCALE): ActionRowBuilder<ButtonBuilder> {
  return buildCaseTargetRow(userId, locale);
}

export async function getMemberCaseFooterLabel(guild: Guild, userId: string, locale?: BotLocale): Promise<string> {
  const profile = await prisma.memberProfile.findUnique({
    where: {
      guildId_userId: {
        guildId: guild.id,
        userId,
      },
    },
  });

  return profile?.userTag ?? m.y4_memberCase_user_fallback({ id: userId }, { locale: locale ?? await resolveGuildLocale(guild.id, guild.preferredLocale) });
}

type DeletedLine = { id: string; channelId: string; content: string; at: number; attachmentCount: number };

/** Cache /snipe (30 min) puis journal des messages s'il est actif, dédoublonnés. */
async function getRecentDeletedMessages(guildId: string, userId: string, limit = 3): Promise<DeletedLine[]> {
  const cached: DeletedLine[] = getAuthorDeletedSnipes(guildId, userId, limit).map((e) => ({
    id: e.messageId, channelId: e.channelId, content: e.content, at: e.at, attachmentCount: e.attachmentCount,
  }));
  const logged = await prisma.messageLog.findMany({
    where: { guildId, authorId: userId, deletedAt: { not: null } },
    orderBy: { deletedAt: 'desc' },
    take: limit,
    select: { messageId: true, channelId: true, content: true, deletedAt: true, hasAttachment: true },
  }).catch(() => []);
  const byId = new Map(cached.map((line) => [line.id, line]));
  for (const row of logged) {
    if (!byId.has(row.messageId)) {
      byId.set(row.messageId, { id: row.messageId, channelId: row.channelId, content: row.content, at: row.deletedAt?.getTime() ?? 0, attachmentCount: row.hasAttachment ? 1 : 0 });
    }
  }
  return [...byId.values()].sort((a, b) => b.at - a.at).slice(0, limit);
}

/**
 * Fiche modération compacte de `/casier fiche` : sanctions, note, comptes liés,
 * derniers messages supprimés et âge du compte. Sans onglets ni boutons de
 * sanction, pour pouvoir être rendue publique telle quelle.
 */
export async function buildMemberSheet(guild: Guild, userId: string, locale: BotLocale, opts: { public: boolean }): Promise<ContainerBuilder> {
  const [context, deleted] = await Promise.all([
    fetchGuildUserContext(guild, userId, locale, 0),
    getRecentDeletedMessages(guild.id, userId),
  ]);
  const identity = getCaseIdentity(context);
  const { profile, user, member } = context;
  const when = (ms: number | null | undefined) => (ms
    ? `<t:${Math.floor(ms / 1000)}:d> (<t:${Math.floor(ms / 1000)}:R>)`
    : m.mt_sheet_unknown({}, { locale }));

  const status = member
    ? m.mt_sheet_status_member({}, { locale })
    : context.banned ? m.mt_sheet_status_banned({}, { locale }) : m.mt_sheet_status_left({}, { locale });
  const container = new ContainerBuilder().setAccentColor(context.banned ? 0xd62828 : 0x6366f1);
  const header = `### ${identity.displayName}\n<@${identity.userId}> (\`${identity.username}\`) · ${status}\n`
    + `${E.calendar} **${m.mt_sheet_account_created({}, { locale })}** ${when(user?.createdTimestamp ?? profile?.accountCreatedAt?.getTime())}\n`
    + `${E.clock} **${m.mt_sheet_joined({}, { locale })}** ${when(member?.joinedTimestamp ?? profile?.guildJoinedAt?.getTime())}`;
  if (identity.avatarUrl) container.addSectionComponents(sectionOld(header, thumbnailOld(identity.avatarUrl)));
  else container.addTextDisplayComponents(text(header));
  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));

  const breakdown = Object.entries(context.sanctionsBreakdown)
    .filter(([, count]) => count > 0)
    .map(([type, count]) => `${CROSS_SERVER_TYPE_LABELS[type as SanctionType]} ×${count}`)
    .join(' · ');
  const recent = context.sanctions.slice(0, 3).map((s) => (
    `${E[SANCTION_TYPE_EMOJI_KEY[s.type]] ?? E.moderation} **${CROSS_SERVER_TYPE_LABELS[s.type]}** · ${truncate(s.reason, 60)} · <t:${Math.floor(s.createdAt.getTime() / 1000)}:R>`
  ));
  container.addTextDisplayComponents(text([
    `**${E.moderation} ${m.mt_sheet_sanctions({ count: String(context.sanctionsTotal) }, { locale })}**${breakdown ? ` \`${breakdown}\`` : ''}`,
    recent.length > 0 ? recent.join('\n') : `*${m.mt_sheet_no_sanctions({}, { locale })}*`,
  ].join('\n')));

  container.addTextDisplayComponents(text(
    `**📝 ${m.mt_sheet_note({}, { locale })}**\n${profile?.moderatorNote ? `> ${truncate(profile.moderatorNote, 400).replace(/\n/g, '\n> ')}` : `*${m.mt_sheet_no_note({}, { locale })}*`}`,
  ));

  if (context.linkedUserIds.length > 0) {
    const linked = context.linkedUserIds.slice(0, 5).map((id) => `<@${id}>`).join(' · ');
    container.addTextDisplayComponents(text(`**${E.link} ${m.mt_sheet_linked({ count: String(context.linkedUserIds.length) }, { locale })}**\n${linked}`));
  }

  const deletedLines = deleted.map((line) => {
    const body = line.content.trim() ? truncate(line.content.replace(/\s+/g, ' '), 120) : '';
    const files = line.attachmentCount > 0 ? ` 📎${line.attachmentCount}` : '';
    return `<#${line.channelId}> · <t:${Math.floor(line.at / 1000)}:R>${files}\n> ${body || '-'}`;
  });
  container.addTextDisplayComponents(text(
    `**🗑️ ${m.mt_sheet_deleted({}, { locale })}**\n${deletedLines.length > 0 ? deletedLines.join('\n') : `*${m.mt_sheet_no_deleted({}, { locale })}*`}`,
  ));

  container.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));
  container.addTextDisplayComponents(text(`-# \`ID\` \`${identity.userId}\``));

  if (!opts.public) {
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`modtools:sheet:public:${identity.userId}`).setLabel(m.mt_sheet_make_public({}, { locale })).setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`case:open:${identity.userId}`).setLabel(m.mt_sheet_open_case({}, { locale })).setEmoji(E.moderation).setStyle(ButtonStyle.Secondary),
    ));
  }
  return container;
}
