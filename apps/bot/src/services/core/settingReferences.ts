/**
 * Reglages qui visent un salon ou un role supprime, signales sur l'accueil.
 *
 * Un module dont le salon a disparu se tait sans prevenir : l'annonce ne part
 * pas, le role n'est pas donne. Un module eteint ne produit rien, sa cible
 * supprimee ne gene personne tant qu'il ne tourne pas.
 */
import type { Prisma } from '@prisma/client';
import type { Guild as DiscordGuild } from 'discord.js';
import { MODULE_REGISTRY } from '@kotbo/contracts';
import prisma from '../../utils/db.js';
import type { ModuleStates } from './moduleGate.js';

type ReferenceKind = 'channel' | 'role';

/** `target` : identifiant Discord du salon ou du role disparu. */
export type BrokenReference = { id: string; label: string; href: string; target: string };

export type ReferenceCandidate = {
  key: string;
  kind: ReferenceKind;
  value: string | null | undefined;
  label: string;
  href: string;
  /** Module sans lequel le reglage ne sert pas. */
  module?: string;
};

/** Réglage d'une page : `active` porte son interrupteur, allumé quand il n'en a pas. */
type ReferenceEntry = [key: string, kind: ReferenceKind, value: string | null | undefined, label: string, active?: boolean];

/**
 * Colonnes de `Guild` qui designent un salon ou un role Discord. Liste tenue a
 * la main : `youtubeChannelId` porte une chaine YouTube, pas un salon, et
 * d'autres colonnes ne servent plus. `enabledBy` nomme l'interrupteur propre au
 * reglage, quand il en a un en plus de son module.
 */
