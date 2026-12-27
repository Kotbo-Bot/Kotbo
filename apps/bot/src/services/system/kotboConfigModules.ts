/** Module du dashboard auquel appartient chaque table ou champ d'une sauvegarde Kotbo. */

/** Tables rattachées à un module. Celles qui n'y sont pas relèvent des réglages généraux. */
const MODULE_MODELS: Readonly<Record<string, readonly string[]>> = {
  analytics: ['GhostAnalyzerConfig', 'AnalyticsAlertRule', 'AnalyticsReportSchedule', 'AnalyticsSavedView', 'AnalyticsAnnotation'],
  archipelago: ['ArchipelagoConfig'],
  auto_responses: ['AutoResponse'],
  auto_thread: ['TempVoiceAccessRequestConfig', 'TempVoiceModPermissionsConfig', 'AutoThreadConfig', 'ThreadPanel', 'StickyMessage'],
  automod: ['AegisConfig', 'AutoModConfig', 'SpamDetectionConfig', 'BannedWord'],
  ban_appeals: ['BanAppealConfig', 'BanAppealBlacklist'],
  birthdays: ['BirthdayConfig'],
  channel_health: ['ChannelHealthConfig'],
  codepolice: ['CodePoliceRule'],
  custom_forms: ['CustomForm'],
  doing_lists: ['DoingList', 'DoingListColumn'],
  drops: ['DropConfig'],
  economy: [
    'EconomyConfig', 'RpgTowerConfig', 'RpgClanTowerConfig', 'RpgItem', 'RpgRecipe', 'RpgMonster', 'RpgTitle', 'RpgQuest',
    'RpgRaidBoss', 'RpgFish', 'RpgFishBookReward', 'RpgDungeon', 'RpgAdventureEvent', 'RpgTowerReward',
    'ShopSettings', 'ShopOffer', 'ShopPromoCode',
  ],
  giveaways: ['GiveawayConfig', 'GiveawayConfigPreset', 'GiveawayTemplate'],
  leveling: ['LevelConfig', 'RankedConfig', 'LevelRoleReward', 'AutoLeaderboard', 'RankedTierRole'],
  logs: ['AuditLoggerConfig', 'GuildLogEventConfig'],
  news: ['NewsCategoryConfig', 'GithubRepoFollow', 'HuggingFaceFollow', 'Feed'],
  quests: ['QuestDefinition'],
  raid_protection: ['RaidProtectionConfig'],
  reaction_roles: ['ReactionRoleMenu'],
  recruitment: ['RecruitmentForm', 'RecruitmentPanel'],
  regulation: ['GuildRegulationArticle'],
  sanctions: ['SanctionTable'],
  site: ['CommunitySite', 'SitePage', 'SiteForumCategory', 'SiteVoteSite'],
  staff_directory: ['StaffMember', 'StaffListPanel', 'StaffProcedure'],
  staff_roles: ['StaffHierarchy', 'StaffRole'],
  starboard: ['StarboardConfig'],
  tickets: ['TicketMacro'],
  tutoring: ['TutoringConfig', 'TutoringItem', 'SimulationConfig', 'SimulationScenario'],
  twitch: ['TwitchChannelFollow'],
  welcome_goodbye: ['WelcomeConfig', 'WelcomeThreadConfig', 'WelcomeThreadStep', 'WelcomeMenuPage', 'WelcomeExperiment'],
  workflows: ['Workflow'],
  youtube: ['YoutubeChannelFollow'],
};

/** Champs de la ligne Guild, par préfixe : elle porte les réglages de plusieurs modules. */
const GUILD_FIELD_MODULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^ticket/, 'tickets'],
  [/^(clan|bet)/, 'clans'],
  [/^drop/, 'drops'],
  [/^(nickname|nickMod)/, 'nickname_moderation'],
  [/^(log|messageLogging)/, 'logs'],
  [/^verification/, 'security_verification'],
  [/^honeypot/, 'raid_protection'],
  [/^tempVoice/, 'auto_thread'],
  [/^(funConfession|confession)/, 'confessions'],
  [/^fun/, 'fun'],
  [/^digest/, 'digest'],
  [/^recruitment/, 'recruitment'],
  [/^regulation/, 'regulation'],
];

export const GENERAL_MODULE = 'settings';

const MODULE_BY_MODEL = new Map(
  Object.entries(MODULE_MODELS).flatMap(([module, models]) => models.map((model) => [model, module] as const)),
);

export const mappedModels = (): string[] => [...MODULE_BY_MODEL.keys()];

export const moduleOfModel = (model: string): string => MODULE_BY_MODEL.get(model) ?? GENERAL_MODULE;

export const moduleOfGuildField = (field: string): string =>
  GUILD_FIELD_MODULES.find(([pattern]) => pattern.test(field))?.[1] ?? GENERAL_MODULE;
