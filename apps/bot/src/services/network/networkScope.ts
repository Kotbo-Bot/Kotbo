/**
 * Réseau de serveurs : un serveur de données unique.
 *
 * Les serveurs d'un réseau partagent les mêmes données (sanctions, tickets,
 * niveaux, RPG, formulaires, événements, hiérarchie staff...). Plutôt que de
 * copier ces tables d'un serveur à l'autre, tout ce qui est écrit ou lu au nom
 * d'un sous-serveur est redirigé vers le `guildId` du serveur principal, dans
 * une extension Prisma (voir `utils/db.ts`).
 *
 * Règle : un modèle indexé par `guildId` est PARTAGÉ par défaut. C'est ce qui
 * fait que les fonctionnalités futures se synchronisent sans qu'on y retouche.
 * Un modèle ne reste propre à chaque serveur que s'il figure dans `LOCAL_MODELS`,
 * c'est-à-dire s'il contient des identifiants Discord (salons, rôles, messages)
 * qui n'ont aucun sens sur un autre serveur, ou des mesures propres au serveur.
 *
 * shortcut: seules les égalités `guildId: "<id>"` sont redirigées (y compris dans
 * les clés composées et les AND/OR/NOT). Un filtre `guildId: { in: [...] }` et
 * les requêtes SQL brutes ne le sont pas ; à revoir si un appelant en a besoin.
 */
import type { PrismaClient } from '@prisma/client';

/** Modèles qui restent propres à chaque serveur du réseau. */
export const LOCAL_MODELS: ReadonlySet<string> = new Set([
  // Réseau, offre et facturation : par serveur, jamais fusionnés.
  'GuildNetworkMember', 'CustomBotConfig', 'BillingConsent', 'BillingEvent', 'BillingInvoice',
  'BillingTrial', 'TestingPeriod', 'GuildLifecycle', 'FeaturedGuild', 'APIKey', 'McpApiKey',
  'McpKeyFeatureAccess', 'AdminPermissionRequest',
  // Accès et réglages du dashboard : liés aux rôles Discord de chaque serveur.
  'DashboardSettings', 'DashboardFeatureConfig', 'DashboardFeatureRoleAccess',
  'DashboardRoleAccess', 'DashboardLayoutPreset', 'DashboardUserSettings', 'DashboardAuditLog',
  'DashboardCommandUsage', 'DashboardTelemetryDailyStat', 'DashboardTelemetryVisitor',
  // Mesures et journaux : chaque serveur garde les siens.
  'AcquisitionEvent', 'AnalyticsAlertEvent', 'AnalyticsAlertRule', 'AnalyticsAnnotation',
  'AnalyticsReportSchedule', 'AnalyticsSavedView', 'AuditEvent', 'ChannelDailyStat',
  'ChannelLinkGroupDailyStat', 'ChannelResponseDailyStat', 'CommandUsageDailyStat',
  'ContentItemDailyStat', 'GuildBoostSnapshot', 'GuildDailyStat', 'GuildHourlyStat',
  'GuildChannelRecord', 'GuildWordStat', 'MemberDailyStat', 'MemberInteractionDailyStat', 'MessageContentDailyStat', 'MassPingStat',
  'MessageLog', 'ModuleActivationStat', 'ModulePerformanceStat', 'ModuleUsageStat',
  'PulseSnapshot', 'ReactionRoleDailyStat', 'SeasonSnapshot', 'SiteDailyStat', 'BoostEvent',
  'AegisHourlyStat', 'AegisMemberDailyStat', 'AegisDetection', 'DiscordAutoModEvent',
  'SecurityVerification', 'MemberHourlyStat', 'MemberGainDailyStat', 'WrappedBaseline',
  'VoiceCoPresenceDailyStat', 'MessageReactionDailyStat', 'ShieldRaidLog',
  'MemberRoleGain', 'StaffGradeChange', 'ServerBackup', 'GuildLogEventConfig', 'AuditLoggerConfig',
  // État Discord éphémère : salons, messages, invitations et panneaux d'un serveur.
  'TempVoiceChannel', 'TempVoiceAccessRequestConfig', 'TempVoiceModPermissionsConfig',
  'ChannelLockdown', 'CaptchaSession', 'GuildInvite', 'MemberInvite', 'InviteApprovalRequest',
  'SuspendedInviter', 'ChannelLinkGroup', 'ChannelLinkGroupMember', 'ChannelLinkInvite', 'PanelThread',
  'ThreadPanel', 'StickyMessage', 'AutoThreadConfig', 'AutoThreadCreated', 'BumpState',
  'ReactionRoleMenu', 'StarboardConfig', 'StarboardEntry', 'WelcomeConfig',
  'WelcomeMessage', 'WelcomeThreadConfig', 'WelcomeThreadCreated', 'WelcomeThreadStep', 'WelcomeMenuPage',
  'WelcomeExperiment', 'WelcomeExperimentAssignment', 'StaffListPanel', 'RecruitmentPanel',
  'Notification', 'NotificationDm', 'NotificationTarget', 'BroadcastDelivery',
  'BroadcastFeedback', 'BroadcastPollVote', 'OutgoingWebhook', 'OutgoingWebhookDelivery',
  'WidgetSubscription', 'ScheduledTask', 'Feed', 'GithubRepoFollow', 'HuggingFaceFollow',
  'TwitchChannelFollow', 'YoutubeChannelFollow', 'AutoLeaderboard', 'GhostPruneRun',
  'GhostAnalyzerConfig', 'MemberRoleSnapshot', 'DiscordExternalGuild',
  // Configurations qui pointent des salons ou rôles Discord propres au serveur.
  'AutoModConfig', 'RaidProtectionConfig', 'SpamDetectionConfig', 'TagAutomodConfig',
  'CallPermissionConfig', 'ChannelHealthConfig', 'LevelConfig', 'LevelRoleReward',
  'RankedTierRole', 'SuggestionConfig', 'GiveawayConfig', 'DropConfig', 'BanAppealConfig',
  'WellbeingConfig', 'RpgClanTowerConfig', 'RpgTowerConfig', 'ArchipelagoConfig', 'ShopRoleGrant',
  'WellbeingBreakGlassLog', 'CommunitySite', 'SiteAsset', 'BirthdayConfig',
  // Chaque serveur du réseau fête et annonce de son côté ; seule la date du membre est partagée.
  'BirthdayCelebration', 'BirthdayAnnouncement',
  // Dossiers confidentiels : seule la cellule de leur serveur les lit. Leurs
  // notes suivent par `caseId`, sans `guildId` à rediriger.
  'WellbeingCase',
  // Signaux de détresse (salons et messages du serveur) : partagés, ils
  // iraient à la cellule du principal.
  'WellbeingDistressSignal',
  // Fiches confidentielles : comme les dossiers, leurs notes suivent par `profileId`.
  'WellbeingProfile',
  // Rôle à retirer d'un membre : le retrait se fait sur le serveur du rôle.
  'WorkflowTemporaryRole',
  // Wrapped : calculé sur les statistiques du serveur et annoncé dans son salon. Partagé, un
  // serveur rattaché montrait les chiffres du principal et passait pour déjà annoncé.
  'WrappedAnnouncement', 'WrappedSnapshot', 'WrappedGuildSetting', 'WrappedSlideReaction',
]);