const GUILD_REFERENCES = [
  { field: 'logChannelId', kind: 'channel', label: 'Salon de logs', href: '/logs/config', module: 'logs' },
  { field: 'sanctionAlertChannelId', kind: 'channel', label: 'Salon des alertes de sanction', href: '/security/sanctions/settings', module: 'sanctions' },
  { field: 'moderatorRoleId', kind: 'role', label: 'Rôle modérateur', href: '/security/sanctions/settings' },
  { field: 'baseStaffRoleId', kind: 'role', label: 'Rôle staff de base', href: '/management/salons' },
  { field: 'chiefStaffRoleId', kind: 'role', label: 'Rôle chef du staff', href: '/management/salons' },
  { field: 'regulationChannelId', kind: 'channel', label: 'Salon du règlement', href: '/regulation', module: 'regulation' },
  { field: 'regulationRoleId', kind: 'role', label: 'Rôle du règlement', href: '/regulation', module: 'regulation' },
  { field: 'publicChannelId', kind: 'channel', label: "Salon d'accueil", href: '/announcement/welcome' },
  { field: 'configChannelId', kind: 'channel', label: 'Salon de configuration', href: '/management/salons' },
  { field: 'staffAnnouncementChannelId', kind: 'channel', label: 'Salon des annonces staff', href: '/management/salons' },
  { field: 'meetingAnnouncementChannelId', kind: 'channel', label: 'Salon des annonces de réunion', href: '/planning/meeting', module: 'meetings' },
  { field: 'meetingVoiceChannelId', kind: 'channel', label: 'Salon vocal des réunions', href: '/planning/meeting', module: 'meetings' },
  { field: 'eventAnnouncementChannelId', kind: 'channel', label: 'Salon des annonces d’événements', href: '/events', module: 'events' },
  { field: 'newsChannelId', kind: 'channel', label: 'Salon des actualités', href: '/news/configs', module: 'news' },
  { field: 'digestChannelId', kind: 'channel', label: 'Salon du résumé', href: '/management/salons', module: 'digest' },
  { field: 'ticketCategoryId', kind: 'channel', label: 'Catégorie des tickets', href: '/tickets/config', module: 'tickets' },
  { field: 'ticketChannelId', kind: 'channel', label: 'Salon du panneau de tickets', href: '/tickets/config', module: 'tickets' },
  { field: 'ticketStaffRoleId', kind: 'role', label: 'Rôle staff des tickets', href: '/tickets/config', module: 'tickets' },
  { field: 'ticketLogChannelId', kind: 'channel', label: 'Salon de logs des tickets', href: '/tickets/config', module: 'tickets' },
  { field: 'ticketApprovalChannelId', kind: 'channel', label: 'Salon de validation des tickets', href: '/tickets/config', module: 'tickets' },
  { field: 'ticketArchiveCategoryId', kind: 'channel', label: "Catégorie d'archive des tickets", href: '/tickets/config', module: 'tickets' },
  { field: 'recruitmentCategoryId', kind: 'channel', label: 'Catégorie du recrutement', href: '/recruitment', module: 'recruitment' },
  { field: 'recruitmentLogChannelId', kind: 'channel', label: 'Salon de logs du recrutement', href: '/recruitment', module: 'recruitment' },
  { field: 'verificationChannelId', kind: 'channel', label: 'Salon de vérification', href: '/security/accounts/verification', module: 'security_verification' },
  { field: 'verificationRoleId', kind: 'role', label: 'Rôle vérifié', href: '/security/accounts/verification', module: 'security_verification' },
  { field: 'verificationLogChannelId', kind: 'channel', label: 'Salon de logs de vérification', href: '/security/accounts/verification', module: 'security_verification' },
  { field: 'tempVoiceChannelId', kind: 'channel', label: 'Salon des vocaux temporaires', href: '/channels-management/temp-voice', enabledBy: 'tempVoiceEnabled' },
  { field: 'tempVoiceCategoryId', kind: 'channel', label: 'Catégorie des vocaux temporaires', href: '/channels-management/temp-voice', enabledBy: 'tempVoiceEnabled' },
  { field: 'economyChannelId', kind: 'channel', label: "Salon de l'économie", href: '/economy/config', module: 'economy' },
  { field: 'dropChannelId', kind: 'channel', label: 'Salon des drops', href: '/drops', module: 'drops' },
  { field: 'dropMentionRoleId', kind: 'role', label: 'Rôle mentionné par les drops', href: '/drops', module: 'drops' },
  { field: 'clanAnnouncementChannelId', kind: 'channel', label: 'Clans · salon des annonces de saison', href: '/clans/seasons', module: 'clans' },
  { field: 'clanPointsFeedChannelId', kind: 'channel', label: 'Clans · salon du flux des points', href: '/clans/points', module: 'clans' },
  { field: 'betChannelId', kind: 'channel', label: 'Paris de clan · salon des paris', href: '/clans/bets', module: 'clans', enabledBy: 'betsEnabled' },
  { field: 'betAnnouncementChannelId', kind: 'channel', label: 'Paris de clan · salon des annonces', href: '/clans/bets', module: 'clans', enabledBy: 'betsEnabled' },
  { field: 'honeypotChannelId', kind: 'channel', label: 'Salon piège', href: '/channels-management/honeypot', enabledBy: 'honeypotEnabled' },
  { field: 'funCountingChannelId', kind: 'channel', label: 'Salons de jeu · comptage', href: '/fun/settings', module: 'fun' },
  { field: 'funOneWordStoryChannelId', kind: 'channel', label: 'Salons de jeu · histoire en un mot', href: '/fun/settings', module: 'fun' },
  { field: 'funGuessNumberChannelId', kind: 'channel', label: 'Salons de jeu · nombre mystère', href: '/fun/settings', module: 'fun' },
  { field: 'funWordChainChannelId', kind: 'channel', label: 'Salons de jeu · chaîne de mots', href: '/fun/settings', module: 'fun' },
  { field: 'funEmojiRiddleChannelId', kind: 'channel', label: 'Salons de jeu · énigme en émojis', href: '/fun/settings', module: 'fun' },
  { field: 'funNeverSayChannelId', kind: 'channel', label: 'Salons de jeu · mot interdit', href: '/fun/settings', module: 'fun' },
  { field: 'funEmojiOnlyChannelId', kind: 'channel', label: 'Salons de jeu · émojis seulement', href: '/fun/settings', module: 'fun' },
  { field: 'funImageOfDayChannelId', kind: 'channel', label: 'Salons de jeu · image du jour', href: '/fun/settings', module: 'fun' },
  { field: 'funConfessionChannelId', kind: 'channel', label: 'Confessions · salon', href: '/confessions/settings', module: 'confessions' },
  { field: 'funConfessionLogChannelId', kind: 'channel', label: 'Confessions · salon du staff', href: '/confessions/settings', module: 'confessions' },
] as const satisfies ReadonlyArray<{
  field: string;
  kind: ReferenceKind;
  label: string;
  href: string;
  module?: string;
  enabledBy?: string;
}>;

