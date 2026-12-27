import { type Client } from 'discord.js';
import cron from 'node-cron';
import prisma from '../utils/db.js';
import { scanGuildMembersForYoungAccounts, JOIN_TO_ACCOUNT_CREATION_PROXIMITY_MS } from '../services/moderation/dcDetectionService.js';
import { processScheduledSanctions, checkMissingReports } from '../services/moderation/sanctionService.js';
import { processMeetingNotifications } from '../services/staff/staffLeadershipService.js';
import { logger } from '../utils/logger.js';
import pLimit from 'p-limit';
import { runActivitySnapshot } from './advancedLogs.js';
import { enqueueBackgroundJob, registerBackgroundJobHandlers, type BackgroundJobName } from '../infra/queues/backgroundQueue.js';
import { captureException } from '../observability/sentry.js';
import { checkYoutubeFollows } from '../services/integrations/youtubeService.js';
import { checkTwitchFollows } from '../services/integrations/twitchService.js';
import { checkGithubFollows } from '../services/integrations/githubService.js';
import { checkHuggingFaceFollows } from '../services/integrations/huggingFaceService.js';
import { initializeDatabaseBackup } from '../services/system/databaseBackupService.js';
import { processCloseRequests, processInactivityClosures } from '../services/features/ticketCloseRequestService.js';
import { checkTicketInactivity } from '../services/features/ticketService.js';
import { checkTicketStaffReminders } from '../services/features/ticketStaffReminder.js';
import { checkTicketSla } from '../services/features/ticketSlaService.js';
import { checkExpiredGiveaways } from '../services/features/giveawayService.js';
import { refreshAllAutoLeaderboards } from '../services/progression/leaderboardService.js';
import { pruneOldMessageLogs } from './messageLogging.js';
import { pruneOldAuditEvents } from '../services/analytics/auditDiffService.js';
import { dispatchMemberDaysWorkflows, dispatchScheduledWorkflows, pruneWorkflowExecutions, resumePendingExecutions } from '../services/features/workflow/workflowService.js';
import { expireTemporaryRoles } from '../services/features/workflow/temporaryRoles.js';
import { celebrateBirthdays } from '../services/features/birthdayService.js';
import { pruneOldWordStats } from '../services/analytics/wordStatsService.js';
import { runBanHygieneScan } from '../services/moderation/banHygieneService.js';
import { refreshPhishingFeeds } from '../services/moderation/phishingFeedService.js';
import { runDailyQuestions } from '../services/features/dailyQuestionService.js';
import { isModuleEnabled } from '../services/core/moduleGate.js';
import { isInstanceBlocked, isJobAllowedWhileBlocked } from '../services/system/instanceBlock.js';

const runningJobs = new Set<string>();

async function runTagHoldersSnapshot(client: Client): Promise<void> {
  const { snapshotTagHolders } = await import('../services/analytics/serverTagAnalyticsService.js');
  await snapshotTagHolders(client);
}