export function isSynced(model: string): boolean {
  return !LOCAL_MODELS.has(model);
}

/**
 * Groupes qu'un serveur rattaché peut garder pour lui (`GuildNetworkMember.localGroups`).
 * Planning, absences et réunions n'y sont pas : le réseau a un seul planning.
 */
export const SYNC_GROUPS: Record<string, readonly string[]> = {
  moderation: ['Sanction', 'SanctionTable', 'SanctionEvidenceFile', 'SanctionDeletion', 'SanctionReport',
    'BanHygieneRecord', 'BanAppeal', 'BanAppealSanction', 'BanAppealBlacklist', 'MemberJail',
    'MemberReport', 'ReportIncident', 'ReportReporterFlag'],
  staff: ['StaffMember', 'StaffRole', 'StaffHierarchy', 'StaffClearanceLevel', 'StaffOrgCanvas',
    'StaffWarning', 'StaffResignation', 'StaffActivity', 'StaffVoiceSession', 'StaffEvaluation'],
  tickets: ['Ticket', 'TicketBlacklist', 'Transcript', 'TicketMacro', 'TicketKbArticle', 'TicketSatisfaction',
    'TicketStaffSignature', 'TicketGithubIntegration', 'TicketTranscriptStorage'],
  progression: ['MemberLevel', 'XpBoost', 'ActivityRole', 'LevelingSeason', 'RankedConfig', 'RankedMember',
    'RankedRpLog', 'RankedEvent', 'RankedSeasonEntry'],
  economy: ['EconomyConfig', 'RpgProfile', 'RpgItem', 'RpgRecipe', 'RpgGuild', 'RpgAdventureEvent', 'RpgDrop',
    'RpgMonster', 'RpgTitle', 'RpgMonsterFirstKill', 'RpgQuest', 'RpgQuestProgress', 'RpgQuestTeamProgress',
    'RpgRaidBoss', 'RpgRaid', 'RpgRaidAssault', 'RpgArenaRecord', 'RpgArenaMatch', 'RpgCampaignProgress',
    'RpgBattle', 'RpgFishCatch', 'RpgFish', 'RpgFishBookReward', 'RpgFishBookClaim', 'RpgDungeon',
    'RpgDungeonRun', 'RpgBlackMarketSession', 'RpgTowerReward', 'RpgTowerProfile', 'RpgTowerRun',
    'RpgClanTowerEvent', 'ShopSettings', 'ShopOffer', 'ShopOrder', 'ShopPromoCode', 'ShopSubscription',
    'MarketplaceListing', 'MarketplaceTransaction'],
  forms: ['CustomForm', 'CustomFormSubmission', 'RecruitmentCandidature', 'RecruitmentForm', 'Event',
    'CustomEventRegistration', 'EventParticipant', 'EventAdventOpening', 'EventEgg'],
};