type GuildReference = (typeof GUILD_REFERENCES)[number];
type GuildReferenceField = GuildReference['field'] | Extract<GuildReference, { enabledBy: string }>['enabledBy'];

const GUILD_REFERENCE_SELECT = {
  ...(Object.fromEntries(
    GUILD_REFERENCES.flatMap((reference) => [reference.field, ...('enabledBy' in reference ? [reference.enabledBy] : [])])
      .map((field) => [field, true]),
  ) as Record<GuildReferenceField, true>),
  betsEnabled: true,
  betSeasonRewardEnabled: true,
  betSeasonRewardRoleId: true,
  betResolverRoleIds: true,
  clanRewardLeaderRole: true,
  clans: { select: { id: true, name: true, roleId: true, leaderRoleId: true, generalChannelId: true } },
  welcomeConfig: {
    select: {
      welcomeEnabled: true, welcomeChannelId: true,
      leaveEnabled: true, leaveChannelId: true,
      boostEnabled: true, boostChannelId: true,
      joinRoleId: true,
      tagAutoRoleEnabled: true, tagAutoRoleId: true,
      statusScanEnabled: true, statusScanRoleId: true,
    },
  },
  welcomeThreadConfig: { select: { enabled: true, channelId: true } },
  starboardConfig: { select: { channelId: true } },
  birthdayConfig: { select: { channelId: true, roleId: true, reminderChannelId: true, calendarChannelId: true, giftRoleId: true } },
  levelConfig: { select: { levelUpChannelId: true } },
  levelRoleRewards: { select: { id: true, level: true, roleId: true } },
  archipelagoConfig: { select: { announceChannelId: true } },
  newsCategoryConfigs: { select: { id: true, category: true, channelId: true } },
  youtubeFollows: { select: { id: true, channelName: true, discordChannelId: true } },
  twitchFollows: { select: { id: true, streamerName: true, discordChannelId: true } },
  githubFollows: { select: { id: true, repo: true, discordChannelId: true } },
  huggingFaceFollows: { select: { id: true, target: true, discordChannelId: true } },
  raidProtectionConfig: {
    select: {
      captchaEnabled: true, captchaChannelId: true, captchaUnverifiedRoleId: true, captchaVerifiedRoleId: true, captchaLogChannelId: true,
      antiRaidEnabled: true, antiRaidAlertChannelId: true,
      accountAgeGuardEnabled: true, accountAgeAlertChannelId: true,
      scamFilterEnabled: true, scamFilterAlertChannelId: true,
      inviteGuardEnabled: true, inviteAlertChannelId: true,
      reportsEnabled: true, reportsChannelId: true, reportsModRoleId: true,
    },
  },
  modTransparencyConfig: { select: { recapEnabled: true, recapChannelId: true, modlogEnabled: true, modlogChannelId: true } },
  economyConfig: {
    select: {
      rpgEnabled: true, firstKillAnnounce: true, firstKillChannelId: true,
      raidEnabled: true, raidChannelId: true, raidRoleId: true,
      blackMarketEnabled: true, blackMarketAnnounce: true, blackMarketChannelId: true, blackMarketRoleId: true,
      marketAnnounceChannelId: true,
    },
  },
} satisfies Prisma.GuildSelect;

export type GuildReferenceRow = Prisma.GuildGetPayload<{ select: typeof GUILD_REFERENCE_SELECT }>;