/** Rescan des deux auto-rôles du tag (Annonces et Shield) sur chaque serveur qui en a un. */
async function resyncServerTagRoles(client: Client): Promise<void> {
  const { rescanGuildAutoRoles } = await import('../services/features/serverTagRoleService.js');
  const { rescanGuildTagRoles } = await import('../services/moderation/tagRoleService.js');
  // Séquentiel : chaque rescan demande la liste des membres à la gateway, limitée en débit.
  for (const guildId of client.guilds.cache.keys()) {
    try {
      await rescanGuildAutoRoles(client, guildId);
      await rescanGuildTagRoles(client, guildId);
    } catch (err) {
      logger.error('Cron', `Rattrapage des rôles du tag impossible sur ${guildId}`, err);
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// shortcut: hash simple, deux noms peuvent tomber sur la même seconde ; suffisant pour étaler.
function startOffsetMs(name: string): number {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (h % 30) * 1000;
}

/**
 * Planifie un job, en file d'attente si Redis repond, en local sinon.
 *
 * `name` est TYPE : il l'etait autrefois en `string` avec un cast vers
 * `BackgroundJobName` juste en dessous, si bien qu'un job planifie sans handler
 * enregistre compilait sans un mot. En file d'attente, `enqueueBackgroundJob`
 * reussit, le repli local ne s'execute donc jamais, et le worker echoue a chaque
 * declenchement sur un « Aucun handler enregistre ». C'est ce qui est arrive aux
 * quatre cycles de partenariats, restes muets depuis leur arrivee.
 */
async function runCronJob(name: BackgroundJobName, task: () => Promise<void>): Promise<void> {
  // Instance bloquée : seuls le ping et les purges tournent (voir instanceBlock.ts).
  if (isInstanceBlocked() && !isJobAllowedWhileBlocked(name)) return;
  // Un décalage fixe par nom, pour que les tâches d'une même minute ne démarrent
  // pas toutes à la seconde 0 (pics de CPU).
  const offsetMs = startOffsetMs(name);
  const minuteTimestamp = Math.floor(Date.now() / 60000);
  const enqueued = await enqueueBackgroundJob(name, {}, { jobId: `cron-${name}-${minuteTimestamp}`, delay: offsetMs });
  if (enqueued) {
    logger.debug('Cron', `Job mis en file: ${name}`);
    return;
  }

  if (runningJobs.has(name)) {
    logger.warn('Cron', `Job ignoré (déjà en cours): ${name}`);
    return;
  }

  runningJobs.add(name);
  const startedAt = Date.now();

  try {
    await delay(offsetMs);
    await task();
    logger.debug('Cron', `Job terminé: ${name} (${Date.now() - startedAt}ms)`);
  } catch (error) {
    logger.error('Cron', `Erreur job ${name}:`, error);
    // Meme raison que pour la file : un cron qui echoue en repli local ne
    // laisse qu'une ligne de journal, aussitot noyee par le passage suivant.
    captureException(error, `Cron:${name}`);
  } finally {
    runningJobs.delete(name);
  }
}

/**
 * Balayage propre à ce processus, sans passer par la file d'attente : pour les
 * traitements qui ne portent que sur les serveurs du shard courant. Un passage
 * encore en cours fait sauter le suivant plutôt que de le doubler.
 */
const runningSweeps = new Set<string>();

async function runLocalSweep(name: string, task: () => Promise<void>): Promise<void> {
  if (isInstanceBlocked() && !isJobAllowedWhileBlocked(name)) return;
  if (runningSweeps.has(name)) return;
  runningSweeps.add(name);
  try {
    await delay(startOffsetMs(name));
    await task();
  } catch (error) {
    logger.error('Cron', `Erreur balayage ${name}:`, error);
  } finally {
    runningSweeps.delete(name);
  }
}

async function expireStaffWarnings(): Promise<void> {
  logger.debug('Cron', "Vérification de l'expiration des avertissements staff...");
  const now = new Date();

  const expiredWarnings = await prisma.staffWarning.findMany({
    where: {
      isActive: true,
      expiresAt: { lte: now },
    },
    select: { id: true, staffUserId: true },
  });

  if (expiredWarnings.length > 0) {
    await prisma.staffWarning.updateMany({
      where: {
        id: { in: expiredWarnings.map((w) => w.id) },
      },
      data: { isActive: false },
    });
    logger.info('Cron', `✅ ${expiredWarnings.length} avertissement(s) staff expiré(s)`);
  }
}

async function expireStaffBlacklist(): Promise<void> {
  logger.debug('Cron', "Vérification de l'expiration de la blacklist staff...");
  const now = new Date();

  const expiredBlacklists = await prisma.staffBlacklist.findMany({
    where: {
      isActive: true,
      endDate: { lte: now },
    },
    select: { id: true, staffUserId: true },
  });

  if (expiredBlacklists.length > 0) {
    await prisma.staffBlacklist.updateMany({
      where: {
        id: { in: expiredBlacklists.map((b) => b.id) },
      },
      data: { isActive: false },
    });
    logger.info('Cron', `✅ ${expiredBlacklists.length} blacklist(s) staff expiré(e)s`);
  }
}

export async function registerCrons(client: Client): Promise<void> {
  logger.info('Cron', "Début de l'enregistrement des cron jobs...");
  // Initialiser le backup automatique de la base de données
  initializeDatabaseBackup();
  void runLocalSweep('phishing-feeds-init', async () => {
    await refreshPhishingFeeds();
  });
  cron.schedule('0 */6 * * *', () => {
    void runLocalSweep('phishing-feeds', async () => {
      await refreshPhishingFeeds();
    });
  });
  logger.info('Cron', 'Backup automatique initialisé');

  // Initialiser les planifications dynamiques de la base de données
  try {
    logger.info('Cron', 'Chargement du planificateur de tâches planifiées...');
    const { initializeScheduler } = await import('../services/system/scheduleService.js');
    await initializeScheduler(client);
    logger.info('Cron', 'Planificateur de tâches planifiées initialisé');
  } catch (err) {
    logger.error('Cron', 'Erreur lors du démarrage du planificateur de tâches planifiées:', err);
  }

  registerBackgroundJobHandlers({
    sanctions: async () => {
      logger.debug('Cron', 'Traitement des sanctions planifiées...');
      await processScheduledSanctions(client);
    },
    youtube: async () => {
      logger.debug('Cron', 'Vérification YouTube...');
      await checkYoutubeFollows(client);
    },
    twitch: async () => {
      logger.debug('Cron', 'Vérification Twitch...');
      await checkTwitchFollows(client);
    },
    github: async () => {
      logger.debug('Cron', 'Vérification GitHub...');
      await checkGithubFollows(client);
    },
    huggingface: async () => {
      logger.debug('Cron', 'Vérification Hugging Face...');
      await checkHuggingFaceFollows(client);
    },
    'staff-warnings-expiration': expireStaffWarnings,
    'staff-blacklist-expiration': expireStaffBlacklist,
    'staff-night-report': async () => {
      const { sendNightReports } = await import('../services/staff/staffNightReport.js');
      await sendNightReports(client);
    },
    'activity-10min-snapshot': async () => {
      await runActivitySnapshot(client);
    },
    'missing-reports-check': async () => {
      logger.info('Cron', 'Vérification des rapports de sanction manquants...');
      await checkMissingReports();
    },
    'ticket-inactivity': async () => {
      logger.debug('Cron', "Vérification de l'inactivité des tickets...");
      await checkTicketInactivity(client);
      await checkTicketStaffReminders(client);
      await checkTicketSla(client);
      await processCloseRequests(client);
      await processInactivityClosures(client);
    },
    'satisfaction-prompt-expiry': async () => {
      const { expirePendingCommentPrompts } = await import('../services/features/ticketSatisfactionService.js');
      await expirePendingCommentPrompts(client);
    },
    'leaderboard-refresh': async () => {
      logger.debug('Cron', 'Actualisation des leaderboards automatiques...');
      await refreshAllAutoLeaderboards(client);
    },
    'giveaways-expiration': async () => {
      logger.debug('Cron', 'Clôture des giveaways arrivés à échéance...');
      await checkExpiredGiveaways(client);
    },
    'black-market-cycle': async () => {
      logger.debug('Cron', 'Cycle du marché noir (planification + annonces)...');
      const { runBlackMarketCycle } = await import('../services/features/rpg/rpgBlackMarketService.js');
      await runBlackMarketCycle(client);
    },
    'drop-cycle': async () => {
      logger.debug('Cron', 'Cycle des drops (planification, publication, clôture)...');
      const { runDropCycle } = await import('../services/features/dropService.js');
      await runDropCycle(client);
    },
    'lottery-cycle': async () => {
      logger.debug('Cron', 'Cycle des loteries (tirages échus, lots en attente)...');
      const { runLotteryCycle } = await import('../services/features/lotteryService.js');
      await runLotteryCycle(client);
    },
    'form-closure-cycle': async () => {
      const { closeExpiredForms } = await import('../services/features/customFormService.js');
      await closeExpiredForms();
    },
    'tournament-events-extend': async () => {
      const { extendRunningTournamentEvents } = await import('../services/features/tournaments/tournamentsService.js');
      await extendRunningTournamentEvents(client);
    },
    'tournament-votes-cycle': async () => {
      const { runTournamentVotesCycle } = await import('../services/features/tournaments/tournamentVotesCycle.js');
      await runTournamentVotesCycle(client);
    },
    'seasonal-events-cycle': async () => {
      logger.debug('Cron', 'Cycle des événements saisonniers (œufs, clôtures)...');
      const { runSeasonalCycle } = await import('../services/features/seasonalEventService.js');
      await runSeasonalCycle(client);
    },
    'campaign-cycle': async () => {
      logger.debug('Cron', 'Cycle des campagnes (étapes dues, mesures)...');
      const { runCampaignCycle } = await import('../services/features/campaignService.js');
      await runCampaignCycle(client);
    },
    'raid-cycle': async () => {
      logger.debug('Cron', 'Cycle du raid hebdomadaire (ouverture, avancement, clôture)...');
      const { runRaidCycle } = await import('../services/features/rpg/rpgRaidService.js');
      await runRaidCycle(client);
    },
    'clan-tower-cycle': async () => {
      logger.debug('Cron', 'Cycle de la Tour de clan (ouverture, clôture)...');
      const { runClanTowerCycle } = await import('../services/features/rpg/rpgClanTowerService.js');
      await runClanTowerCycle(client);
    },
    'tower-idle-expiration': async () => {
      logger.debug('Cron', 'Clôture des ascensions de la Tour inactives...');
      const { expireIdleTowerRuns } = await import('../services/features/rpg/rpgTowerService.js');
      await expireIdleTowerRuns(client);
    },
    'tower-daily-podium': async () => {
      logger.debug('Cron', 'Podium du défi du jour de la Tour...');
      const { payTowerDailyPodiums } = await import('../services/features/rpg/rpgTowerService.js');
      await payTowerDailyPodiums();
    },
    'meeting-notifications': async () => {
      await processMeetingNotifications();
    },
    'tutoring-report-reminders': async () => {
      const { sendTutoringReportReminders } = await import('../services/staff/tutoringOverview.js');
      await sendTutoringReportReminders();
    },
    'channel-health-analysis': async () => {
      logger.debug('Cron', 'Analyse de santé des salons...');
      const { runChannelHealthAnalysis } = await import('../services/analytics/channelHealthService.js');
      await runChannelHealthAnalysis(client);
    },
    'analytics-alerts': async () => {
      const { runAnalyticsAlerts } = await import('../services/analytics/analyticsAlertsService.js');
      await runAnalyticsAlerts(client);
    },
    'analytics-reports': async () => {
      const { runAnalyticsReports } = await import('../services/analytics/analyticsReportService.js');
      await runAnalyticsReports(client);
    },
    'mod-recaps': async () => {
      const { runModerationRecaps } = await import('../services/moderation/modTransparencyService.js');
      await runModerationRecaps(client);
    },
    'pulse-snapshot': async () => {
      logger.debug('Cron', 'Calcul du Pulse pour tous les serveurs...');
      const { runPulseForAllGuilds } = await import('../services/analytics/pulseService.js');
      await runPulseForAllGuilds(client);
    },
    'wrapped-nightly': async () => {
      logger.debug('Cron', 'Recalcul nocturne du Wrapped...');
      const { runWrappedNightly } = await import('../services/wrapped/wrappedService.js');
      await runWrappedNightly(client);
    },
    'wrapped-announce': async () => {
      const { runWrappedAnnouncements } = await import('../services/wrapped/share/wrappedAnnounce.js');
      await runWrappedAnnouncements(client);
    },
    'season-check': async () => {
      logger.debug('Cron', 'Vérification des saisons de leveling...');
      const { checkAndProgressSeasons } = await import('../services/progression/seasonService.js');
      await checkAndProgressSeasons(client);
    },
    'clan-season-check': async () => {
      logger.debug('Cron', 'Vérification des saisons de clans...');
      const { checkAndProgressClanSeasons } = await import('../services/community/clanService.js');
      await checkAndProgressClanSeasons(client);
    },
    'clan-weekly-digest': async () => {
      logger.debug('Cron', 'Bilan hebdomadaire des clans...');
      const { runClanWeeklyDigests } = await import('../services/community/clanDigestService.js');
      await runClanWeeklyDigests(client);
    },
    'clan-bet-expiration': async () => {
      logger.debug('Cron', 'Expiration des propositions de paris sans réponse...');
      const { expireStaleBets } = await import('../services/community/clanBetService.js');
      await expireStaleBets(client);
    },
    'marketplace-expiration': async () => {
      logger.debug('Cron', 'Traitement des annonces marketplace expirées...');
      const { processExpiredListings } = await import('../services/economy/marketplaceService.js');
      await processExpiredListings();
    },
    'widget-refresh': async () => {
      logger.debug('Cron', 'Rafraîchissement des widgets staff...');
      const { refreshAllStaffWidgets } = await import('../services/integrations/widgetService.js');
      const guilds = await prisma.widgetSubscription.findMany({
        where: { enabled: true },
        select: { guildId: true },
        distinct: ['guildId'],
      });
      for (const { guildId } of guilds) {
        if (!(await isModuleEnabled(guildId, 'staff_directory'))) continue;
        try {
          await refreshAllStaffWidgets(guildId);
        } catch (error) {
          logger.error('Cron', `Refresh widgets échoué pour ${guildId}:`, error);
        }
      }
    },
    'dc-scan': async () => {
      const featureConfigs = await prisma.dashboardFeatureConfig.findMany({
        where: { featureKey: 'double_accounts', enabled: true },
        select: { guildId: true, metadata: true }
      });

      const limit = pLimit(5);
      const tasks = featureConfigs.map((cfg) => limit(async () => {
        try {
          // La ligne filtrée ci-dessus dit que le module est allumé, mais pas
          // qu'une de ses dépendances l'est : la garde tranche pour de bon.
          if (!(await isModuleEnabled(cfg.guildId, 'double_accounts'))) return;

          const meta = cfg.metadata as { workflowDraft?: { autoDetectionEnabled?: boolean }; autoDetectionEnabled?: boolean } | null;
          const autoEnabled = meta?.workflowDraft?.autoDetectionEnabled ?? meta?.autoDetectionEnabled ?? false;
          if (!autoEnabled) return;

          const guild = await client.guilds.fetch(cfg.guildId).catch(() => null);
          if (!guild) return;

          const res = await scanGuildMembersForYoungAccounts(guild, JOIN_TO_ACCOUNT_CREATION_PROXIMITY_MS).catch((e) => {
            logger.error('Cron', `Erreur pendant dc-scan pour guild ${cfg.guildId}:`, e);
            return null;
          });

          if (res && res.flaggedCount > 0) {
            logger.info('Cron', `dc-scan: ${res.flaggedCount} détection(s) sur la guilde ${cfg.guildId}`);
          }
        } catch (e) {
          logger.error('Cron', 'Erreur dc-scan boucle:', e);
        }
      }));

      await Promise.all(tasks);
    },
    'stats-ping': async () => {
      logger.debug('Cron', 'Vérification du stats ping...');
      const { pingMasterServer } = await import('../services/system/statsService.js');
      await pingMasterServer(client);
    },
    'access-lifecycle': async () => {
      logger.debug('Cron', 'Vérification des accès à durée limitée...');
      const { runAccessLifecycleCheck } = await import('../services/system/accessService.js');
      await runAccessLifecycleCheck(client);
    },
    'message-logs-prune': pruneOldMessageLogs,
    'audit-events-prune': pruneOldAuditEvents,
    'member-role-snapshots-prune': async () => {
      const { pruneMemberRoleSnapshots } = await import('../services/moderation/rolePersistenceService.js');
      await pruneMemberRoleSnapshots();
    },
    'billing-events-prune': async () => {
      const { pruneOldBillingEvents } = await import('../services/billing/subscriptionSync.js');
      await pruneOldBillingEvents();
    },
    'billing-renewal-notice': async () => {
      const { runRenewalNoticeCheck } = await import('../services/billing/renewalNoticeService.js');
      await runRenewalNoticeCheck(client);
    },
    'billing-card-expiry': async () => {
      const { runCardExpiryCheck } = await import('../services/billing/paymentAlertService.js');
      await runCardExpiryCheck();
    },
    'admin-lifecycle-reminders': async () => {
      const { runAdminLifecycleReminders } = await import('../services/core/adminLifecycleService.js');
      await runAdminLifecycleReminders(client);
    },
    'analytics-daily-snapshot': async () => {
      const { runDailySnapshot } = await import('../services/analytics/acquisitionSnapshotService.js');
      await runDailySnapshot();
    },
    'acquisition-events-prune': async () => {
      const { pruneAcquisitionEvents, anonymiseDepartedGuilds } = await import(
        '../services/analytics/acquisitionMaintenance.js'
      );
      await pruneAcquisitionEvents();
      await anonymiseDepartedGuilds();
    },
    'dashboard-telemetry-prune': async () => {
      const { pruneDashboardTelemetry } = await import('../services/analytics/dashboardTelemetryService.js');
      await pruneDashboardTelemetry();
    },
    'site-analytics-prune': async () => {
      const { pruneSiteAnalytics } = await import('../services/site/siteAnalyticsService.js');
      await pruneSiteAnalytics();
    },
    'wellbeing-cases-prune': async () => {
      const { pruneClosedWellbeingCases } = await import('../services/staff/wellbeingRetention.js');
      await pruneClosedWellbeingCases();
    },
    'wellbeing-reminders': async () => {
      const { runWellbeingReminders } = await import('../services/staff/wellbeingReminders.js');
      await runWellbeingReminders(client);
    },
    'server-tag-roles-resync': () => resyncServerTagRoles(client),
    'server-tag-holders-snapshot': () => runTagHoldersSnapshot(client),
    'site-scheduled-publish': async () => {
      const { publishDuePages } = await import('../services/site/siteAdminService.js');
      await publishDuePages(client);
    },
    'notification-dm-flush': async () => {
      const { flushNotificationDms } = await import('../services/notifications/notifyService.js');
      await flushNotificationDms();
    },
    'site-vote-reminders': async () => {
      const { sendVoteReminders } = await import('../services/site/siteVoteService.js');
      await sendVoteReminders(client);
    },
    'site-weekly-summary': async () => {
      const { runWeeklySummaries } = await import('../services/site/siteAutoService.js');
      await runWeeklySummaries(client);
    },
    'shop-renewals': async () => {
      const { processShopRenewals } = await import('../services/shop/shopService.js');
      await processShopRenewals(client);
    },
    'acquisition-abandon-scan': async () => {
      const { scanAbandonedOnboardings } = await import('../services/analytics/acquisitionMaintenance.js');
      await scanAbandonedOnboardings();
    },
    'acquisition-alerts-check': async () => {
      const { runAcquisitionAlertsCheck } = await import('../services/analytics/acquisitionAlertsService.js');
      await runAcquisitionAlertsCheck(client);
    },
    'acquisition-weekly-recap': async () => {
      const { runWeeklyAcquisitionRecap } = await import('../services/analytics/acquisitionAlertsService.js');
      await runWeeklyAcquisitionRecap(client);
    },
    'word-stats-prune': async () => {
      await pruneOldWordStats();
    },
    'aegis-prune': async () => {
      const { pruneAegisData } = await import('../services/moderation/aegis/aegisRetention.js');
      await pruneAegisData();
    },
    'workflow-executions-prune': async () => {
      const deleted = await pruneWorkflowExecutions();
      if (deleted > 0) logger.info('Cron', `${deleted} exécution(s) de workflow purgée(s)`);
    },
    'ban-hygiene-scan': async () => {
      await runBanHygieneScan(client);
    },
    'boost-snapshots': async () => {
      const { runBoostSnapshots } = await import('../services/analytics/boostService.js');
      await runBoostSnapshots(client);
    },
    'warn-auto-archive': async () => {
      const { runWarnAutoArchive, purgeOldSanctionDeletions } = await import('../services/moderation/sanctionArchiveService.js');
      await purgeOldSanctionDeletions();
      const archived = await runWarnAutoArchive();
      if (archived > 0) logger.info('Cron', `${archived} warn(s) archivé(s) automatiquement`);
    },
    'raid-protection-tick': async () => {
      const { expireOverdueCaptchaSessions, recoverStrandedVoiceSessions } = await import('../services/moderation/captchaService.js');
      const { autoDisableExpiredRaidModes } = await import('../services/moderation/raidProtectionService.js');
      await recoverStrandedVoiceSessions(client);
      await expireOverdueCaptchaSessions(client);
      await autoDisableExpiredRaidModes(client);
    },
    'raid-protection-locks-renew': async () => {
      const { renewActiveLocks } = await import('../services/moderation/raidProtectionService.js');
      await renewActiveLocks(client);
      const { runCaptchaReminders } = await import('../services/moderation/captchaReminder.js');
      await runCaptchaReminders(client);
    },
    'welcome-thread-cleanup': async () => {
      const { cleanupInactiveWelcomeThreads } = await import('../services/features/welcomeThreadService.js');
      await cleanupInactiveWelcomeThreads(client);
    },
    'member-access-reconcile': async () => {
      const { reconcileAllMemberAccess } = await import('../services/core/memberAccessService.js');
      await reconcileAllMemberAccess(client);
    },
    'ranked-decay': async () => {
      const { runDecaySweep } = await import('../services/progression/ranked/rankedDecayService.js');
      await runDecaySweep(client);
    },
    'ranked-events': async () => {
      const { progressRankedEvents } = await import('../services/progression/ranked/rankedEventService.js');
      await progressRankedEvents(client);
    },
    'ranked-streak-freezes': async () => {
      const { refillAllStreakFreezes } = await import('../services/progression/ranked/rankedMaintenance.js');
      await refillAllStreakFreezes();
    },
    'ranked-logs-prune': async () => {
      const { purgeRankedLogs } = await import('../services/progression/ranked/rankedService.js');
      await purgeRankedLogs();
    },
  });

  logger.info('Cron', "Handlers de jobs de fond enregistrés, début de l'enregistrement des cron schedules...");

  // Une passe au démarrage, sans attendre l'heure ronde : les membres arrivés
  // pendant que le bot était coupé n'ont reçu aucun rôle, et Discord ne rejoue
  // pas les arrivées manquées. Différée, le temps que les guildes soient là.
  setTimeout(() => {
    void runCronJob('member-access-reconcile', async () => {
      const { reconcileAllMemberAccess } = await import('../services/core/memberAccessService.js');
      await reconcileAllMemberAccess(client);
    });
  }, 60_000).unref?.();

  // Même raison pour la présence : les retours et départs survenus pendant la
  // coupure n'ont été vus par personne.
  setTimeout(() => {
    void runLocalSweep('member-presence-reconcile', async () => {
      const { reconcileAllMemberPresence } = await import('../services/analytics/memberPresenceService.js');
      await reconcileAllMemberPresence(client);
    });
  }, 5 * 60_000).unref?.();

  // 🛡️ Sanctions: Toutes les minutes (expiration des mutes/bans)
  cron.schedule('* * * * *', async () => {
    await runCronJob('sanctions', async () => {
      await processScheduledSanctions(client);
    });
  });

  // 🔔 Notifications : MP regroupés et résumés quotidiens arrivés à échéance (toutes les minutes).
  cron.schedule('* * * * *', async () => {
    await runCronJob('notification-dm-flush', async () => {
      const { flushNotificationDms } = await import('../services/notifications/notifyService.js');
      await flushNotificationDms();
    });
  });

  // 🌐 Sites communautaires : publications programmées (toutes les minutes).
  cron.schedule('* * * * *', async () => {
    await runCronJob('site-scheduled-publish', async () => {
      const { publishDuePages } = await import('../services/site/siteAdminService.js');
      await publishDuePages(client);
    });
  });

  // 🌐 Sites communautaires : rappels de vote en MP (toutes les 15 minutes).
  cron.schedule('*/15 * * * *', async () => {
    await runCronJob('site-vote-reminders', async () => {
      const { sendVoteReminders } = await import('../services/site/siteVoteService.js');
      await sendVoteReminders(client);
    });
  });

  // Sites communautaires : résumé de la semaine, au jour et à l'heure choisis (passage horaire).
  cron.schedule('3 * * * *', async () => {
    await runCronJob('site-weekly-summary', async () => {
      const { runWeeklySummaries } = await import('../services/site/siteAutoService.js');
      await runWeeklySummaries(client);
    });
  });

  // Boutique : prélèvements d'abonnements et rôles temporaires échus (toutes les 15 minutes).
  cron.schedule('7-59/15 * * * *', async () => {
    await runCronJob('shop-renewals', async () => {
      const { processShopRenewals } = await import('../services/shop/shopService.js');
      await processShopRenewals(client);
    });
  });

  // 🎯 Événements planifiés: Toutes les minutes. Sur chaque shard : il faut voir
  // le serveur pour y publier.
  cron.schedule('* * * * *', async () => {
    await runLocalSweep('scheduled-events', async () => {
      const { checkScheduledEvents } = await import('../services/features/eventService.js');
      await checkScheduledEvents(client);
      const { retryMemberCountTriggers } = await import('../services/core/ctfTriggerService.js');
      await retryMemberCountTriggers(client);
    });
  });

  // 🎉 Giveaways: Toutes les minutes (clôture des concours arrivés à échéance)
  cron.schedule('* * * * *', async () => {
    await runCronJob('giveaways-expiration', async () => {
      await checkExpiredGiveaways(client);
    });
  });

  // 🕯️ Marché noir: Toutes les minutes (planification de la prochaine ouverture + annonce)
  cron.schedule('* * * * *', async () => {
    await runCronJob('black-market-cycle', async () => {
      const { runBlackMarketCycle } = await import('../services/features/rpg/rpgBlackMarketService.js');
      await runBlackMarketCycle(client);
    });
  });

  // 🎁 Drops: Toutes les minutes (apparition à l'heure tirée au sort + clôture des expirés)
  cron.schedule('* * * * *', async () => {
    await runCronJob('drop-cycle', async () => {
      const { runDropCycle } = await import('../services/features/dropService.js');
      await runDropCycle(client);
    });
  });

  // Loteries : toutes les minutes (tirage des loteries échues, reprise des lots en attente)
  cron.schedule('* * * * *', async () => {
    await runCronJob('lottery-cycle', async () => {
      const { runLotteryCycle } = await import('../services/features/lotteryService.js');
      await runLotteryCycle(client);
    });
  });

  // Formulaires : toutes les minutes (fermeture de ceux dont la date limite est passée)
  cron.schedule('* * * * *', async () => {
    await runCronJob('form-closure-cycle', async () => {
      const { closeExpiredForms } = await import('../services/features/customFormService.js');
      await closeExpiredForms();
    });
  });

  // Tournois : toutes les heures, l'événement Discord d'un tournoi en cours est prolongé.
  cron.schedule('35 * * * *', async () => {
    await runCronJob('tournament-events-extend', async () => {
      const { extendRunningTournamentEvents } = await import('../services/features/tournaments/tournamentsService.js');
      await extendRunningTournamentEvents(client);
    });
  });

  // Tournois de votes : toutes les minutes (votes échus dépouillés, matchs suivants ouverts)
  cron.schedule('* * * * *', async () => {
    await runCronJob('tournament-votes-cycle', async () => {
      const { runTournamentVotesCycle } = await import('../services/features/tournaments/tournamentVotesCycle.js');
      await runTournamentVotesCycle(client);
    });
  });

  // 🥚 Événements saisonniers : toutes les minutes (œuf suivant, œufs envolés, fin automatique)
  cron.schedule('* * * * *', async () => {
    await runCronJob('seasonal-events-cycle', async () => {
      const { runSeasonalCycle } = await import('../services/features/seasonalEventService.js');
      await runSeasonalCycle(client);
    });
  });

  // ⚔️ Raid hebdomadaire: Toutes les minutes (ouverture, barre de progression, clôture)
  cron.schedule('* * * * *', async () => {
    await runCronJob('raid-cycle', async () => {
      const { runRaidCycle } = await import('../services/features/rpg/rpgRaidService.js');
      await runRaidCycle(client);
    });
  });

  // La Tour de clan : ouverture de la semaine, annonce et clôture (toutes les minutes)
  cron.schedule('* * * * *', async () => {
    await runCronJob('clan-tower-cycle', async () => {
      const { runClanTowerCycle } = await import('../services/features/rpg/rpgClanTowerService.js');
      await runClanTowerCycle(client);
    });
  });

  // La Tour : clôture des ascensions restées inactives (toutes les 5 minutes)
  cron.schedule('*/5 * * * *', async () => {
    await runCronJob('tower-idle-expiration', async () => {
      const { expireIdleTowerRuns } = await import('../services/features/rpg/rpgTowerService.js');
      await expireIdleTowerRuns(client);
    });
  });

  // La Tour : podium du défi de la veille, dès que ses dernières ascensions sont closes (tous les quarts d'heure)
  cron.schedule('*/15 * * * *', async () => {
    await runCronJob('tower-daily-podium', async () => {
      const { payTowerDailyPodiums } = await import('../services/features/rpg/rpgTowerService.js');
      await payTowerDailyPodiums();
    });
  });

  // 📊 Activity & Heatmap: Toutes les 10 minutes (Snapshot présences lissé)
  // Offloaded to BullMQ worker to avoid blocking the main event loop
  cron.schedule('*/10 * * * *', async () => {
    await runCronJob('activity-10min-snapshot', async () => {
      await runActivitySnapshot(client);
    });
  });

  // 🛡️ Staff Management: Expirations à minuit
  cron.schedule('0 0 * * *', async () => {
    await runCronJob('staff-warnings-expiration', expireStaffWarnings);
  });

  cron.schedule('0 1 * * *', async () => {
    await runCronJob('staff-blacklist-expiration', expireStaffBlacklist);
  });

  // 🗂️ Journalisation des messages: purge selon la rétention (tous les jours à 03:30)
  cron.schedule('30 3 * * *', async () => {
    await runCronJob('message-logs-prune', pruneOldMessageLogs);
  });

  // 📜 Audit structurel: purge des états avant/après expirés (tous les jours à 03:35)
  cron.schedule('35 3 * * *', async () => {
    await runCronJob('audit-events-prune', pruneOldAuditEvents);
  });

  // 💳 Facturation: purge des webhooks Stripe archivés (tous les jours à 03:40).
  // Ces lignes servent d'abord de verrou d'idempotence, sur une fenêtre bien
  // plus courte que leur intérêt d'audit : Stripe cesse de rejouer un événement
  // au bout de 3 jours, on garde large.
  cron.schedule('40 3 * * *', async () => {
    await runCronJob('billing-events-prune', async () => {
      const { pruneOldBillingEvents } = await import('../services/billing/subscriptionSync.js');
      await pruneOldBillingEvents();
    });
  });

  // 📅 Facturation: avis de reconduction des abonnements annuels (tous les jours à 09:15).
  // L'article L215-1 du code de la consommation impose de prevenir entre trois
  // mois et un mois avant l'echeance. En matinee plutot qu'en pleine nuit : le
  // message part aussi en prive, et un avis commercial recu a 3 h du matin se
  // lit mal.
  cron.schedule('15 9 * * *', async () => {
    await runCronJob('billing-renewal-notice', async () => {
      const { runRenewalNoticeCheck } = await import('../services/billing/renewalNoticeService.js');
      await runRenewalNoticeCheck(client);
    });
  });

  // 💳 Facturation: cartes qui expirent dans le mois (tous les jours à 09:30).
  cron.schedule('30 9 * * *', async () => {
    await runCronJob('billing-card-expiry', async () => {
      const { runCardExpiryCheck } = await import('../services/billing/paymentAlertService.js');
      await runCardExpiryCheck();
    });
  });

  // 💌 Relances aux administrateurs (tous les jours a 10:45) : configuration
  // laissee en plan, etape utile restante, bilan apres une longue absence.
  // En matinee, comme l'avis de reconduction : le message part en prive.
  cron.schedule('45 10 * * *', async () => {
    await runCronJob('admin-lifecycle-reminders', async () => {
      const { runAdminLifecycleReminders } = await import('../services/core/adminLifecycleService.js');
      await runAdminLifecycleReminders(client);
    });
  });

  // 📊 Acquisition: instantane quotidien de l'etat commercial (03:20).
  // Fige la veille, pas le jour courant : une journee en cours donnerait un
  // instantane partiel qui serait pris pour un chiffre definitif des le
  // lendemain matin.
  cron.schedule('20 3 * * *', async () => {
    await runCronJob('analytics-daily-snapshot', async () => {
      const { runDailySnapshot } = await import('../services/analytics/acquisitionSnapshotService.js');
      await runDailySnapshot();
    });
  });

  // 🧹 Acquisition: purge du journal et anonymisation des serveurs partis (03:50).
  // Apres l'instantane : ce qui est purge doit d'abord avoir ete agrege.
  cron.schedule('50 3 * * *', async () => {
    await runCronJob('acquisition-events-prune', async () => {
      const { pruneAcquisitionEvents, anonymiseDepartedGuilds } = await import(
        '../services/analytics/acquisitionMaintenance.js'
      );
      await pruneAcquisitionEvents();
      await anonymiseDepartedGuilds();
    });
  });

  // 🏷️ Rôles du tag de serveur : rattrapage toutes les 6 h (à :25). Discord
  // n'envoie pas toujours la pose ou le retrait d'un tag (membre hors ligne
  // jamais chargé, bot redémarré entre-temps) : le rôle restait figé (#615).
  cron.schedule('25 */6 * * *', async () => {
    await runCronJob('server-tag-roles-resync', () => resyncServerTagRoles(client));
  });

  // 🏷️ Porteurs du tag : releve du soir (23:50) pour la courbe d'Analytics.
  cron.schedule('50 23 * * *', async () => {
    await runCronJob('server-tag-holders-snapshot', () => runTagHoldersSnapshot(client));
  });

  // 🧭 Telemetrie du dashboard : purge au-dela de 180 jours (03:55).
  cron.schedule('55 3 * * *', async () => {
    await runCronJob('dashboard-telemetry-prune', async () => {
      const { pruneDashboardTelemetry } = await import('../services/analytics/dashboardTelemetryService.js');
      await pruneDashboardTelemetry();
    });
  });

  // Cellule de suivi : relance des échéances de suivi et des dossiers critiques inactifs (toutes les heures, à 20).
  cron.schedule('20 * * * *', async () => {
    await runCronJob('wellbeing-reminders', async () => {
      const { runWellbeingReminders } = await import('../services/staff/wellbeingReminders.js');
      await runWellbeingReminders(client);
    });
  });

  // Cellule de suivi : suppression des dossiers fermés au-delà de la durée de conservation (03:58).
  cron.schedule('58 3 * * *', async () => {
    await runCronJob('wellbeing-cases-prune', async () => {
      const { pruneClosedWellbeingCases } = await import('../services/staff/wellbeingRetention.js');
      await pruneClosedWellbeingCases();
    });
  });

  // 🌐 Frequentation des sites communautaires : purge au-dela de 180 jours (03:57).
  cron.schedule('57 3 * * *', async () => {
    await runCronJob('site-analytics-prune', async () => {
      const { pruneSiteAnalytics } = await import('../services/site/siteAnalyticsService.js');
      await pruneSiteAnalytics();
    });
  });

  // 🕳️ Acquisition: parcours de configuration abandonnes (toutes les heures).
  // L'abandon est la seule etape que personne n'emet : un visiteur qui renonce
  // ferme l'onglet. Elle ne peut etre que deduite.
  cron.schedule('40 * * * *', async () => {
    await runCronJob('acquisition-abandon-scan', async () => {
      const { scanAbandonedOnboardings } = await import('../services/analytics/acquisitionMaintenance.js');
      await scanAbandonedOnboardings();
    });
  });

  // 🔔 Acquisition: vérification des alertes et anomalies commerciales (tous les jours à 09:30).
  cron.schedule('30 9 * * *', async () => {
    await runCronJob('acquisition-alerts-check', async () => {
      const { runAcquisitionAlertsCheck } = await import('../services/analytics/acquisitionAlertsService.js');
      await runAcquisitionAlertsCheck(client);
    });
  });

  // 📬 Acquisition: récapitulatif commercial hebdomadaire (chaque lundi à 09:00).
  cron.schedule('0 9 * * 1', async () => {
    await runCronJob('acquisition-weekly-recap', async () => {
      const { runWeeklyAcquisitionRecap } = await import('../services/analytics/acquisitionAlertsService.js');
      await runWeeklyAcquisitionRecap(client);
    });
  });

  // 🧩 Workflows: reprise des exécutions suspendues par un nœud « Attendre »,
  // et déclencheurs planifiés. Un balayage plutôt qu'une tâche cron par
  // workflow : la liste change à chaque enregistrement, et un balayage reprend
  // tout seul après un redémarrage.
  //
  // Hors file d'attente, volontairement : un job en file n'est traité que par
  // un seul processus par minute, qui ne voit que les serveurs de son shard.
  // Chaque processus balaie ici les siens.
  // Rattrapage ponctuel : à lancer avec RESCAN_WORKFLOW_RIGHTS=1 pour désactiver
  // les workflows enregistrés avant le contrôle des droits de leur auteur.
  if (process.env.RESCAN_WORKFLOW_RIGHTS === '1') {
    setTimeout(() => {
      void runLocalSweep('workflow-rights-rescan', async () => {
        const { rescanWorkflowActorRights } = await import('../services/features/workflow/workflowActorRescan.js');
        await rescanWorkflowActorRights(client);
      });
    }, 30_000);
  }

  cron.schedule('* * * * *', async () => {
    await runLocalSweep('workflow-resume', () => resumePendingExecutions(client));
  });

  cron.schedule('* * * * *', async () => {
    await runLocalSweep('daily-questions', () => runDailyQuestions(client));
  });

  cron.schedule('* * * * *', async () => {
    await runLocalSweep('workflow-schedule', () => dispatchScheduledWorkflows(client));
  });

  // Ancienneté et inactivité : des seuils en jours, un passage toutes les dix
  // minutes suffit. Chaque passage reprend là où le précédent s'est arrêté.
  cron.schedule('*/10 * * * *', async () => {
    await runLocalSweep('workflow-member-days', () => dispatchMemberDaysWorkflows(client));
  });

  // Webhooks sortants : relances dues et purge du journal (30 jours). Chaque
  // envoi est réservé avant d'être tenté, deux processus ne le doublent pas.
  cron.schedule('* * * * *', async () => {
    await runLocalSweep('outgoing-webhooks', async () => {
      const { runOutgoingWebhookSweep } = await import('../services/integrations/outgoingWebhookService.js');
      await runOutgoingWebhookSweep();
    });
  });

  // Convocations restées sans réponse à l'échéance : alerte, sanction ou rien,
  // selon ce que le staff a choisi. Chaque échéance est réservée avant d'agir.
  cron.schedule('* * * * *', async () => {
    await runLocalSweep('convocations', async () => {
      const { processExpiredConvocations } = await import('../services/moderation/convocationService.js');
      await processExpiredConvocations();
    });
  });

  // Panneaux « liste du staff » : re-rendus toutes les 10 minutes, le message
  // n'est édité que si le contenu a changé.
  cron.schedule('*/10 * * * *', async () => {
    await runLocalSweep('staff-list-panels', async () => {
      const { refreshStaffListPanels } = await import('../services/staff/staffListPanelService.js');
      await refreshStaffListPanels();
    });
  });

  // Workflows : purge du journal des exécutions (tous les jours à 04:25). En
  // file, contrairement aux balayages : elle porte sur toute la base, un seul
  // processus suffit.
  cron.schedule('25 4 * * *', async () => {
    await runCronJob('workflow-executions-prune', async () => {
      const deleted = await pruneWorkflowExecutions();
      if (deleted > 0) logger.info('Cron', `${deleted} exécution(s) de workflow purgée(s)`);
    });
  });

  // Workflows : retrait des rôles donnés pour une durée, hors file pour la même
  // raison que les deux balayages ci-dessus.
  cron.schedule('* * * * *', async () => {
    await runLocalSweep('workflow-temporary-roles', () => expireTemporaryRoles(client));
  });

  // Anniversaires : fêtés à l'heure choisie dans le fuseau de chaque serveur. Hors file,
  // le rôle ne pouvant être posé que par le processus qui voit le serveur.
  cron.schedule('*/5 * * * *', async () => {
    await runLocalSweep('birthdays', () => celebrateBirthdays(client));
  });

  // 📣 Campagnes : un balayage a la minute plutot qu'une tache cron par
  // campagne. La liste change a chaque enregistrement, et un balayage reprend
  // les etapes en retard tout seul apres un redemarrage.
  cron.schedule('* * * * *', async () => {
    await runCronJob('campaign-cycle', async () => {
      const { runCampaignCycle } = await import('../services/features/campaignService.js');
      await runCampaignCycle(client);
    });
  });

  // Rôles persistants: purge des traces expirées ou orphelines (tous les jours à 03:55)
  cron.schedule('55 3 * * *', async () => {
    await runCronJob('member-role-snapshots-prune', async () => {
      const { pruneMemberRoleSnapshots } = await import('../services/moderation/rolePersistenceService.js');
      await pruneMemberRoleSnapshots();
    });
  });

  // 📊 Stats de mots: purge des agrégats de plus de 90 jours (tous les jours à 03:45)
  cron.schedule('45 3 * * *', async () => {
    await runCronJob('word-stats-prune', async () => {
      await pruneOldWordStats();
    });
  });

  // 📊 Agrégats analytics fins: purge au-delà de la plage affichable, par lots (tous les jours à 04:05)
  cron.schedule('5 4 * * *', async () => {
    await runCronJob('stats-retention-prune', async () => {
      const { pruneOldStats } = await import('../services/analytics/statsRetentionService.js');
      const deleted = await pruneOldStats();
      if (deleted > 0) logger.info('Cron', `${deleted} ligne(s) d'agrégats analytics purgée(s)`);
    });
  });

  // 🛡️ Kotbo × AegisAI: extraits à l'échéance de la rétention des logs, détections et agrégats anciens (tous les jours à 03:50)
  cron.schedule('50 3 * * *', async () => {
    await runCronJob('aegis-prune', async () => {
      const { pruneAegisData } = await import('../services/moderation/aegis/aegisRetention.js');
      await pruneAegisData();
    });
  });

  // 🧹 Hygiène des bans: détection des comptes supprimés (tous les jours à 05:15)
  cron.schedule('15 5 * * *', async () => {
    await runCronJob('ban-hygiene-scan', async () => {
      await runBanHygieneScan(client);
    });
  });

  // 💎 Boosts : rattrapage des boosters et point du jour, refait chaque heure pour survivre à un arrêt du bot
  cron.schedule('17 * * * *', async () => {
    await runCronJob('boost-snapshots', async () => {
      const { runBoostSnapshots } = await import('../services/analytics/boostService.js');
      await runBoostSnapshots(client);
    });
  });

  // 📦 Sanctions: expiration automatique des warns (tous les jours à 05:30)
  cron.schedule('30 5 * * *', async () => {
    await runCronJob('warn-auto-archive', async () => {
      const { runWarnAutoArchive, purgeOldSanctionDeletions } = await import('../services/moderation/sanctionArchiveService.js');
      await purgeOldSanctionDeletions();
      const archived = await runWarnAutoArchive();
      if (archived > 0) logger.info('Cron', `${archived} warn(s) archivé(s) automatiquement`);
    });
  });

  // 🛡️ Sanctions: Rapports manquants (tous les jours à 12:00, heure de Paris)
  cron.schedule('0 12 * * *', async () => {
    await runCronJob('missing-reports-check', async () => {
      await checkMissingReports();
    });
  }, { timezone: 'Europe/Paris' });

  // 🌙 Rapport de la nuit dans le salon de logs du serveur staff (8h, heure de Paris)
  cron.schedule('0 8 * * *', async () => {
    await runCronJob('staff-night-report', async () => {
      const { sendNightReports } = await import('../services/staff/staffNightReport.js');
      await sendNightReports(client);
    });
  }, { timezone: 'Europe/Paris' });

  // 📅 Réunions: Notifications (toutes les 2 minutes - suffisant pour les rappels)
  cron.schedule('*/2 * * * *', async () => {
    await runCronJob('meeting-notifications', async () => {
      await processMeetingNotifications();
    });
  });

  // 🎓 Tutorat : relance des tuteurs dont un point d'étape approche ou traîne (une fois par jour)
  cron.schedule('0 10 * * *', async () => {
    await runCronJob('tutoring-report-reminders', async () => {
      const { sendTutoringReportReminders } = await import('../services/staff/tutoringOverview.js');
      await sendTutoringReportReminders();
    });
  });

  // ⏰ Rappels personnels (/rappel): Toutes les minutes. Comme les deux suivants,
  // sur chaque shard : il faut voir le serveur pour écrire dans son salon.
  cron.schedule('* * * * *', async () => {
    await runLocalSweep('staff-reminders', async () => {
      const { processDueReminders, notifyStartingCalls } = await import('../services/staff/reminderService.js');
      await processDueReminders(client);
      await notifyStartingCalls(client);
    });
  });

  // Messages collants arrivés à leur date de fin, sur chaque shard pour les serveurs qu'il voit.
  cron.schedule('* * * * *', async () => {
    await runLocalSweep('sticky-expiry', async () => {
      const { expireStickies } = await import('../services/features/stickyMessageService.js');
      await expireStickies(client);
    });
  });

  // Boosts d'XP : annonces de début et de fin, sur chaque shard pour les
  // serveurs qu'il voit (il faut voir le serveur pour écrire dans son salon).
  cron.schedule('* * * * *', async () => {
    await runLocalSweep('xp-boosts', async () => {
      const { announceXpBoosts } = await import('../services/progression/xpBoostService.js');
      await announceXpBoosts(client);
    });
  });

  // 📈 Rappel de bump: envoi dès que la fenêtre est ouverte (toutes les minutes)
  cron.schedule('* * * * *', async () => {
    await runLocalSweep('bump-reminders', async () => {
      const { processDueBumpReminders } = await import('../services/integrations/bumpDetectionService.js');
      await processDueBumpReminders(client);
    });
  });

  // Événements personnalisés : rappel aux inscrits avant le début (toutes les minutes)
  cron.schedule('* * * * *', async () => {
    await runLocalSweep('custom-event-reminders', async () => {
      const { remindUpcomingCustomEvents } = await import('../services/features/customEventRegistration.js');
      await remindUpcomingCustomEvents(client);
    });
  });

  // 🛡️ Protection anti-raid: expiration des captchas + auto-disable du raid mode (toutes les minutes)
  cron.schedule('* * * * *', async () => {
    await runCronJob('raid-protection-tick', async () => {
      const { expireOverdueCaptchaSessions, recoverStrandedVoiceSessions } = await import('../services/moderation/captchaService.js');
      const { autoDisableExpiredRaidModes } = await import('../services/moderation/raidProtectionService.js');
      await recoverStrandedVoiceSessions(client);
      await expireOverdueCaptchaSessions(client);
      await autoDisableExpiredRaidModes(client);
    });
  });

  // 🛡️ Protection anti-raid: renouvellement des join/DM locks (plafond Discord 24h) - passage horaire, appel Discord une fois par jour
  cron.schedule('30 * * * *', async () => {
    await runCronJob('raid-protection-locks-renew', async () => {
      const { renewActiveLocks } = await import('../services/moderation/raidProtectionService.js');
      await renewActiveLocks(client);
      const { runCaptchaReminders } = await import('../services/moderation/captchaReminder.js');
      await runCaptchaReminders(client);
    });
  });

  // Accès au serveur : rend le rôle Membre à qui ne l'a pas reçu - arrivée
  // pendant une coupure du bot, attribution refusée, captcha réussi sans rôle.
  // Sur un serveur mis en place, ce rôle est le seul qui ouvre les salons.
  cron.schedule('20 * * * *', async () => {
    await runCronJob('member-access-reconcile', async () => {
      const { reconcileAllMemberAccess } = await import('../services/core/memberAccessService.js');
      await reconcileAllMemberAccess(client);
    });
  });

  // 👥 Présence des membres : corrige les fiches « parti » de membres revenus,
  // et les départs manqués, toutes les 6 h. Propre au shard, chacun ne voyant
  // que ses serveurs : une passe mise en file n'en couvrirait qu'un.
  cron.schedule('15 */6 * * *', async () => {
    await runLocalSweep('member-presence-reconcile', async () => {
      const { reconcileAllMemberPresence } = await import('../services/analytics/memberPresenceService.js');
      await reconcileAllMemberPresence(client);
    });
  });

  // 👋 Threads d'accueil: purge des threads inactifs (toutes les heures).
  // Le plafond de suppressions par passage étale la charge sur plusieurs heures
  // quand un salon a accumulé un gros retard.
  cron.schedule('25 * * * *', async () => {
    await runCronJob('welcome-thread-cleanup', async () => {
      const { cleanupInactiveWelcomeThreads } = await import('../services/features/welcomeThreadService.js');
      await cleanupInactiveWelcomeThreads(client);
    });
  });

  // 🏆 Ranked: cycle des événements RP (démarrage/clôture), toutes les 5 minutes.
  // Le multiplicateur ne dépend que des dates : un cron en retard ne fausse
  // aucun gain, il ne retarde que l'annonce.
  cron.schedule('4-59/5 * * * *', async () => {
    await runCronJob('ranked-events', async () => {
      const { progressRankedEvents } = await import('../services/progression/ranked/rankedEventService.js');
      await progressRankedEvents(client);
    });
  });

  // 📉 Ranked: decay quotidien à 04:10 UTC. Après le pic d'activité des
  // serveurs européens, pour qu'un membre actif la veille au soir ne se réveille
  // pas avec une perte à cheval sur sa journée.
  cron.schedule('10 4 * * *', async () => {
    await runCronJob('ranked-decay', async () => {
      const { runDecaySweep } = await import('../services/progression/ranked/rankedDecayService.js');
      await runDecaySweep(client);
    });
  }, { timezone: 'UTC' });

  // 🧊 Ranked: recharge des gels de série, le lundi à 00:10 UTC.
  cron.schedule('10 0 * * 1', async () => {
    await runCronJob('ranked-streak-freezes', async () => {
      const { refillAllStreakFreezes } = await import('../services/progression/ranked/rankedMaintenance.js');
      await refillAllStreakFreezes();
    });
  }, { timezone: 'UTC' });

  // 🧹 Ranked: purge du journal de RP (tous les jours à 03:40).
  cron.schedule('40 3 * * *', async () => {
    await runCronJob('ranked-logs-prune', async () => {
      const { purgeRankedLogs } = await import('../services/progression/ranked/rankedService.js');
      await purgeRankedLogs();
    });
  });

  // 🔍 DC Scan: Toutes les heures (vérifie les guildes qui ont activé l'auto-détection)
  cron.schedule('0 * * * *', async () => {
    await runCronJob('dc-scan', async () => {
      const featureConfigs = await prisma.dashboardFeatureConfig.findMany({
        where: { featureKey: 'double_accounts', enabled: true },
        select: { guildId: true, metadata: true }
      });

      const dcLimit = pLimit(5);
      await Promise.all(featureConfigs.map((cfg) => dcLimit(async () => {
        try {
          const meta = cfg.metadata as { workflowDraft?: { autoDetectionEnabled?: boolean }; autoDetectionEnabled?: boolean } | null;
          const autoEnabled = meta?.workflowDraft?.autoDetectionEnabled ?? meta?.autoDetectionEnabled ?? false;
          if (!autoEnabled) return;

          const guild = await client.guilds.fetch(cfg.guildId).catch(() => null);
          if (!guild) return;

          await scanGuildMembersForYoungAccounts(guild, JOIN_TO_ACCOUNT_CREATION_PROXIMITY_MS).catch((e) => {
            logger.error('Cron', `Erreur pendant dc-scan pour guild ${cfg.guildId}:`, e);
          });
        } catch (e) {
          logger.error('Cron', 'Erreur dc-scan cron:', e);
        }
      })));
    });
  });

  // 📺 YouTube & Twitch checks: toutes les 5 minutes (en parallèle)
  cron.schedule('*/5 * * * *', async () => {
    await Promise.allSettled([
      runCronJob('youtube', async () => {
        await checkYoutubeFollows(client);
      }),
      runCronJob('twitch', async () => {
        await checkTwitchFollows(client);
      }),
      runCronJob('github', async () => {
        await checkGithubFollows(client);
      }),
      runCronJob('huggingface', async () => {
        await checkHuggingFaceFollows(client);
      }),
    ]);
  });

  // 🎫 Ticket Inactivity Checks: toutes les 10 minutes
  cron.schedule('*/10 * * * *', async () => {
    await runCronJob('ticket-inactivity', async () => {
      await checkTicketInactivity(client);
      await checkTicketStaffReminders(client);
      await checkTicketSla(client);
      await processCloseRequests(client);
      await processInactivityClosures(client);
    });
  });

  // 📋 Sondages de satisfaction expirés: toutes les 5 minutes.
  // Le minuteur en mémoire ferme le sondage à la seconde près ; ce balayage
  // rattrape ceux dont le délai est passé pendant un redémarrage du bot.
  cron.schedule('2-59/5 * * * *', async () => {
    await runCronJob('satisfaction-prompt-expiry', async () => {
      const { expirePendingCommentPrompts } = await import('../services/features/ticketSatisfactionService.js');
      await expirePendingCommentPrompts(client);
    });
  });

  // 🏆 Leaderboard Auto-Refresh: toutes les heures
  cron.schedule('5 * * * *', async () => {
    await runCronJob('leaderboard-refresh', async () => {
      await refreshAllAutoLeaderboards(client);
    });
  });

  // 📈 Analytics : alertes sur seuil et rapports planifiés, toutes les 5 minutes.
  // Chaque règle n'évalue qu'une fois sa période ; chaque rapport part à son heure.
  cron.schedule('*/5 * * * *', async () => {
    await runCronJob('analytics-alerts', async () => {
      const { runAnalyticsAlerts } = await import('../services/analytics/analyticsAlertsService.js');
      await runAnalyticsAlerts(client);
    });
    await runCronJob('analytics-reports', async () => {
      const { runAnalyticsReports } = await import('../services/analytics/analyticsReportService.js');
      await runAnalyticsReports(client);
    });
    // Récaps de modération publics, à l'heure locale de chaque serveur.
    await runCronJob('mod-recaps', async () => {
      const { runModerationRecaps } = await import('../services/moderation/modTransparencyService.js');
      await runModerationRecaps(client);
    });
  });

  // 📊 Channel Health Analysis: tous les jours à 4h du matin
  cron.schedule('0 4 * * *', async () => {
    await runCronJob('channel-health-analysis', async () => {
      const { runChannelHealthAnalysis } = await import('../services/analytics/channelHealthService.js');
      await runChannelHealthAnalysis(client);
    });
  }, { timezone: 'Europe/Paris' });

  // 💓 Pulse: Snapshot quotidien à 3h du matin
  cron.schedule('0 3 * * *', async () => {
    await runCronJob('pulse-snapshot', async () => {
      const { runPulseForAllGuilds } = await import('../services/analytics/pulseService.js');
      await runPulseForAllGuilds(client);
    });
  }, { timezone: 'Europe/Paris' });

  // Wrapped 2026 : recalcul nocturne des snapshots, après le Pulse ; figé après WRAPPED_FREEZE_AFTER.
  cron.schedule('30 3 * * *', async () => {
    await runCronJob('wrapped-nightly', async () => {
      const { runWrappedNightly } = await import('../services/wrapped/wrappedService.js');
      await runWrappedNightly(client);
    });
  }, { timezone: 'Europe/Paris' });

  // Annonce du Wrapped par le bot : toutes les 10 minutes, mais seulement dans la fenêtre qui suit la date J.
  cron.schedule('*/10 * * * *', async () => {
    await runCronJob('wrapped-announce', async () => {
      const { runWrappedAnnouncements } = await import('../services/wrapped/share/wrappedAnnounce.js');
      await runWrappedAnnouncements(client);
    });
  }, { timezone: 'Europe/Paris' });

  // Leveling Seasons : vérification toutes les heures, pour qu'une saison
  // s'ouvre et se clôture à l'heure prévue plutôt qu'au lendemain.
  cron.schedule('5 * * * *', async () => {
    await runCronJob('season-check', async () => {
      const { checkAndProgressSeasons } = await import('../services/progression/seasonService.js');
      await checkAndProgressSeasons(client);
    });
  }, { timezone: 'Europe/Paris' });

  // 🛡️ Clan Seasons: Vérification toutes les 15 minutes
  cron.schedule('*/15 * * * *', async () => {
    await runCronJob('clan-season-check', async () => {
      const { checkAndProgressClanSeasons } = await import('../services/community/clanService.js');
      await checkAndProgressClanSeasons(client);
    });
  });

  // 🛡️ Clans: Bilan hebdomadaire dans les QG, toutes les heures.
  // Toutes les heures et non le lundi : l'heure de parution suit le fuseau de chaque
  // serveur, et un bot arrêté ce matin-là doit pouvoir rattraper son bilan.
  cron.schedule('20 * * * *', async () => {
    await runCronJob('clan-weekly-digest', async () => {
      const { runClanWeeklyDigests } = await import('../services/community/clanDigestService.js');
      await runClanWeeklyDigests(client);
    });
  });

  // 🎲 Paris: Expiration des propositions sans réponse toutes les 15 minutes
  cron.schedule('*/15 * * * *', async () => {
    await runCronJob('clan-bet-expiration', async () => {
      const { expireStaleBets } = await import('../services/community/clanBetService.js');
      await expireStaleBets(client);
    });
  });

  // 🏪 Marketplace: Expiration des annonces toutes les 10 minutes
  cron.schedule('*/10 * * * *', async () => {
    await runCronJob('marketplace-expiration', async () => {
      const { processExpiredListings } = await import('../services/economy/marketplaceService.js');
      await processExpiredListings();
    });
  });

  // 🎨 Widget: Refresh des widgets staff toutes les 30 minutes
  cron.schedule('*/30 * * * *', async () => {
    await runCronJob('widget-refresh', async () => {
      const { refreshAllStaffWidgets } = await import('../services/integrations/widgetService.js');
      const guilds = await prisma.widgetSubscription.findMany({
        where: { enabled: true },
        select: { guildId: true },
        distinct: ['guildId'],
      });
      for (const { guildId } of guilds) {
        try {
          await refreshAllStaffWidgets(guildId);
        } catch (error) {
          logger.error('Cron', `Refresh widgets échoué pour ${guildId}:`, error);
        }
      }
    });
  });

  // 🔑 Accès à durée limitée: rappels et expiration des essais/abonnements.
  // Toutes les minutes, car c'est la granularité d'une durée d'accès : un essai
  // court doit se couper à l'heure dite. La requête est filtrée par index partiel
  // et ne remonte que les serveurs ayant une échéance en cours.
  cron.schedule('* * * * *', async () => {
    await runCronJob('access-lifecycle', async () => {
      const { runAccessLifecycleCheck } = await import('../services/system/accessService.js');
      await runAccessLifecycleCheck(client);
    });
  });

  // 📊 Stats: Ping all instances every 15 minutes.
  // C'est le seul canal par lequel le master peut transmettre une directive
  // de bannissement a une instance self-host (qui ne fait que sortir) : une
  // cadence de 6h rendrait un bannissement quasi-imperceptible.
  cron.schedule('*/15 * * * *', async () => {
    await runCronJob('stats-ping', async () => {
      const { pingMasterServer } = await import('../services/system/statsService.js');
      await pingMasterServer(client);
    });
  });

  // Trigger a stats ping shortly after startup (10 seconds) to refresh stats
  setTimeout(() => {
    logger.info('Cron', 'Triggering startup stats ping...');
    import('../services/system/statsService.js')
      .then(({ pingMasterServer }) => pingMasterServer(client))
      .catch((err) => logger.error('Cron', 'Failed to run startup stats ping:', err));
  }, 10_000);

  // ⭐ Serveurs mis en avant sur kotbo.fr : toutes les heures et au démarrage.
  // Hors runCronJob exprès : la file confierait le job à un seul worker, qui ne
  // voit que les serveurs de son shard. Chaque shard synchronise les siens.
  const syncFeatured = () => import('../services/system/featuredGuildsService.js')
    .then(({ syncFeaturedGuilds }) => syncFeaturedGuilds(client))
    .catch((err) => logger.error('Cron', 'Échec de la synchro des serveurs mis en avant :', err));
  cron.schedule('17 * * * *', syncFeatured);
  setTimeout(syncFeatured, 15_000);

  // Publication des statistiques vers les annuaires de bots (Botillon, Top.gg, Discordium).
  // Hors runCronJob pour garantir l'exécution sur le shard 0 qui agrège tous les shards.
  const syncBotLists = () => isInstanceBlocked() ? Promise.resolve() : import('../services/integrations/botListStatsService.js')
    .then(({ syncBotListStats }) => syncBotListStats(client))
    .catch((err) => logger.error('Cron', 'Échec de la publication des stats botlists :', err));
  cron.schedule('*/30 * * * *', syncBotLists);
  setTimeout(syncBotLists, 20_000);

  logger.success('Cron', "Tous les jobs cron sont enregistrés (Suivi d'activité minute activé)");
}