const GROUP_OF = new Map(Object.entries(SYNC_GROUPS).flatMap(([group, models]) => models.map((model) => [model, group])));

export interface NetworkLink {
  primary: string;
  localGroups: readonly string[];
}

type Resolve = (guildId: string) => Promise<string>;

function isPlainObject(node: unknown): node is Record<string, unknown> {
  if (!node || typeof node !== 'object') return false;
  const proto = Object.getPrototypeOf(node);
  return proto === Object.prototype || proto === null;
}

function collect(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const n of node) collect(n, out);
    return;
  }
  if (!isPlainObject(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'guildId' && typeof value === 'string') out.add(value);
    else collect(value, out);
  }
}

function apply(node: unknown, map: Map<string, string>): unknown {
  if (Array.isArray(node)) return node.map((n) => apply(n, map));
  if (!isPlainObject(node)) return node;
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    copy[key] = key === 'guildId' && typeof value === 'string'
      ? (map.get(value) ?? value)
      : apply(value, map);
  }
  return copy;
}

/** Renvoie une copie des arguments Prisma où chaque `guildId` pointe le serveur de données. */
export async function redirectGuildIds<T>(args: T, resolve: Resolve): Promise<T> {
  const ids = new Set<string>();
  collect(args, ids);
  if (ids.size === 0) return args;
  const map = new Map<string, string>();
  await Promise.all([...ids].map(async (id) => map.set(id, await resolve(id))));
  return apply(args, map) as T;
}

const stamp = (row: unknown): unknown =>
  isPlainObject(row) && typeof row.guildId === 'string' && row.originGuildId === undefined
    ? { ...row, originGuildId: row.guildId }
    : row;

/**
 * Sur les modèles qui portent `originGuildId`, une création note le serveur
 * demandeur avant la redirection : c'est lui qu'afficheront les listes du réseau.
 * shortcut: seules les créations avec `guildId` en clair sont marquées (pas la forme `guild: { connect }`).
 */
export function stampOrigin<T>(args: T, operation: string): T {
  if (!isPlainObject(args)) return args;
  if (operation === 'create') return { ...args, data: stamp(args.data) } as T;
  if (operation === 'createMany' || operation === 'createManyAndReturn') {
    const data = Array.isArray(args.data) ? args.data.map(stamp) : stamp(args.data);
    return { ...args, data } as T;
  }
  if (operation === 'upsert') return { ...args, create: stamp(args.create) } as T;
  return args;
}

const TTL_MS = 30_000;
const cache = new Map<string, { link: NetworkLink | null; at: number }>();

/** Lien réseau d'un serveur, ou `null` s'il est hors réseau ou principal. */
export async function lookupNetworkLink(client: Pick<PrismaClient, 'guildNetworkMember'>, guildId: string): Promise<NetworkLink | null> {
  const row = await client.guildNetworkMember.findFirst({
    where: { guildId },
    select: {
      role: true,
      localGroups: true,
      network: { select: { members: { where: { role: 'PRIMARY' }, select: { guildId: true }, take: 1 } } },
    },
  });
  const primary = row && row.role !== 'PRIMARY' ? row.network.members[0]?.guildId : undefined;
  return primary ? { primary, localGroups: row!.localGroups } : null;
}

/**
 * Serveur principal de chaque serveur en réseau, principal compris. Un filtre
 * `guildId: { in }` n'est pas redirigé : qui balaie ses serveurs doit y ajouter
 * leurs principaux.
 */
export async function primaryGuilds(client: Pick<PrismaClient, 'guildNetworkMember'>, guildIds: string[]): Promise<Map<string, string>> {
  const links = await client.guildNetworkMember.findMany({
    where: { guildId: { in: guildIds } },
    select: {
      guildId: true,
      network: { select: { members: { where: { role: 'PRIMARY' }, select: { guildId: true }, take: 1 } } },
    },
  });
  const primaries = new Map<string, string>();
  for (const { guildId, network } of links) {
    if (network.members[0]) primaries.set(guildId, network.members[0].guildId);
  }
  return primaries;
}

/**
 * Serveur de données d'un serveur pour un modèle : lui-même s'il est hors réseau,
 * principal, ou s'il garde ce groupe pour lui ; sinon le principal. Un échec de
 * lecture retombe sur le serveur lui-même (sans le mettre en cache) pour ne
 * jamais bloquer une requête.
 */
export async function resolveDataGuild(
  guildId: string,
  model: string,
  lookup: (guildId: string) => Promise<NetworkLink | null>,
): Promise<string> {
  let hit = cache.get(guildId);
  if (!hit || Date.now() - hit.at >= TTL_MS) {
    try {
      hit = { link: await lookup(guildId), at: Date.now() };
      cache.set(guildId, hit);
    } catch {
      return guildId;
    }
  }
  const group = GROUP_OF.get(model);
  if (!hit.link || (group && hit.link.localGroups.includes(group))) return guildId;
  return hit.link.primary;
}

/** À appeler quand un serveur rejoint ou quitte un réseau. */
export function invalidateNetworkScope(): void {
  cache.clear();
}