/** Tous les reglages du serveur qui visent un salon ou un role, interrupteurs compris. */
export function guildReferenceCandidates(guild: GuildReferenceRow): ReferenceCandidate[] {
  const candidates: ReferenceCandidate[] = GUILD_REFERENCES
    .filter((reference) => !('enabledBy' in reference) || guild[reference.enabledBy] === true)
    .map((reference) => ({ ...reference, key: reference.field, value: guild[reference.field] }));

  /** Ajoute les reglages d'une meme page, sauf ceux dont l'interrupteur est coupe. */
  const add = (
    source: { prefix: string; name: string; href: string; module?: string },
    entries: ReferenceEntry[],
  ) => {
    for (const [key, kind, value, label, active = true] of entries) {
      if (active) candidates.push({ key: `${source.prefix}:${key}`, kind, value, label: `${source.name} · ${label}`, href: source.href, module: source.module });
    }
  };

  for (const clan of guild.clans) {
    add({ prefix: `clan:${clan.id}`, name: `Clan ${clan.name}`, href: '/clans', module: 'clans' }, [
      ['role', 'role', clan.roleId, 'rôle du clan'],
      ['leader', 'role', clan.leaderRoleId, 'rôle du chef', guild.clanRewardLeaderRole],
      ['hq', 'channel', clan.generalChannelId, 'QG'],
    ]);
  }
  add({ prefix: 'bets', name: 'Paris de clan', href: '/clans/bets', module: 'clans' }, [
    ['season-reward', 'role', guild.betSeasonRewardRoleId, 'rôle du meilleur parieur', guild.betsEnabled && guild.betSeasonRewardEnabled],
    ...guild.betResolverRoleIds.map((id): ReferenceEntry => [`resolver:${id}`, 'role', id, "rôle d'arbitre", guild.betsEnabled]),
  ]);

  const welcome = guild.welcomeConfig;
  const welcomeModule = 'welcome_goodbye';
  add({ prefix: 'welcome', name: 'Bienvenue', href: '/announcement/welcome', module: welcomeModule }, [
    ['channel', 'channel', welcome?.welcomeChannelId, 'salon', welcome?.welcomeEnabled],
  ]);
  add({ prefix: 'leave', name: 'Départ', href: '/announcement/leave', module: welcomeModule }, [
    ['channel', 'channel', welcome?.leaveChannelId, 'salon', welcome?.leaveEnabled],
  ]);
  add({ prefix: 'boost', name: 'Boost', href: '/announcement/boost', module: welcomeModule }, [
    ['channel', 'channel', welcome?.boostChannelId, 'salon', welcome?.boostEnabled],
  ]);
  add({ prefix: 'autoroles', name: 'Rôles automatiques', href: '/announcement/autoroles', module: welcomeModule }, [
    ['join', 'role', welcome?.joinRoleId, "rôle d'arrivée"],
    ['tag', 'role', welcome?.tagAutoRoleId, 'rôle du tag', welcome?.tagAutoRoleEnabled],
    ['status', 'role', welcome?.statusScanRoleId, 'rôle du statut', welcome?.statusScanEnabled],
  ]);
  add({ prefix: 'welcome-thread', name: 'Fil de bienvenue', href: '/announcement/thread', module: welcomeModule }, [
    ['channel', 'channel', guild.welcomeThreadConfig?.channelId, 'salon', guild.welcomeThreadConfig?.enabled],
  ]);

  add({ prefix: 'starboard', name: 'Starlight', href: '/starboard/settings', module: 'starboard' }, [
    ['channel', 'channel', guild.starboardConfig?.channelId, 'salon'],
  ]);

  const birthdays = guild.birthdayConfig;
  add({ prefix: 'birthdays', name: 'Anniversaires', href: '/birthdays/announcement', module: 'birthdays' }, [
    ['channel', 'channel', birthdays?.channelId, 'salon des annonces'],
  ]);
  add({ prefix: 'birthdays', name: 'Anniversaires', href: '/birthdays/rewards', module: 'birthdays' }, [
    ['role', 'role', birthdays?.roleId, 'rôle du jour'],
    ['gift', 'role', birthdays?.giftRoleId, 'rôle offert'],
  ]);
  add({ prefix: 'birthdays', name: 'Anniversaires', href: '/birthdays/members', module: 'birthdays' }, [
    ['reminder', 'channel', birthdays?.reminderChannelId, 'salon du rappel au staff'],
    ['calendar', 'channel', birthdays?.calendarChannelId, 'salon du calendrier'],
  ]);

  const levelUp = guild.levelConfig?.levelUpChannelId;
  add({ prefix: 'leveling', name: 'Niveaux', href: '/leveling/annonces', module: 'leveling' }, [
    // « DM » et « current » sont des modes d'envoi, pas des salons.
    ['level-up', 'channel', levelUp, 'salon des passages de niveau', levelUp !== 'DM' && levelUp !== 'current'],
  ]);
  add({ prefix: 'leveling-reward', name: 'Niveaux', href: '/leveling/progression', module: 'leveling' },
    guild.levelRoleRewards.map((reward) => [reward.id, 'role', reward.roleId, `rôle du niveau ${reward.level}`]));

  add({ prefix: 'archipelago', name: "L'Archipel", href: '/archipelago', module: 'archipelago' }, [
    ['channel', 'channel', guild.archipelagoConfig?.announceChannelId, 'salon des annonces'],
  ]);

  add({ prefix: 'news', name: 'Actualités', href: '/news/configs', module: 'news' },
    guild.newsCategoryConfigs.map((config) => [config.id, 'channel', config.channelId, `salon « ${config.category} »`]));

  add({ prefix: 'youtube', name: 'YouTube', href: '/social-networks/youtube', module: 'youtube' },
    guild.youtubeFollows.map((follow) => [follow.id, 'channel', follow.discordChannelId, `salon de ${follow.channelName}`]));
  add({ prefix: 'twitch', name: 'Twitch', href: '/social-networks/twitch', module: 'twitch' },
    guild.twitchFollows.map((follow) => [follow.id, 'channel', follow.discordChannelId, `salon de ${follow.streamerName}`]));
  add({ prefix: 'github', name: 'GitHub', href: '/social-networks/github', module: 'social_networks' },
    guild.githubFollows.map((follow) => [follow.id, 'channel', follow.discordChannelId, `salon de ${follow.repo}`]));
  add({ prefix: 'huggingface', name: 'Hugging Face', href: '/social-networks/huggingface', module: 'social_networks' },
    guild.huggingFaceFollows.map((follow) => [follow.id, 'channel', follow.discordChannelId, `salon de ${follow.target}`]));

  const raid = guild.raidProtectionConfig;
  const transparency = guild.modTransparencyConfig;
  add({ prefix: 'captcha', name: 'Captcha', href: '/security/anti-raid/captcha', module: 'raid_protection' }, [
    ['channel', 'channel', raid?.captchaChannelId, 'salon', raid?.captchaEnabled],
    ['unverified', 'role', raid?.captchaUnverifiedRoleId, 'rôle non vérifié', raid?.captchaEnabled],
    ['verified', 'role', raid?.captchaVerifiedRoleId, 'rôle vérifié', raid?.captchaEnabled],
    ['log', 'channel', raid?.captchaLogChannelId, 'salon de logs', raid?.captchaEnabled],
  ]);
  add({ prefix: 'raid', name: 'Anti-raid', href: '/security/anti-raid', module: 'raid_protection' }, [
    ['alert', 'channel', raid?.antiRaidAlertChannelId, 'salon des alertes', raid?.antiRaidEnabled],
    ['account-age', 'channel', raid?.accountAgeAlertChannelId, 'salon des comptes récents', raid?.accountAgeGuardEnabled],
  ]);
  add({ prefix: 'scams', name: 'Anti-raid', href: '/security/anti-raid/scams', module: 'raid_protection' }, [
    ['alert', 'channel', raid?.scamFilterAlertChannelId, 'salon des arnaques', raid?.scamFilterEnabled],
    ['recap', 'channel', transparency?.recapChannelId, 'salon du bilan de modération', transparency?.recapEnabled],
    ['modlog', 'channel', transparency?.modlogChannelId, 'salon du journal public', transparency?.modlogEnabled],
  ]);
  add({ prefix: 'invites', name: 'Anti-raid', href: '/security/anti-raid/invites', module: 'raid_protection' }, [
    ['alert', 'channel', raid?.inviteAlertChannelId, 'salon des invitations', raid?.inviteGuardEnabled],
  ]);
  add({ prefix: 'reports', name: 'Signalements', href: '/security/anti-raid/scams', module: 'raid_protection' }, [
    ['channel', 'channel', raid?.reportsChannelId, 'salon', raid?.reportsEnabled],
    ['mod', 'role', raid?.reportsModRoleId, 'rôle prévenu', raid?.reportsEnabled],
  ]);

  const economy = guild.economyConfig;
  add({ prefix: 'rpg', name: 'RPG', href: '/economy/config', module: 'economy' }, [
    ['first-kill', 'channel', economy?.firstKillChannelId, 'salon des premières victoires', economy?.rpgEnabled && economy.firstKillAnnounce !== 'NONE'],
  ]);
  add({ prefix: 'raid-boss', name: 'Boss de raid', href: '/rpg/raid', module: 'economy' }, [
    ['channel', 'channel', economy?.raidChannelId, 'salon', economy?.rpgEnabled && economy.raidEnabled],
    ['role', 'role', economy?.raidRoleId, 'rôle prévenu', economy?.rpgEnabled && economy.raidEnabled],
  ]);
  const blackMarketAnnounced = economy?.blackMarketEnabled === true && economy.blackMarketAnnounce !== 'NONE';
  add({ prefix: 'black-market', name: 'Marché noir', href: '/economy/blackmarket', module: 'economy' }, [
    ['channel', 'channel', economy?.blackMarketChannelId, 'salon', blackMarketAnnounced],
    ['role', 'role', economy?.blackMarketRoleId, 'rôle prévenu', blackMarketAnnounced && economy?.blackMarketAnnounce === 'CHANNEL_ROLE'],
  ]);
  add({ prefix: 'market', name: 'Hôtel des ventes', href: '/marketplace/settings', module: 'marketplace' }, [
    ['channel', 'channel', economy?.marketAnnounceChannelId, 'salon des annonces'],
  ]);

  return candidates;
}

/** References dont la cible n'existe plus sur le serveur, modules eteints exclus. */
export function findBrokenReferences(
  candidates: ReferenceCandidate[],
  exists: (kind: ReferenceKind, id: string) => boolean,
  modules: ModuleStates = {},
): BrokenReference[] {
  return candidates
    .filter((candidate) => !candidate.module || modules[candidate.module] !== false)
    .filter((candidate) => typeof candidate.value === 'string' && candidate.value.length > 0)
    .filter((candidate) => !exists(candidate.kind, candidate.value as string))
    .map((candidate) => ({ id: candidate.key, label: candidate.label, href: candidate.href, target: candidate.value as string }));
}

export async function collectBrokenReferences(guildId: string, discordGuild: DiscordGuild, modules: ModuleStates): Promise<BrokenReference[]> {
  // Sans la liste des salons, tous passeraient pour supprimés.
  if (discordGuild.channels.cache.size === 0) await discordGuild.channels.fetch().catch(() => null);
  if (discordGuild.channels.cache.size === 0) return [];

  const [guildRow, featureConfigs] = await Promise.all([
    prisma.guild.findUnique({ where: { id: guildId }, select: GUILD_REFERENCE_SELECT }),
    prisma.dashboardFeatureConfig.findMany({
      where: { guildId, enabled: true },
      select: {
        featureKey: true,
        channelId: true,
        secondaryChannelId: true,
        requiredRoleId: true,
        notificationRoleId: true,
      },
    }),
  ]);

  const candidates = guildRow ? guildReferenceCandidates(guildRow) : [];

  const moduleNames = new Map(MODULE_REGISTRY.map((mod) => [mod.key, mod.name]));
  for (const config of featureConfigs) {
    const name = moduleNames.get(config.featureKey) ?? config.featureKey;
    const shared = { href: '/management/salons', module: config.featureKey };
    candidates.push(
      { ...shared, key: `${config.featureKey}:channel`, kind: 'channel', value: config.channelId, label: `${name} · salon` },
      { ...shared, key: `${config.featureKey}:secondary`, kind: 'channel', value: config.secondaryChannelId, label: `${name} · salon secondaire` },
      { ...shared, key: `${config.featureKey}:role`, kind: 'role', value: config.requiredRoleId, label: `${name} · rôle requis` },
      { ...shared, key: `${config.featureKey}:notify`, kind: 'role', value: config.notificationRoleId, label: `${name} · rôle prévenu` },
    );
  }

  return findBrokenReferences(
    candidates,
    (kind, id) => (kind === 'channel' ? discordGuild.channels.cache.has(id) : discordGuild.roles.cache.has(id)),
    modules,
  );
}
