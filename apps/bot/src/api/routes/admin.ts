import { Client, TextChannel } from 'discord.js';
import { Hono, type Context } from 'hono';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BannedWord } from '@prisma/client';
import prisma from '../../utils/db.js';
import { refreshGuildOwnership } from '../../utils/guildOwnership.js';
import { upsertRetryingRace } from '../../utils/upsertRetry.js';
import { getQueryStats, isReadReplicaConfigured, resetQueryStats } from '../../observability/queryMetrics.js';
import { cache } from '../../utils/cache.js';
import { logger } from '../../utils/logger.js';
import { generateActivationCode, revokeCodeAccess, syncStaffGuildPlan } from '../../utils/activation.js';
import { announceAccessRevoked, extendAccess, formatDuration, normalizeAccessGrant, MAX_ACCESS_DURATION_MINUTES } from '../../services/system/accessService.js';
import { E, UNICODE_FALLBACKS } from '../../utils/emojis.js';
import { isReservedByNicknameModeration } from '../../services/moderation/nicknameModerationService.js';
import { INVITE_SOURCE, recordBotInvite, tagInviteSource } from '../../services/analytics/inviteService.js';
import {
  GIFT_DURATIONS_MONTHS,
  PLAN_KEYS,
  PLAN_REGISTRY,
  TRIAL_DAYS,
  isGiftDuration,
  normalizePlanKey,
  type PlanKey,
} from '@kotbo/contracts';
import { invalidatePlan } from '../../services/system/planService.js';
import { isBillingEnabled } from '../../services/billing/stripeService.js';
import { grantAdminGift } from '../../services/billing/giftService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const servicePath = path.resolve(__dirname, '../../services/analytics/messageScraperService.js');
const guildDataSyncServicePath = path.resolve(__dirname, '../../services/analytics/guildDataSyncService.js');
import { verifyAuthHeaders, resolveAdminAccess, collectShardSnapshots, collectShardGuilds, loadShardingConfig, saveShardingConfig, requestContainerRestart, requestShardRespawn, normalizeGlobalBannedWord, normalizeGlobalBannedWordCategory, cleanupGlobalBannedWords, getGuildName, DISCORD_CLIENT_OWNER_ID, ShardSnapshot, ShardingMode, ShardingConfig, splitPath } from '../shared.js';
import { getKnownGuildNames } from '../../services/core/serverTagService.js';
import {
  getModuleActivationStats,
  getModuleUsageStats,
  getModulePerformanceStats,
  getModuleStatsSummary,
  KOTBO_MODULES,
  type KotboModule,
} from '../../services/analytics/moduleStatsService.js';
import {
  BroadcastMediaError,
  deleteBroadcastMedia,
  listBroadcastMedia,
  markBroadcastMediaUsed,
  storeBroadcastMedia,
} from '../../services/system/broadcastMediaService.js';
import {
  BroadcastValidationError,
  NO_BROADCAST_SOURCE_MESSAGE,
  countBroadcastGuilds,
  deliverBroadcastViaSource,
  finalizeBroadcast,
  getBroadcastSourceConfig,
  getBroadcastSources,
  getBroadcastSourceForGuild,
  getPollResults,
  invalidateGuildSubscriptionCache,
  normalizeBroadcastContent,
  notifyBroadcastToDashboardUsers,
  setBroadcastSourceConfig,
  sourceModeConflict,
  subscribeAllGuildsToBroadcastSource,
  subscribeGuildToBroadcastSource,
  validateBroadcastSourceChannel,
  type BroadcastChannelPref,
  type BroadcastTarget,
  type BroadcastTranslations,
} from '../../services/system/broadcastService.js';
import {
  listAdminAudit,
  listAdminAuditActions,
  recordAdminAudit,
  type AdminAuditEntry,
  type AdminAuditOutcome,
} from '../../services/system/adminAuditService.js';
import { ensureAdminHealthSampling, getAdminHealthSeries } from '../../services/system/adminHealthService.js';
import { collectUserData } from '../../services/system/gdprExportService.js';
import { buildGdprZip } from '../../services/system/gdprZip.js';
import {
  getErrorStats,
  errorPageSize,
  listErrorGroups,
  listErrorOccurrences,
  purgeErrors,
  resolveErrorGroup,
} from '../../services/system/botErrorLogService.js';
import { markErrorResolved, reopenError } from '../../services/system/errorResolutionService.js';
import botPackageJson from '../../../package.json';
import { listLinkedGroups } from '../../services/moderation/adminLinkedAccountsService.js';
import { MIN_TEXT_LENGTH, parseMessageQuery, searchMessagesEverywhere } from '../../services/analytics/adminMessageSearchService.js';
import { MIN_USER_QUERY_LENGTH, searchUsersEverywhere } from '../../services/analytics/adminUserSearchService.js';
import { handleAdminAnalyticsRoutes } from './admin/analytics.js';
import { handleAdminInsightRoutes } from './admin/insights.js';
import { handleAdminAchievementRoutes } from './admin/achievements.js';
import { handleAdminWrappedRoutes } from './admin/wrapped.js';
import { handleAdminWrappedAnnounceRoutes } from './admin/wrappedAnnounce.js';
import { handleAdminAegisTrainingRoutes } from './admin/aegisTraining.js';
import { handleAdminSupportServerRoutes } from './admin/supportServer.js';
import { handleAdminFeaturePageRoutes } from './admin/featurePages.js';
import { parseBotStatus } from '../../services/system/botPresence.js';
import { loadBotStatus, saveBotStatus } from '../../services/system/botPresenceService.js';

import { fail, readBody, requestIp, send } from '../hono/dashboard/kit.js';

const reply = (c: Context, status: number, data: unknown) => send(c, data, status);
const BOT_VERSION: string = botPackageJson.version;
/**
 * `readJsonBody` refuse (415) toute requête sans Content-Type JSON. Les endpoints
 * dont le corps est facultatif s'en servent pour ne le lire que s'il existe, et
 * rester compatibles avec les appels historiques sans corps.
 */
/** Corps accepte par `POST /api/admin/broadcast` et par les modeles d'annonce. */
interface BroadcastRequestBody {
  title?: string;
  message: string;
  color?: string;
  thumbnailUrl?: string;
  imageUrl?: string;
  footerText?: string;
  target?: BroadcastTarget;
  targetGuilds?: string[];
  channelPref?: BroadcastChannelPref;
  pollOptions?: string[];
  pollClosesAt?: string;
  feedbackLabel?: string;
  translations?: BroadcastTranslations;
  dryRun?: boolean;
  /** ISO 8601. Present = annonce programmee au lieu d'un envoi immediat. */
  scheduledAt?: string;
}

function isJsonRequest(c: Context): boolean {
  return c.req.header('content-type')?.includes('application/json') ?? false;
}

const isPort = (n: unknown) => Number.isInteger(n) && (n as number) > 0 && (n as number) <= 65535;
const isCount = (n: unknown) => Number.isInteger(n) && (n as number) >= 0;

export async function handleAdminRoutes(
  c: Context,
  parts: string[],
  url: URL,
  client: Client
): Promise<Response | null> {
  const method = c.req.method;

  if (parts[0] !== 'api' || parts[1] !== 'admin') {
    return null;
  }

  const user = await verifyAuthHeaders(c.req.header('authorization'), c.req.header('cookie'));
  if (!user) {
    return reply(c, 401, { error: 'Non authentifié' });

  }

  // Verification 1: Is bot admin (needed for all /api/admin endpoints)
  const isBotAdmin = await resolveAdminAccess(client, user.userId);
  if (!isBotAdmin) {
    return reply(c, 403, { error: 'Accès administrateur requis' });

  }

  // Trace d'une action sensible, au nom de l'admin connecté et depuis son IP.
  const audit = (entry: Omit<AdminAuditEntry, 'actorId' | 'ip'>) =>
    recordAdminAudit({ ...entry, actorId: user.userId, ip: requestIp(c) });

  // Routes d'analyse commerciale et tunnel d'acquisition
  if (parts[2] === 'analytics') {
    return handleAdminAnalyticsRoutes(c, parts, url, client, user);
  }

  if (parts[2] === 'insights') {
    return handleAdminInsightRoutes(c, parts, url, client);
  }

  if (parts[2] === 'achievements') {
    return handleAdminAchievementRoutes(c, parts, client, user);
  }

  if (parts[2] === 'wrapped-announce') {
    return handleAdminWrappedAnnounceRoutes(c, parts, client, user);
  }

  if (parts[2] === 'wrapped') {
    return handleAdminWrappedRoutes(c, parts, client, user);
  }

  if (parts[2] === 'aegis') {
    return handleAdminAegisTrainingRoutes(c, parts, client, user);
  }

  if (parts[2] === 'support-server') {
    return handleAdminSupportServerRoutes(c, parts, url, client, user);
  }

  if (parts[2] === 'feature-pages') {
    return handleAdminFeaturePageRoutes(c, parts, user);
  }

  // GET /api/admin/health/series - Historique de sante pour les courbes
  if (parts[2] === 'health' && parts[3] === 'series' && method === 'GET') {
    try {
      ensureAdminHealthSampling(client);
      const minutes = Math.min(Math.max(Number(url.searchParams.get('minutes')) || 60, 5), 24 * 60);
      const points = Math.min(Math.max(Number(url.searchParams.get('points')) || 180, 20), 720);
      return reply(c, 200, getAdminHealthSeries(minutes, points));
    } catch (err) {
      logger.error('AdminAPI', 'GET admin health series error:', err);
      return fail(c, err, "Erreur lors du chargement de l'historique de santé", 'AdminAPI');
    }

  }

  // GET /api/admin/query-stats - Profil de cout des requetes Prisma
  //
  // Le profil est accumule en memoire par le process : il repart de zero a
  // chaque redemarrage, et seul le process interroge repond. C'est suffisant
  // ici (une seule instance du bot), mais l'hypothese cesserait de tenir avec
  // plusieurs instances derriere un repartiteur.
  if (parts[2] === 'query-stats' && parts.length === 3 && (method === 'GET' || method === 'DELETE')) {
    if (method === 'DELETE') {
      resetQueryStats();
      await audit({ action: 'query_stats.reset', summary: 'Profil des requêtes Prisma remis à zéro' });
      return reply(c, 200, { ok: true });

    }

    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 500);
    const entries = getQueryStats(limit);
    return reply(c, 200, {
      uptimeSeconds: Math.round(process.uptime()),
      readReplicaConfigured: isReadReplicaConfigured(),
      entries: entries.map((entry) => ({
        ...entry,
        avgMs: entry.count > 0 ? entry.totalMs / entry.count : 0,
      })),
    });

  }

  // GET /api/admin/audit - Journal des actions admin
  if (parts[2] === 'audit' && parts.length === 3 && method === 'GET') {
    try {
      const sinceHours = Number(url.searchParams.get('sinceHours'));
      const outcomeParam = url.searchParams.get('outcome');
      const outcome = outcomeParam === 'OK' || outcomeParam === 'FAILED'
        ? (outcomeParam as AdminAuditOutcome)
        : undefined;

      return reply(c, 200, await listAdminAudit({
        action: url.searchParams.get('action') || undefined,
        actorId: url.searchParams.get('actorId') || undefined,
        targetId: url.searchParams.get('targetId') || undefined,
        outcome,
        search: url.searchParams.get('search') || undefined,
        since: Number.isFinite(sinceHours) && sinceHours > 0
          ? new Date(Date.now() - sinceHours * 3_600_000)
          : undefined,
        limit: Number(url.searchParams.get('limit')) || 50,
        cursor: url.searchParams.get('cursor') || undefined,
      }));
    } catch (err) {
      logger.error('AdminAPI', 'GET admin audit error:', err);
      return fail(c, err, 'Erreur lors du chargement du journal', 'AdminAPI');
    }

  }

  // GET /api/admin/audit/actions - Valeurs disponibles pour le filtre
  if (parts[2] === 'audit' && parts[3] === 'actions' && method === 'GET') {
    try {
      return reply(c, 200, { actions: await listAdminAuditActions() });
    } catch (err) {
      logger.error('AdminAPI', 'GET admin audit actions error:', err);
      return fail(c, err, 'Erreur lors du chargement des actions', 'AdminAPI');
    }

  }

  // GET /api/admin/linked-accounts - Groupes de doubles comptes, tous serveurs confondus
  if (parts[2] === 'linked-accounts' && parts.length === 3 && method === 'GET') {
    try {
      const status = url.searchParams.get('status');
      return reply(c, 200, await listLinkedGroups(client, {
        search: url.searchParams.get('search') || undefined,
        status: status === 'VALIDATED' || status === 'PENDING' ? status : undefined,
        minAccounts: Number(url.searchParams.get('minAccounts')) || undefined,
        offset: Number(url.searchParams.get('offset')) || 0,
        limit: Number(url.searchParams.get('limit')) || 30,
      }));
    } catch (err) {
      logger.error('AdminAPI', 'GET admin linked-accounts error:', err);
      return fail(c, err, 'Erreur lors du chargement des doubles comptes', 'AdminAPI');
    }

  }

  // GET /api/admin/users/search - Sur quels serveurs une personne se retrouve
  if (parts[2] === 'users' && parts[3] === 'search' && parts.length === 4 && method === 'GET') {
    const q = url.searchParams.get('q') ?? '';
    try {
      const result = await searchUsersEverywhere(client, q);
      if (!result) {
        return reply(c, 400, { error: `Saisis au moins ${MIN_USER_QUERY_LENGTH} caractères ou un identifiant Discord.` });
      }
      await audit({ action: 'user.search', summary: `Recherche d'une personne sur tous les serveurs : ${q.trim()}` });
      return reply(c, 200, result);
    } catch (err) {
      logger.error('AdminAPI', 'GET admin user search error:', err);
      return fail(c, err, 'Impossible de chercher cette personne. Réessaie.', 'AdminAPI');
    }
  }

  // GET /api/admin/messages/search - D'ou vient un message, tous serveurs confondus
  if (parts[2] === 'messages' && parts[3] === 'search' && parts.length === 4 && method === 'GET') {
    const query = parseMessageQuery(url.searchParams.get('q') ?? '');
    if (!query) {
      return reply(c, 400, { error: `Saisis au moins ${MIN_TEXT_LENGTH} caractères, un identifiant ou un lien de message.` });
    }
    const offset = Math.max(Math.floor(Number(url.searchParams.get('offset')) || 0), 0);
    try {
      // Lire des messages de tous les serveurs est sensible : chaque recherche est tracee.
      if (offset === 0) {
        await audit({
          action: 'message.search',
          summary: `Recherche de messages sur tous les serveurs : ${url.searchParams.get('q')?.trim()}`,
        });
      }
      return reply(c, 200, await searchMessagesEverywhere(client, query, offset));
    } catch (err) {
      logger.error('AdminAPI', 'GET admin message search error:', err);
      return fail(c, err, 'Impossible de chercher ce message. Réessaie.', 'AdminAPI');
    }

  }

  // GET /api/admin/stats
  if (parts[2] === 'stats' && parts.length === 3 && method === 'GET') {
    try {
      ensureAdminHealthSampling(client);
      const shardSnapshots = await collectShardSnapshots(client);
      const guilds = await collectShardGuilds(client);
      const guildCount = guilds.length;
      const userCount = guilds.reduce((acc: number, guild: { memberCount: number }) => acc + guild.memberCount, 0);
      const activeSanctions = await prisma.sanction.count({ where: { status: 'ACTIVE' } });

      return reply(c, 200, {
        guildCount,
        userCount,
        activeSanctions,
        uptime: Math.floor(process.uptime()),
        memoryUsage: process.memoryUsage(),
        shardCount: shardSnapshots.length,
        onlineShardCount: shardSnapshots.filter((snapshot) => snapshot.status !== 'offline').length,
        averageShardPing: shardSnapshots.length > 0
          ? Math.round(shardSnapshots.reduce((acc: number, snapshot: ShardSnapshot) => acc + snapshot.ping, 0) / shardSnapshots.length)
          : 0,
      });
    } catch (err) {
      logger.error('AdminAPI', 'Error fetching admin stats:', err);
      return fail(c, err, 'Erreur interne du serveur', 'AdminAPI');
    }

  }

  // GET /api/admin/stats/modules - Module statistics
  if (parts[2] === 'stats' && parts[3] === 'modules' && method === 'GET') {
    try {
      const guildId = url.searchParams.get('guildId') || undefined;
      const moduleNameRaw = url.searchParams.get('moduleName') || undefined;
      const moduleName = (moduleNameRaw && (KOTBO_MODULES as readonly string[]).includes(moduleNameRaw)) ? (moduleNameRaw as KotboModule) : undefined;
      const startDate = url.searchParams.get('startDate') || undefined;
      const endDate = url.searchParams.get('endDate') || undefined;
      const periodDays = url.searchParams.get('period') ? parseInt(url.searchParams.get('period')!) : 30;
      const summary = url.searchParams.get('summary') === 'true';

      if (summary) {
        const data = await getModuleStatsSummary({ guildId, periodDays });
        return reply(c, 200, data);
      } else {
        const [activation, usage, performance] = await Promise.all([
          getModuleActivationStats(guildId),
          getModuleUsageStats({ guildId, moduleName, startDate, endDate, periodDays }),
          getModulePerformanceStats({ guildId, moduleName, startDate, endDate, periodDays }),
        ]);

        return reply(c, 200, {
          modules: KOTBO_MODULES,
          activation,
          usage,
          performance,
        });
      }
    } catch (err) {
      logger.error('AdminAPI', 'Error fetching module stats:', err);
      return fail(c, err, 'Erreur interne du serveur', 'AdminAPI');
    }

  }

  // GET /api/admin/guilds
  if (parts[2] === 'guilds' && parts.length === 3 && method === 'GET') {
    try {
      const dbGuilds = await prisma.guild.findMany({
        select: {
          id: true,
          activationCode: true,
          plan: true,
          statsConfig: true,
          serverTemplateAppliedAt: true,
          serverTemplateAppliedBy: true,
          onboardingCompletedAt: true,
        }
      });
      const dbGuildsMap = new Map(dbGuilds.map((guild) => [guild.id, guild] as const));

      // Poids par serveur : images du site (fichiers sur disque) et sauvegardes (JSON en base).
      const [assetSizes, backupSizes] = await Promise.all([
        prisma.siteAsset.groupBy({ by: ['guildId'], _sum: { sizeBytes: true } }),
        prisma.serverBackup.groupBy({ by: ['guildId'], _sum: { sizeBytes: true } }),
      ]);
      const assetBytesById = new Map(assetSizes.map((r) => [r.guildId, r._sum.sizeBytes ?? 0] as const));
      const backupBytesById = new Map(backupSizes.map((r) => [r.guildId, r._sum.sizeBytes ?? 0] as const));

      const shardGuilds = await collectShardGuilds(client);
      interface ShardGuild {
        id: string;
        name: string;
        icon: string | null;
        memberCount: number;
        joinedAt: string | null;
        shardId: number;
      }
      const guilds = shardGuilds.map((g: ShardGuild) => {
        const dbGuild = dbGuildsMap.get(g.id);
        return {
          id: g.id,
          name: g.name,
          icon: g.icon,
          memberCount: g.memberCount,
          joinedAt: g.joinedAt,
          activationCode: dbGuild?.activationCode ?? null,
          plan: normalizePlanKey(dbGuild?.plan),
          statsConfig: dbGuild?.statsConfig ?? null,
          serverTemplateAppliedAt: dbGuild?.serverTemplateAppliedAt?.toISOString() ?? null,
          serverTemplateAppliedBy: dbGuild?.serverTemplateAppliedBy ?? null,
          onboardingCompletedAt: dbGuild?.onboardingCompletedAt?.toISOString() ?? null,
          shardId: g.shardId ?? 0,
          assetsBytes: assetBytesById.get(g.id) ?? 0,
          backupsBytes: backupBytesById.get(g.id) ?? 0,
        };
      });

      return reply(c, 200, { guilds });
    } catch (err) {
      logger.error('AdminAPI', 'Error listing admin guilds:', err);
      return fail(c, err, 'Erreur interne du serveur', 'AdminAPI');
    }

  }

  // Shards management
  if (parts[2] === 'shards') {
    // GET /api/admin/shards
    if (method === 'GET' && parts.length === 3) {
      try {
        const config = await loadShardingConfig();
        const shardSnapshots = await collectShardSnapshots(client);
        return reply(c, 200, {
          config,
          shards: shardSnapshots,
          onlineShardCount: shardSnapshots.filter((snapshot) => snapshot.status !== 'offline').length,
        });
      } catch (err) {
        logger.error('AdminAPI', 'Error loading shards config:', err);
        return fail(c, err, 'Erreur interne', 'AdminAPI');
      }

    }

    // POST /api/admin/shards/restart-all
    if (method === 'POST' && parts.length === 4 && parts[3] === 'restart-all') {
      await audit({
        action: 'shard.restart_all',
        targetType: 'container',
        summary: 'Redémarrage complet du conteneur demandé',
      });
      requestContainerRestart();
      return reply(c, 200, { ok: true, restart: 'container' });

    }

    // POST /api/admin/shards/:shardId/restart
    if (method === 'POST' && parts.length === 5 && parts[4] === 'restart') {
      const shardId = Number(parts[3]);
      if (!Number.isInteger(shardId) || shardId < 0) {
        return reply(c, 400, { error: 'Identifiant de shard invalide.' });

      }

      try {
        requestShardRespawn(shardId);
        await audit({
          action: 'shard.restart',
          targetType: 'shard',
          targetId: String(shardId),
          summary: `Redémarrage du shard #${shardId}`,
        });
        return reply(c, 200, { ok: true, restart: 'shard', targetShard: shardId });
      } catch (err) {
        // Le respawn ciblé a échoué : on retombe sur un redémarrage complet,
        // ce que l'audit doit refléter tel quel.
        await audit({
          action: 'shard.restart',
          targetType: 'shard',
          targetId: String(shardId),
          summary: `Redémarrage du shard #${shardId} impossible : redémarrage du conteneur à la place`,
          outcome: 'FAILED',
        });
        requestContainerRestart();
        return reply(c, 200, { ok: true, restart: 'container', targetShard: shardId });
      }

    }

    // POST /api/admin/shards/reconfigure
    if (method === 'POST' && parts.length === 4 && parts[3] === 'reconfigure') {
      try {
        const body = await readBody<{ mode?: ShardingMode; shardCount?: number }>(c);
        const nextMode: ShardingMode = body?.mode === 'fixed' ? 'fixed' : 'auto';
        const nextShardCount = Number(body?.shardCount);

        if (nextMode === 'fixed' && (!Number.isInteger(nextShardCount) || nextShardCount < 1)) {
          return reply(c, 400, { error: 'Un nombre de shards supérieur à zéro est requis en mode fixe.' });

        }

        const nextConfig: ShardingConfig = {
          mode: nextMode,
          shardCount: nextMode === 'fixed' ? nextShardCount : null,
        };

        await saveShardingConfig(nextConfig);
        const response = reply(c, 200, { ok: true, config: nextConfig, restartRequired: true });
        requestContainerRestart();
        return response;
      } catch (err) {
        logger.error('AdminAPI', 'Error reconfiguring shards:', err);
        return fail(c, err, 'Erreur lors de la reconfiguration', 'AdminAPI');
      }

    }
  }

  // Guild specific invite/leave
  if (parts[2] === 'guilds' && parts.length === 5 && (parts[4] === 'invite' || parts[4] === 'leave')) {
    const guildId = parts[3];

    let guildExists = false;
    // Check if guild exists across shards
    if (client.shard) {
      const results = await client.shard.broadcastEval<boolean, string>((c, id) => c.guilds.cache.has(id), { context: guildId });
      guildExists = results.some((r) => r);
    } else {
      guildExists = client.guilds.cache.has(guildId) || !!(await client.guilds.fetch(guildId).catch(() => null));
    }

    if (!guildExists) {
      return reply(c, 404, { error: 'Serveur introuvable' });

    }

    // POST /api/admin/guilds/:guildId/invite
    if (parts[4] === 'invite' && method === 'POST') {
      // Une invitation fait entrer un admin sur le serveur d'un client.
      const auditInvite = () => audit({
        action: 'guild.invite',
        targetType: 'guild',
        targetId: guildId,
        summary: 'Invitation de support créée (24 h, 1 utilisation)',
      });
      if (client.shard) {
        const results = await client.shard.broadcastEval<{ error?: string; url?: string; code?: string } | null, { guildId: string }>(async (shardClient, context) => {
          const guild = shardClient.guilds.cache.get(context.guildId);
          if (!guild) return null;
          const channel = guild.channels.cache.find(c => c.type === 0 && c.permissionsFor(shardClient.user!)?.has('CreateInstantInvite'));
          if (!channel) return { error: 'NO_CHANNEL' };
          try {
            if (channel && 'createInvite' in channel && typeof channel.createInvite === 'function') {
              const invite = await channel.createInvite({ maxAge: 86400, maxUses: 1 });
              return { url: invite.url, code: invite.code };
            }
            return { error: 'CREATE_FAILED' };
          } catch {
            return { error: 'CREATE_FAILED' };
          }
        }, { context: { guildId } });

        const result = results.find(r => r !== null);
        if (!result) {
          return reply(c, 404, { error: 'Serveur introuvable' });
        } else if (result.error === 'NO_CHANNEL') {
          return reply(c, 400, { error: 'Impossible de créer une invitation (pas de salon textuel ou pas la permission)' });
        } else if (result.error === 'CREATE_FAILED') {
          return reply(c, 500, { error: "Erreur lors de la création de l'invitation" });
        } else if (result.url) {
          // L'invitation est créée sur un autre shard : on la trace depuis ici, la base est partagée.
          if (result.code) {
            await tagInviteSource({
              guildId,
              code: result.code,
              sourceLabel: INVITE_SOURCE.supportAdmin(),
              inviterId: client.user?.id ?? null,
              inviterTag: client.user?.tag ?? null,
              maxUses: 1,
              expiresAt: new Date(Date.now() + 86400 * 1000),
            });
          }
          await auditInvite();
          return reply(c, 200, { url: result.url });
        }
      } else {
        const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
        if (!guild) {
          return reply(c, 404, { error: 'Serveur introuvable' });

        }
        const channel = guild.channels.cache.find(c => c.type === 0 && c.permissionsFor(guild.members.me!)?.has('CreateInstantInvite'));
        if (!channel) {
          return reply(c, 400, { error: 'Impossible de créer une invitation (pas de salon textuel ou pas la permission)' });

        }
        try {
          const invite = await (channel as TextChannel).createInvite({ maxAge: 86400, maxUses: 1 });
          await recordBotInvite(invite, INVITE_SOURCE.supportAdmin());
          await auditInvite();
          return reply(c, 200, { url: invite.url });
        } catch (err) {
          return fail(c, err, "Erreur lors de la création de l'invitation");
        }
      }

    }

    // POST /api/admin/guilds/:guildId/leave
    if (parts[4] === 'leave' && method === 'POST') {
      if (client.shard) {
        const results = await client.shard.broadcastEval<{ success: boolean } | null, { guildId: string }>(async (shardClient, context) => {
          const guild = shardClient.guilds.cache.get(context.guildId);
          if (!guild) return null;
          try {
            Object.assign(guild, { leftByKotbo: true });
            await guild.leave();
            return { success: true };
          } catch {
            return { success: false };
          }
        }, { context: { guildId } });

        const result = results.find(r => r !== null);
        if (!result) {
          return reply(c, 404, { error: 'Serveur introuvable' });
        } else if (result.success) {
          await audit({
            action: 'guild.leave',
            targetType: 'guild',
            targetId: guildId,
            summary: `Bot retiré du serveur ${await getGuildName(client, guildId)}`,
          });
          return reply(c, 200, { success: true });
        } else {
          await audit({
            action: 'guild.leave',
            targetType: 'guild',
            targetId: guildId,
            summary: 'Départ du serveur impossible',
            outcome: 'FAILED',
          });
          return reply(c, 500, { error: 'Impossible de quitter le serveur' });
        }
      } else {
        const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
        if (!guild) {
          return reply(c, 404, { error: 'Serveur introuvable' });

        }
        try {
          const guildName = guild.name;
          Object.assign(guild, { leftByKotbo: true });
          await guild.leave();
          await audit({
            action: 'guild.leave',
            targetType: 'guild',
            targetId: guildId,
            summary: `Bot retiré du serveur ${guildName}`,
          });
          return reply(c, 200, { success: true });
        } catch (err) {
          return fail(c, err, 'Impossible de quitter le serveur');
        }
      }

    }
  }

  // Global Admins CRUD
  if (parts[2] === 'admins') {
    // GET /api/admin/admins
    if (method === 'GET' && parts.length === 3) {
      try {
        const admins = await prisma.globalAdmin.findMany({
          orderBy: { createdAt: 'desc' }
        });
        const enrichedAdmins = await Promise.all(admins.map(async (admin) => {
          try {
            const discordUser = await client.users.fetch(admin.userId);
            return { ...admin, username: discordUser.username, avatarUrl: discordUser.displayAvatarURL() };
          } catch {
            return { ...admin, username: 'Inconnu', avatarUrl: null };
          }
        }));
        return reply(c, 200, { admins: enrichedAdmins });
      } catch (err) {
        return fail(c, err, 'Erreur de base de données');
      }

    }

    // POST /api/admin/admins
    if (method === 'POST' && parts.length === 3) {
      try {
         const body = await readBody<{userId: string}>(c);
         if (!body || !body.userId) {
           return reply(c, 400, { error: 'ID Discord requis' }); 

         }
         const discordUser = await client.users.fetch(body.userId).catch(() => null);
         if (!discordUser) {
           return reply(c, 400, { error: 'Utilisateur Discord introuvable' });
         }
         await upsertRetryingRace(() => prisma.globalAdmin.upsert({
           where: { userId: body.userId },
           update: {},
           create: { userId: body.userId, addedBy: user.userId }
         }));
         await audit({
           action: 'admin.grant',
           targetType: 'user',
           targetId: body.userId,
           summary: `Droits d'administrateur global accordés à ${discordUser.username}`,
         });
         return reply(c, 201, { success: true });
      } catch (err) {
        return fail(c, err, 'Erreur lors du traitement');
      }

    }

    // DELETE /api/admin/admins/:userId
    if (method === 'DELETE' && parts.length === 4) {
       const targetId = parts[3];
       if (DISCORD_CLIENT_OWNER_ID && targetId === DISCORD_CLIENT_OWNER_ID) {
         return reply(c, 403, { error: 'Impossible de supprimer le créateur' }); 

       }
       try {
         await prisma.globalAdmin.delete({ where: { userId: targetId } }).catch(() => {});
         await audit({
           action: 'admin.revoke',
           targetType: 'user',
           targetId,
           summary: "Droits d'administrateur global retirés",
         });
         return reply(c, 200, { success: true });
       } catch (err) {
         return fail(c, err, 'Erreur de base de données');
       }

    }
  }

  // Global Blacklist CRUD
  if (parts[2] === 'blacklist') {
    // GET /api/admin/blacklist
    if (method === 'GET') {
      try {
        const blacklist = await prisma.globalBlacklist.findMany({
          orderBy: { createdAt: 'desc' }
        });
        const enriched = await Promise.all(blacklist.map(async (entry) => {
          try {
            const discordUser = await client.users.fetch(entry.userId);
            return { ...entry, username: discordUser.username, avatarUrl: discordUser.displayAvatarURL() };
          } catch {
            return { ...entry, username: 'Inconnu', avatarUrl: null };
          }
        }));
        return reply(c, 200, { blacklist: enriched });
      } catch (err) {
        return fail(c, err, 'Erreur de base de données');
      }

    }

    // POST /api/admin/blacklist
    if (method === 'POST') {
      try {
         const body = await readBody<{userId: string, reason?: string}>(c);
         if (!body || !body.userId) {
           return reply(c, 400, { error: 'ID Discord requis' });

         }
         const discordUser = await client.users.fetch(body.userId).catch(() => null);
         if (!discordUser) {
           return reply(c, 400, { error: 'Utilisateur Discord introuvable' });
         }
            await prisma.globalBlacklist.upsert({
              where: { userId: body.userId },
              update: { reason: body.reason },
              create: { userId: body.userId, reason: body.reason, addedBy: user.userId }
            });

            const blacklistSet: Set<string> = globalThis.KOTBO_BLACKLIST || new Set();
            blacklistSet.add(body.userId);
            globalThis.KOTBO_BLACKLIST = blacklistSet;

            await audit({
              action: 'blacklist.add',
              targetType: 'user',
              targetId: body.userId,
              summary: `${discordUser.username} ajouté à la blacklist globale`,
              metadata: body.reason ? { reason: body.reason } : undefined,
            });
            return reply(c, 201, { success: true });
      } catch (err) {
        logger.error('AdminAPI', 'Error adding to blacklist:', err);
        return fail(c, err, 'Erreur lors du traitement');
      }

    }

    // DELETE /api/admin/blacklist/:userId
    if (method === 'DELETE' && parts.length === 4) {
       const targetId = parts[3];
       try {
         await prisma.globalBlacklist.delete({ where: { userId: targetId } }).catch(() => {});

         const blacklistSet: Set<string> = globalThis.KOTBO_BLACKLIST;
         if (blacklistSet) {
           blacklistSet.delete(targetId);
         }

         await audit({
           action: 'blacklist.remove',
           targetType: 'user',
           targetId,
           summary: 'Utilisateur retiré de la blacklist globale',
         });
         return reply(c, 200, { success: true });
       } catch (err) {
         return fail(c, err, 'Erreur de base de données');
       }

    }
  }

  // Global Banned Words (blacklist of nicknames/words across servers)
  if (parts[2] === 'banned-words') {
    // GET /api/admin/banned-words
    if (method === 'GET' && parts.length === 3) {
      try {
        const words = await prisma.bannedWord.findMany({
          where: { guildId: null },
          orderBy: [{ word: 'asc' }],
        });
        return reply(c, 200, { words });
      } catch (err) {
        return fail(c, err, 'Erreur interne');
      }

    }

    // POST /api/admin/banned-words
    if (method === 'POST' && parts.length === 3) {
      try {
        const body = await readBody<{ words?: Array<{ word: string; category?: string; enabled?: boolean }> }>(c);
        const entries = Array.isArray(body?.words) ? body.words : [];

        if (entries.length === 0) {
          return reply(c, 400, { error: 'Aucun mot à enregistrer' });

        }

        const seen = new Map<string, { word: string; category: string; enabled: boolean }>();
        for (const entry of entries) {
          const word = normalizeGlobalBannedWord(entry?.word);
          if (!word) continue;

          if (isReservedByNicknameModeration(word)) {
            continue;
          }

          seen.set(word, {
            word,
            category: normalizeGlobalBannedWordCategory(entry?.category),
            enabled: typeof entry?.enabled === 'boolean' ? entry.enabled : true,
          });
        }

        if (seen.size === 0) {
          return reply(c, 400, { error: 'Aucun mot valide à enregistrer' });

        }

        const created: BannedWord[] = [];
        const updated: BannedWord[] = [];

        await prisma.$transaction(async (tx) => {
          for (const entry of seen.values()) {
            const existing = await tx.bannedWord.findFirst({ where: { guildId: null, word: entry.word } });
            if (existing) {
              updated.push(await tx.bannedWord.update({
                where: { id: existing.id },
                data: { category: entry.category, enabled: entry.enabled },
              }));
            } else {
              created.push(await tx.bannedWord.create({
                data: { guildId: null, word: entry.word, category: entry.category, enabled: entry.enabled },
              }));
            }
          }
        });

        const words = await prisma.bannedWord.findMany({
          where: { guildId: null },
          orderBy: [{ word: 'asc' }],
        });

        await audit({
          action: 'banned_word.upsert',
          targetType: 'banned_word',
          summary: `Mots interdits globaux : ${created.length} ajoutés, ${updated.length} modifiés`,
          metadata: { words: [...created, ...updated].map((entry) => entry.word) },
        });
        return reply(c, 200, {
          ok: true,
          createdCount: created.length,
          updatedCount: updated.length,
          words,
        });
      } catch (err) {
        logger.error('AdminAPI', 'Error registering banned words:', err);
        return fail(c, err, 'Erreur serveur', 'AdminAPI');
      }

    }

    // POST /api/admin/banned-words/cleanup
    if (method === 'POST' && parts.length === 4 && parts[3] === 'cleanup') {
      try {
        const result = await cleanupGlobalBannedWords();
        await audit({
          action: 'banned_word.cleanup',
          targetType: 'banned_word',
          summary: `Nettoyage des mots interdits globaux (${result.duplicateCount} doublons retirés)`,
          metadata: { cleanedCount: result.cleanedCount, duplicateCount: result.duplicateCount },
        });
        return reply(c, 200, { ok: true, ...result });
      } catch (err) {
        logger.error('BannedWordsAPI', 'POST banned-words cleanup error:', err);
        return fail(c, err, 'Erreur lors du nettoyage des mots globaux', 'BannedWordsAPI');
      }

    }

    // Operations on a specific banned word
    if (parts.length === 4) {
      const wordId = parts[3];

      // PATCH /api/admin/banned-words/:wordId
      if (method === 'PATCH') {
        try {
          const body = await readBody<{ enabled?: boolean; word?: string; category?: string }>(c);
          const hasEnabled = typeof body?.enabled === 'boolean';
          const hasWord = typeof body?.word === 'string';
          const hasCategory = typeof body?.category === 'string';

          if (!hasEnabled && !hasWord && !hasCategory) {
            return reply(c, 400, { error: 'Au moins un champ doit être fourni' });

          }

          const existing = await prisma.bannedWord.findFirst({ where: { id: wordId, guildId: null } });
          if (!existing) {
            return reply(c, 404, { error: 'Mot global introuvable' });

          }

          const nextWord = hasWord ? normalizeGlobalBannedWord(body.word) : existing.word;
          const nextCategory = hasCategory ? normalizeGlobalBannedWordCategory(body.category) : existing.category;
          const nextEnabled = hasEnabled ? body.enabled : existing.enabled;

          if (!nextWord) {
            return reply(c, 400, { error: 'Le mot ne peut pas être vide' });

          }

          if (isReservedByNicknameModeration(nextWord)) {
            return reply(c, 400, { error: 'Ce mot ne peut pas être banni (réservé par le système de modération)' });

          }

          const duplicate = await prisma.bannedWord.findFirst({
            where: {
              guildId: null,
              word: nextWord,
              NOT: { id: wordId },
            },
          });

          if (duplicate) {
            return reply(c, 409, { error: 'Ce mot global existe déjà' });

          }

          const updated = await prisma.bannedWord.update({
            where: { id: wordId },
            data: { word: nextWord, category: nextCategory, enabled: nextEnabled },
          });

          await audit({
            action: 'banned_word.update',
            targetType: 'banned_word',
            targetId: wordId,
            summary: `Mot interdit global modifié : « ${existing.word} »${existing.word !== updated.word ? ` devient « ${updated.word} »` : ''}`,
            metadata: { word: updated.word, category: updated.category, enabled: updated.enabled },
          });
          return reply(c, 200, { ok: true, word: updated });
        } catch (err) {
          logger.error('BannedWordsAPI', 'PATCH global banned-word error:', err);
          return fail(c, err, 'Erreur lors de la mise à jour', 'BannedWordsAPI');
        }

      }

      // DELETE /api/admin/banned-words/:wordId
      if (method === 'DELETE') {
        try {
          const existing = await prisma.bannedWord.findFirst({ where: { id: wordId, guildId: null } });
          if (!existing) {
            return reply(c, 404, { error: 'Mot global introuvable' });

          }

          await prisma.bannedWord.delete({ where: { id: wordId } });
          await audit({
            action: 'banned_word.delete',
            targetType: 'banned_word',
            targetId: wordId,
            summary: `Mot interdit global supprimé : « ${existing.word} »`,
          });
          return reply(c, 200, { ok: true });
        } catch (err) {
          logger.error('BannedWordsAPI', 'DELETE global banned-word error:', err);
          return fail(c, err, 'Erreur lors de la suppression', 'BannedWordsAPI');
        }

      }
    }
  }

  // GET/PUT /api/admin/bot-status - statuts du bot principal, appliqués en 15 s au plus
  if (parts[2] === 'bot-status' && parts.length === 3 && (method === 'GET' || method === 'PUT')) {
    try {
      if (method === 'GET') return reply(c, 200, await loadBotStatus());
      const settings = parseBotStatus(await readBody<unknown>(c));
      if (!settings) return reply(c, 400, { error: 'Réglage de statut invalide.' });
      await saveBotStatus(settings);
      await audit({ action: 'bot_status.update', summary: `Statuts du bot modifiés (${settings.entries.length})` });
      return reply(c, 200, settings);
    } catch (err) {
      return fail(c, err, 'Impossible de gérer les statuts du bot. Réessaie.', 'AdminAPI');
    }
  }

  // Global Config (Maintenance toggle)
  if (parts[2] === 'config') {
    // GET /api/admin/config
    if (method === 'GET') {
       try {
         const config = await prisma.botGlobalConfig.findUnique({ where: { key: 'MAINTENANCE_MODE' } });
         return reply(c, 200, { maintenance: config?.value === 'true' });
       } catch (err) {
         return fail(c, err, 'Erreur interne');
       }

    }

    // POST /api/admin/config
    if (method === 'POST') {
       try {
         const body = await readBody<{maintenance: boolean}>(c);
         if (!body || typeof body.maintenance !== 'boolean') {
           return reply(c, 400, { error: 'Valeur maintenance (boolean) requise' }); 

         }
         await prisma.botGlobalConfig.upsert({
           where: { key: 'MAINTENANCE_MODE' },
           update: { value: body.maintenance ? 'true' : 'false' },
           create: { key: 'MAINTENANCE_MODE', value: body.maintenance ? 'true' : 'false' }
         });
         globalThis.KOTBO_MAINTENANCE_MODE = body.maintenance;
         await audit({
           action: body.maintenance ? 'maintenance.enable' : 'maintenance.disable',
           summary: body.maintenance ? 'Maintenance globale activée' : 'Maintenance globale désactivée',
         });
         return reply(c, 200, { success: true });
       } catch (err) {
         return fail(c, err, 'Erreur de base de données');
       }

    }
  }

  // Journal des erreurs du bot (voir `botErrorLogService`)
  //   GET    /api/admin/errors?view=groups            groupes d'erreurs identiques
  //   GET    /api/admin/errors?group=:id&cursor=&limit occurrences d'un groupe (de tout le journal sans `group`)
  //   DELETE /api/admin/errors?group=:id              purge un groupe (tout le journal sans `group`)
  // POST | DELETE /api/admin/errors/resolve?group=:id  marque un groupe corrigé, ou le rouvre
  if (parts[2] === 'errors' && parts[3] === 'resolve' && parts.length === 4 && (method === 'POST' || method === 'DELETE')) {
    try {
      const groupId = url.searchParams.get('group');
      const group = groupId ? await resolveErrorGroup(groupId) : null;
      if (!group) return reply(c, 404, { error: "Ce groupe d'erreurs n'existe plus." });
      if (method === 'POST') await markErrorResolved(group, BOT_VERSION, user.userId);
      else await reopenError(group);
      await audit({
        action: method === 'POST' ? 'errors.resolve' : 'errors.reopen',
        summary: method === 'POST' ? `Erreur marquée corrigée en ${BOT_VERSION} : ${group.message}` : `Erreur rouverte : ${group.message}`,
      });
      return reply(c, 200, { success: true });
    } catch (err) {
      return fail(c, err, 'Erreur de base de données');
    }

  }

  // GET /api/admin/errors?view=stats  par jour, par source, nouvelles depuis le démarrage
  if (parts[2] === 'errors' && parts.length === 3 && method === 'GET' && url.searchParams.get('view') === 'stats') {
    try {
      return reply(c, 200, await getErrorStats());
    } catch (err) {
      return fail(c, err, 'Erreur de base de données');
    }

  }

  if (parts[2] === 'errors' && parts.length === 3 && (method === 'GET' || method === 'DELETE')) {
    try {
      const groupId = url.searchParams.get('group');
      const group = groupId !== null ? await resolveErrorGroup(groupId) : null;
      // Le groupe a pu être purgé depuis l'affichage de la liste. Un `group`
      // vide est refusé lui aussi : il ne doit jamais valoir « tout le journal ».
      if (groupId !== null && !group) {
        return reply(c, 404, { error: "Ce groupe d'erreurs n'existe plus." });

      }

      if (method === 'GET') {
        if (url.searchParams.get('view') === 'groups') {
          return reply(c, 200, { groups: await listErrorGroups() });

        }
        const page = await listErrorOccurrences(group, url.searchParams.get('cursor'), errorPageSize(url.searchParams.get('limit')));
        return reply(c, 200, page);

      }

      const count = await purgeErrors(group);
      await audit({
        action: 'errors.purge',
        summary: group
          ? `Groupe d'erreurs purgé (${count} entrées) : ${group.message}`
          : `Journal d'erreurs purgé (${count} entrées)`,
        metadata: group ? { count, group: { message: group.message, source: group.source } } : { count },
      });
      return reply(c, 200, { success: true, count });
    } catch (err) {
      return fail(c, err, 'Erreur de base de données');
    }

  }

  // ============================================================================
  // BROADCAST SYSTEM
  // ============================================================================

  if (parts[2] === 'broadcast') {
    // GET /api/admin/broadcast/emojis - Available custom emojis for the editor
    if (method === 'GET' && parts[3] === 'emojis' && parts.length === 4) {
      const emojiList = Object.entries(E)
        .filter(([, v]) => v && v.startsWith('<'))
        .map(([key, formatted]) => {
          const match = formatted.match(/^<a?:(\w+):\d+>$/);
          return {
            key,
            discordName: match?.[1] || key,
            formatted,
            unicode: UNICODE_FALLBACKS[key] || '❓',
          };
        });
      return reply(c, 200, { emojis: emojiList });

    }

    // ── Medias heberges ─────────────────────────────────────────────────────
    // Une image de broadcast doit vivre derriere une URL publique stable :
    // Discord ne charge ni les `data:` URL ni les liens CDN signes expirables.

    // GET /api/admin/broadcast/media - Bibliotheque d'images
    if (method === 'GET' && parts[3] === 'media' && parts.length === 4) {
      try {
        const limit = Number(url.searchParams.get('limit')) || 60;
        return reply(c, 200, await listBroadcastMedia(limit));
      } catch (err) {
        logger.error('AdminAPI', 'GET broadcast media error:', err);
        return fail(c, err, 'Erreur lors du chargement des images', 'AdminAPI');
      }

    }

    // POST /api/admin/broadcast/media - Upload d'une image
    if (method === 'POST' && parts[3] === 'media' && parts.length === 4) {
      try {
        const body = await readBody<{ fileName?: string; mimeType?: string; data?: string }>(c);
        if (!body?.mimeType || !body?.data) {
          return reply(c, 400, { error: 'mimeType et data sont requis.' });

        }

        const media = await storeBroadcastMedia({
          fileName: body.fileName,
          mimeType: body.mimeType,
          data: body.data,
          uploadedBy: user.userId,
        });

        await audit({
          action: 'broadcast.media.upload',
          targetType: 'broadcast_media',
          targetId: media.id,
          summary: `Image de broadcast hébergée : ${media.fileName} (${Math.round(media.size / 1024)} Ko)`,
        });

        return reply(c, 201, media);
      } catch (err) {
        if (err instanceof BroadcastMediaError) {
          return reply(c, err.statusCode, { error: err.message });

        }
        logger.error('AdminAPI', 'POST broadcast media error:', err);
        return fail(c, err, "Erreur lors de l'upload de l'image", 'AdminAPI');
      }

    }

    // DELETE /api/admin/broadcast/media/:id
    if (method === 'DELETE' && parts[3] === 'media' && parts.length === 5) {
      const deleted = await deleteBroadcastMedia(parts[4]);
      if (deleted) {
        await audit({
          action: 'broadcast.media.delete',
          targetType: 'broadcast_media',
          targetId: parts[4],
          summary: 'Image de broadcast supprimée',
        });
      }
      return reply(c, deleted ? 200 : 404, deleted ? { ok: true } : { error: 'Image introuvable' });

    }

    // ── Modeles d'annonce ───────────────────────────────────────────────────

    // GET /api/admin/broadcast/templates
    if (method === 'GET' && parts[3] === 'templates' && parts.length === 4) {
      try {
        const templates = await prisma.broadcastTemplate.findMany({ orderBy: { updatedAt: 'desc' }, take: 100 });
        return reply(c, 200, { templates });
      } catch (err) {
        logger.error('AdminAPI', 'GET broadcast templates error:', err);
        return fail(c, err, 'Erreur lors du chargement des modèles', 'AdminAPI');
      }

    }

    // POST /api/admin/broadcast/templates
    if (method === 'POST' && parts[3] === 'templates' && parts.length === 4) {
      try {
        const body = await readBody<BroadcastRequestBody & { name?: string }>(c);
        const name = body?.name?.trim();
        if (!name) {
          return reply(c, 400, { error: 'Nom du modèle requis' });

        }
        if (!body?.message?.trim()) {
          return reply(c, 400, { error: 'Message requis' });

        }

        const template = await prisma.broadcastTemplate.create({
          data: {
            name: name.slice(0, 120),
            title: body.title?.trim() || null,
            message: body.message.trim(),
            color: body.color || '#5865F2',
            thumbnailUrl: body.thumbnailUrl?.trim() || null,
            imageUrl: body.imageUrl?.trim() || null,
            footerText: body.footerText?.trim() || null,
            target: body.target || 'ALL',
            targetGuilds: Array.isArray(body.targetGuilds) ? body.targetGuilds : [],
            channelPref: body.channelPref || 'AUTO',
            // Valide comme a l'envoi (longueurs, message requis) ; erreur 400 geree plus bas.
            translations: normalizeBroadcastContent({ message: body.message, translations: body.translations }).translations ?? undefined,
            createdBy: user.userId,
          },
        });
        return reply(c, 201, template);
      } catch (err) {
        logger.error('AdminAPI', 'POST broadcast template error:', err);
        return fail(c, err, 'Erreur lors de la création du modèle', 'AdminAPI');
      }

    }

    // DELETE /api/admin/broadcast/templates/:id
    if (method === 'DELETE' && parts[3] === 'templates' && parts.length === 5) {
      await prisma.broadcastTemplate.delete({ where: { id: parts[4] } }).catch(() => {});
      return reply(c, 200, { ok: true });

    }

    // GET /api/admin/broadcast/:id/deliveries - Rapport serveur par serveur
    if (method === 'GET' && parts.length === 5 && parts[4] === 'deliveries') {
      try {
        const statusFilter = url.searchParams.get('status');
        const deliveries = await prisma.broadcastDelivery.findMany({
          where: {
            broadcastId: parts[3],
            ...(statusFilter && statusFilter !== 'ALL' ? { status: statusFilter } : {}),
          },
          orderBy: [{ status: 'asc' }, { guildName: 'asc' }],
          take: 1000,
        });
        return reply(c, 200, { deliveries });
      } catch (err) {
        logger.error('AdminAPI', 'GET broadcast deliveries error:', err);
        return fail(c, err, 'Erreur lors du chargement du rapport de diffusion', 'AdminAPI');
      }

    }

    // GET /api/admin/broadcast/:id/poll - Resultats du sondage, serveurs confondus
    if (method === 'GET' && parts.length === 5 && parts[4] === 'poll') {
      try {
        const results = await getPollResults(parts[3]);
        if (!results) {
          return reply(c, 404, { error: "Cette annonce n'a pas de sondage." });

        }
        const names = await prisma.broadcastDelivery.findMany({
          where: { broadcastId: parts[3], guildId: { in: results.byGuild.map((row) => row.guildId) } },
          select: { guildId: true, guildName: true },
        });
        const nameById = new Map(names.map((row) => [row.guildId, row.guildName]));
        return reply(c, 200, {
          ...results,
          byGuild: results.byGuild.map((row) => ({
            ...row,
            guildName: nameById.get(row.guildId) ?? client.guilds.cache.get(row.guildId)?.name ?? row.guildId,
          })),
        });
      } catch (err) {
        logger.error('AdminAPI', 'GET broadcast poll error:', err);
        return fail(c, err, 'Erreur lors du chargement des résultats', 'AdminAPI');
      }

    }

    // GET /api/admin/broadcast/:id/feedback - Retours reçus via la demande d'avis
    if (method === 'GET' && parts.length === 5 && parts[4] === 'feedback') {
      try {
        const rows = await prisma.broadcastFeedback.findMany({
          where: { broadcastId: parts[3] },
          orderBy: { createdAt: 'desc' },
          take: 200,
        });
        const names = await prisma.broadcastDelivery.findMany({
          where: { broadcastId: parts[3], guildId: { in: [...new Set(rows.map((row) => row.guildId))] } },
          select: { guildId: true, guildName: true },
        });
        const nameById = new Map(names.map((row) => [row.guildId, row.guildName]));
        return reply(c, 200, {
          feedbacks: rows.map((row) => ({
            id: row.id,
            userId: row.userId,
            guildId: row.guildId,
            guildName: nameById.get(row.guildId) ?? client.guilds.cache.get(row.guildId)?.name ?? row.guildId,
            content: row.content,
            createdAt: row.createdAt.toISOString(),
          })),
        });
      } catch (err) {
        logger.error('AdminAPI', 'GET broadcast feedback error:', err);
        return fail(c, err, 'Erreur lors du chargement des retours', 'AdminAPI');
      }

    }

    // POST /api/admin/broadcast/:id/cancel - Annule une annonce programmee
    if (method === 'POST' && parts.length === 5 && parts[4] === 'cancel') {
      try {
        const cancelled = await prisma.broadcastLog.updateMany({
          where: { id: parts[3], status: 'SCHEDULED' },
          data: { status: 'CANCELLED', cancelledBy: user.userId, finishedAt: new Date() },
        });
        if (cancelled.count === 0) {
          return reply(c, 409, { error: "Cette annonce n'est plus annulable (déjà envoyée ou en cours)." });

        }
        await audit({
          action: 'broadcast.cancel',
          targetType: 'broadcast',
          targetId: parts[3],
          summary: 'Annonce programmée annulée',
        });
        return reply(c, 200, { ok: true });
      } catch (err) {
        logger.error('AdminAPI', 'POST broadcast cancel error:', err);
        return fail(c, err, "Erreur lors de l'annulation", 'AdminAPI');
      }

    }

    // GET /api/admin/broadcast/channels - Per-guild broadcast channel configuration
    if (method === 'GET' && parts[3] === 'channels' && parts.length === 4) {
      try {
        interface ShardGuildChannels {
          id: string;
          name: string;
          icon: string | null;
          memberCount: number;
          channels: { id: string; name: string; type: number; category: string | null; position: number }[];
        }

        let shardGuildChannels: ShardGuildChannels[];
        if (client.shard) {
          const results = await client.shard.broadcastEval<ShardGuildChannels[]>((shardClient) =>
            shardClient.guilds.cache.map((guild) => ({
              id: guild.id,
              name: guild.name,
              icon: guild.iconURL(),
              memberCount: guild.memberCount,
              channels: guild.channels.cache
                .filter((ch): ch is import('discord.js').TextChannel | import('discord.js').NewsChannel =>
                  (ch.type === 0 || ch.type === 5) && !!ch.permissionsFor(shardClient.user!)?.has(['ViewChannel', 'SendMessages']))
                .map((ch) => ({ id: ch.id, name: ch.name, type: ch.type, category: ch.parent?.name ?? null, position: ch.rawPosition }))
                .sort((a, b) => a.position - b.position),
            }))
          );
          shardGuildChannels = results.flat();
        } else {
          shardGuildChannels = client.guilds.cache.map((guild) => ({
            id: guild.id,
            name: guild.name,
            icon: guild.iconURL(),
            memberCount: guild.memberCount,
            channels: guild.channels.cache
              .filter((ch): ch is import('discord.js').TextChannel | import('discord.js').NewsChannel =>
                (ch.type === 0 || ch.type === 5) && !!ch.permissionsFor(client.user!)?.has(['ViewChannel', 'SendMessages']))
              .map((ch) => ({ id: ch.id, name: ch.name, type: ch.type, category: ch.parent?.name ?? null, position: ch.rawPosition }))
              .sort((a, b) => a.position - b.position),
          }));
        }

        const [dbGuilds, { fr: sourceChannel, en: sourceChannelEn }] = await Promise.all([
          prisma.guild.findMany({
            select: { id: true, broadcastChannelId: true },
          }),
          getBroadcastSources(),
        ]);
        const dbMap = new Map(dbGuilds.map((g) => [g.id, g] as const));

        const guilds = shardGuildChannels.map((g) => {
          const dbG = dbMap.get(g.id);
          const configuredId = dbG?.broadcastChannelId ?? null;
          const configured = configuredId ? g.channels.find((ch) => ch.id === configuredId) ?? null : null;
          return {
            id: g.id,
            name: g.name,
            icon: g.icon,
            memberCount: g.memberCount,
            broadcastChannelId: configuredId,
            broadcastChannelName: configured?.name ?? null,
            channelStatus: (!configuredId ? 'UNSET' : configured ? 'OK' : 'MISSING') as 'UNSET' | 'OK' | 'MISSING',
            channels: g.channels,
          };
        }).sort((a, b) => a.name.localeCompare(b.name));

        return reply(c, 200, { guilds, sourceChannel, sourceChannelEn });
      } catch (err) {
        logger.error('AdminAPI', 'GET broadcast channels error:', err);
        return fail(c, err, 'Erreur lors de la récupération des salons', 'AdminAPI');
      }

    }

    // PUT /api/admin/broadcast/source - Configure le salon d'annonces source (non code en dur)
    if (method === 'PUT' && parts[3] === 'source' && parts.length === 4) {
      try {
        const body = await readBody<{ guildId?: string | null; channelId?: string | null; lang?: 'fr' | 'en' }>(c);
        const lang = body?.lang === 'en' ? 'en' : 'fr';
        const guildId = body?.guildId?.trim() || null;
        const channelId = body?.channelId?.trim() || null;

        if (!guildId && !channelId) {
          await setBroadcastSourceConfig(null, lang);
          await audit({
            action: 'broadcast.source.clear',
            targetType: 'broadcast_source',
            summary: `Salon d'annonces source ${lang.toUpperCase()} retiré`,
          });
          return reply(c, 200, { ok: true, sourceChannel: null });
        }

        if (!guildId || !channelId) {
          return reply(c, 400, { error: 'Serveur et salon requis.' });
        }

        const check = await validateBroadcastSourceChannel(client, guildId, channelId);
        if (!check.ok) {
          return reply(c, 400, { error: check.error });
        }

        const config = { guildId, channelId };
        await setBroadcastSourceConfig(config, lang);
        const subscribeSummary = await subscribeAllGuildsToBroadcastSource(client, { maxImmediate: 25 });
        await audit({
          action: 'broadcast.source.update',
          targetType: 'broadcast_source',
          targetId: channelId,
          summary: `Salon d'annonces source ${lang.toUpperCase()} défini : #${check.channelName} (${check.guildName}) — ${subscribeSummary.subscribed} abonné(s), ${subscribeSummary.alreadySubscribed} déjà abonné(s)`,
          metadata: {
            ...config,
            subscribed: subscribeSummary.subscribed,
            alreadySubscribed: subscribeSummary.alreadySubscribed,
            skipped: subscribeSummary.skipped,
            failed: subscribeSummary.failed,
            pending: subscribeSummary.pending ?? 0,
          },
        });

        return reply(c, 200, {
          ok: true,
          sourceChannel: config,
          guildName: check.guildName,
          channelName: check.channelName,
          subscribeSummary,
        });
      } catch (err) {
        logger.error('AdminAPI', 'PUT broadcast source error:', err);
        return fail(c, err, "Erreur lors de la configuration du salon d'annonces source", 'AdminAPI');
      }
    }

    // POST /api/admin/broadcast/source/subscribe-all - Abonne tous les serveurs au salon d'annonces source
    if (method === 'POST' && parts[3] === 'source' && parts[4] === 'subscribe-all' && parts.length === 5) {
      try {
        const source = await getBroadcastSourceConfig();
        if (!source) {
          return reply(c, 400, { error: "Aucun salon d'annonces source n'est configuré." });
        }

        const summary = await subscribeAllGuildsToBroadcastSource(client);
        await audit({
          action: 'broadcast.source.subscribe_all',
          targetType: 'broadcast_source',
          targetId: source.channelId,
          summary: `Abonnement global : ${summary.subscribed} abonné(s), ${summary.alreadySubscribed} déjà abonné(s), ${summary.skipped} ignoré(s), ${summary.failed} échec(s)`,
          metadata: {
            total: summary.total,
            subscribed: summary.subscribed,
            alreadySubscribed: summary.alreadySubscribed,
            skipped: summary.skipped,
            failed: summary.failed,
          },
        });

        return reply(c, 200, summary);
      } catch (err) {
        logger.error('AdminAPI', 'POST broadcast subscribe-all error:', err);
        return fail(c, err, "Erreur lors de l'abonnement des serveurs", 'AdminAPI');
      }
    }

    // POST /api/admin/broadcast/channels/:guildId/subscribe - Abonne un serveur au salon source
    if (method === 'POST' && parts[3] === 'channels' && parts[5] === 'subscribe' && parts.length === 6) {
      const guildId = parts[4];
      try {
        const source = await getBroadcastSourceForGuild(client, guildId);
        if (!source) {
          return reply(c, 400, { error: "Aucun salon d'annonces source n'est configuré pour ce serveur." });
        }

        const result = await subscribeGuildToBroadcastSource(client, guildId, source.channelId);
        return reply(c, result.status === 'FAILED' ? 400 : 200, result);
      } catch (err) {
        logger.error('AdminAPI', 'POST broadcast channel subscribe error:', err);
        return fail(c, err, "Erreur lors de l'abonnement du serveur", 'AdminAPI');
      }
    }

    // PUT /api/admin/broadcast/channels/:guildId - Set the broadcast channel for a guild
    if (method === 'PUT' && parts[3] === 'channels' && parts.length === 5) {
      const guildId = parts[4];
      try {
        const body = await readBody<{ channelId?: string | null }>(c);
        const channelId = body?.channelId?.trim() || null;

        if (channelId) {
          let check: { ok: boolean; reason?: string } | null = null;
          if (client.shard) {
            const results = await client.shard.broadcastEval<{ ok: boolean; reason?: string } | null, { guildId: string; channelId: string }>((shardClient, ctx) => {
              const guild = shardClient.guilds.cache.get(ctx.guildId);
              if (!guild) return null;
              const ch = guild.channels.cache.get(ctx.channelId);
              if (!ch || (ch.type !== 0 && ch.type !== 5)) return { ok: false, reason: 'NOT_FOUND' };
              const canSend = !!ch.permissionsFor(shardClient.user!)?.has(['ViewChannel', 'SendMessages']);
              return canSend ? { ok: true } : { ok: false, reason: 'NO_PERMS' };
            }, { context: { guildId, channelId } });
            check = results.find((r) => r !== null) ?? null;
          } else {
            const guild = client.guilds.cache.get(guildId);
            if (guild) {
              const ch = guild.channels.cache.get(channelId);
              if (!ch || (ch.type !== 0 && ch.type !== 5)) check = { ok: false, reason: 'NOT_FOUND' };
              else check = ch.permissionsFor(client.user!)?.has(['ViewChannel', 'SendMessages']) ? { ok: true } : { ok: false, reason: 'NO_PERMS' };
            }
          }

          if (!check) {
            return reply(c, 404, { error: 'Serveur introuvable' });

          }
          if (!check.ok) {
            return reply(c, 400, { error: check.reason === 'NO_PERMS' ? "Le bot ne peut pas écrire dans ce salon" : 'Salon introuvable sur ce serveur' });

          }
        }

        await prisma.guild.upsert({
          where: { id: guildId },
          update: { broadcastChannelId: channelId },
          create: { id: guildId, broadcastChannelId: channelId },
        });
        invalidateGuildSubscriptionCache(guildId);

        let subscription = null;
        if (channelId) {
          const source = await getBroadcastSourceForGuild(client, guildId);
          if (source) {
            subscription = await subscribeGuildToBroadcastSource(client, guildId, source.channelId, channelId);
          }
        }

        return reply(c, 200, { ok: true, guildId, channelId, subscription });
      } catch (err) {
        logger.error('AdminAPI', 'PUT broadcast channel error:', err);
        return fail(c, err, 'Erreur lors de la configuration du salon', 'AdminAPI');
      }

    }

    // GET /api/admin/broadcast - Broadcast history
    if (method === 'GET' && parts.length === 3) {
      try {
        const limit = Math.min(Number(url.searchParams.get('limit')) || 20, 100);
        const logs = await prisma.broadcastLog.findMany({
          orderBy: { createdAt: 'desc' },
          take: limit,
        });
        const enriched = await Promise.all(logs.map(async (log) => {
          try {
            const discordUser = await client.users.fetch(log.sentBy);
            return { ...log, username: discordUser.username, avatarUrl: discordUser.displayAvatarURL() };
          } catch {
            return { ...log, username: 'Inconnu', avatarUrl: null };
          }
        }));
        return reply(c, 200, { logs: enriched });
      } catch (err) {
        logger.error('AdminAPI', 'GET broadcast history error:', err);
        return fail(c, err, "Erreur lors de la récupération de l'historique", 'AdminAPI');
      }

    }

    // DELETE /api/admin/broadcast/:id - Delete a broadcast log entry
    if (method === 'DELETE' && parts.length === 4) {
      try {
        await prisma.broadcastLog.delete({ where: { id: parts[3] } }).catch(() => {});
        return reply(c, 200, { ok: true });
      } catch (err) {
        return fail(c, err, 'Erreur lors de la suppression');
      }

    }

    // POST /api/admin/broadcast - Envoi immediat, programmation ou simulation
    if (method === 'POST' && parts.length === 3) {
      try {
        const body = await readBody<BroadcastRequestBody>(c);
        if (!body) {
          return reply(c, 400, { error: 'Corps de requête requis' });

        }

        let normalized;
        try {
          normalized = normalizeBroadcastContent(body);
        } catch (err) {
          if (err instanceof BroadcastValidationError) {
            return reply(c, 400, { error: err.message, field: err.field });

          }
          throw err;
        }

        // Une seule voie d'envoi : le salon source, que Discord diffuse aux salons abonnes.
        // Plus d'envoi serveur par serveur, c'est lui qui declenchait les 429.
        const { fr: sourceConfig, en: sourceEn } = await getBroadcastSources();
        if (!sourceConfig) {
          return reply(c, 400, { error: NO_BROADCAST_SOURCE_MESSAGE });
        }
        if (!normalized.translations?.en) {
          return reply(c, 400, { error: 'La version anglaise de l’annonce est obligatoire.', field: 'translations' });
        }
        const conflict = sourceModeConflict(normalized);
        if (conflict) {
          return reply(c, 400, { error: conflict });
        }
        const totalTargeted = Math.max(1, await countBroadcastGuilds(client));

        // Simulation : on renvoie la cible et les avertissements sans rien envoyer.
        if (body.dryRun === true) {
          return reply(c, 200, {
            dryRun: true,
            viaSourceChannel: true,
            sourceChannel: sourceConfig,
            totalTargeted,
            target: normalized.target,
            channelPref: normalized.channelPref,
            warnings: normalized.warnings,
            unconfiguredCount: 0,
          });
        }

        // Programmation : on persiste sans envoyer, le planificateur reprend la main.
        const scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null;
        if (scheduledAt && Number.isNaN(scheduledAt.getTime())) {
          return reply(c, 400, { error: 'Date de programmation invalide.', field: 'scheduledAt' });

        }
        if (scheduledAt && scheduledAt.getTime() < Date.now() - 60_000) {
          return reply(c, 400, { error: 'La date de programmation est dans le passé.', field: 'scheduledAt' });

        }

        const record = await prisma.broadcastLog.create({
          data: {
            sentBy: user.userId,
            title: normalized.title,
            message: body.message.trim(),
            color: normalized.color,
            thumbnailUrl: normalized.thumbnailUrl,
            imageUrl: normalized.imageUrl,
            footerText: normalized.footerText,
            target: normalized.target,
            targetGuilds: normalized.targetGuilds,
            channelPref: normalized.channelPref,
            pollOptions: normalized.pollOptions,
            pollClosesAt: normalized.pollClosesAt,
            feedbackLabel: normalized.feedbackLabel,
            translations: normalized.translations ?? undefined,
            totalTargeted,
            status: scheduledAt ? 'SCHEDULED' : 'SENDING',
            scheduledAt,
            startedAt: scheduledAt ? null : new Date(),
          },
        });

        if (scheduledAt) {
          await audit({
            action: 'broadcast.schedule',
            targetType: 'broadcast',
            targetId: record.id,
            summary: `Annonce programmée pour ${scheduledAt.toISOString()} vers ${totalTargeted} serveur(s)`,
            metadata: { target: normalized.target, channelPref: normalized.channelPref },
          });
          return reply(c, 200, {
            success: true,
            scheduled: true,
            broadcastId: record.id,
            scheduledAt: scheduledAt.toISOString(),
            totalTargeted,
            warnings: normalized.warnings,
          });

        }

        const deliveries = await deliverBroadcastViaSource(client, sourceConfig, {
          broadcastId: record.id,
          title: normalized.title,
          message: normalized.message,
          color: normalized.color,
          thumbnailUrl: normalized.thumbnailUrl,
          imageUrl: normalized.imageUrl,
          footerText: normalized.footerText,
          hasPoll: normalized.pollOptions.length > 0,
          feedbackLabel: normalized.feedbackLabel,
          translations: normalized.translations,
        }, sourceEn);

        const finalTotal = deliveries.length;
        const { successCount, failCount } = await finalizeBroadcast(record.id, deliveries, finalTotal);
        await markBroadcastMediaUsed([normalized.imageUrl, normalized.thumbnailUrl, normalized.translations?.en?.imageUrl]);

        if (successCount > 0) {
          void notifyBroadcastToDashboardUsers({
            id: record.id,
            title: normalized.title,
            message: normalized.message,
            pollOptions: normalized.pollOptions,
            feedbackLabel: normalized.feedbackLabel,
          }).catch((err) => logger.warn('AdminAPI', `Notifications dashboard en échec pour ${record.id}: ${(err as Error).message}`));
        }

        await audit({
          action: 'broadcast.send',
          targetType: 'broadcast',
          targetId: record.id,
          summary: `Annonce envoyée : ${successCount} succès, ${failCount} échec(s) sur ${finalTotal} serveur(s)`,
          metadata: { target: normalized.target, channelPref: normalized.channelPref, hasImage: Boolean(normalized.imageUrl) },
          outcome: successCount > 0 ? 'OK' : 'FAILED',
        });

        return reply(c, 200, {
          success: true,
          broadcastId: record.id,
          successCount,
          failCount,
          totalTargeted: finalTotal,
          warnings: normalized.warnings,
          // Detail borne : la page en affiche l'essentiel, le reste vient de
          // `/api/admin/broadcast/:id/deliveries` a la demande.
          failures: deliveries.filter((d) => d.status !== 'SENT').slice(0, 50),
        });
      } catch (err: unknown) {
        const errMessage = err instanceof Error ? err.message : String(err);
        logger.error('AdminAPI', `Broadcast error: ${errMessage}`);
        return reply(c, 500, { error: "Erreur lors de l'envoi du broadcast" });
      }

    }
  }

  // --- GLOBAL ADMIN CODES AND DEACTIVATION ---
  const isGlobalAdmin = await resolveAdminAccess(client, user.userId);
  if (!isGlobalAdmin) {
    return reply(c, 403, { error: 'Accès réservé aux administrateurs globaux Kotbo.' });

  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Facturation - reprise en main d'un serveur
  //
  // Ces routes existent parce que Stripe ne couvre pas tout : un partenariat,
  // un geste commercial après une panne, un abonnement créé à la main dans
  // l'interface Stripe, un essai gâché. Chacune de ces situations se règle ici
  // plutôt que par un UPDATE en base, ce qui laisse une trace dans le journal
  // d'audit et purge les caches qu'un UPDATE aurait laissés périmés.
  // ═══════════════════════════════════════════════════════════════════════════

  // GET /api/admin/billing : état commercial de tous les serveurs connus
  if (parts.length === 3 && parts[2] === 'billing' && method === 'GET') {
    try {
      const shardGuilds = await collectShardGuilds(client);
      const shardGuildNames = new Map(shardGuilds.map((g: { id: string; name: string }) => [g.id, g.name] as const));
      const liveGuildIds = new Set(shardGuilds.map((g: { id: string }) => g.id));

      const [rows, trials] = await Promise.all([
        prisma.guild.findMany({
          select: {
            id: true,
            plan: true,
            accessType: true,
            accessExpiresAt: true,
            stripeCustomerId: true,
            stripeSubscriptionId: true,
            stripeSubscriptionStatus: true,
            stripeCurrentPeriodEnd: true,
            stripeCancelAtPeriodEnd: true,
          },
        }),
        prisma.billingTrial.findMany({
          select: { guildId: true, discordUserId: true, subscriptionId: true, reservedAt: true, startedAt: true },
        }),
      ]);

      const trialByGuild = new Map(trials.map((t) => [t.guildId, t] as const));
      const absentGuildIds = rows.map((r) => r.id).filter((id) => !liveGuildIds.has(id));
      const knownNames = absentGuildIds.length > 0 ? await getKnownGuildNames(client, absentGuildIds) : new Map<string, string>();

      const guilds = rows.map((row) => {
        const trial = trialByGuild.get(row.id) ?? null;
        return {
          id: row.id,
          // Un serveur peut être en base sans que le bot y soit encore (il l'a
          // quitté, ou il est sur une autre instance) : on ne le cache pas, son
          // abonnement continue d'exister.
          name: shardGuildNames.get(row.id) ?? knownNames.get(row.id) ?? null,
          present: liveGuildIds.has(row.id),
          plan: normalizePlanKey(row.plan),
          accessType: row.accessType,
          accessExpiresAt: row.accessExpiresAt,
          stripeCustomerId: row.stripeCustomerId,
          stripeSubscriptionId: row.stripeSubscriptionId,
          stripeSubscriptionStatus: row.stripeSubscriptionStatus,
          stripeCurrentPeriodEnd: row.stripeCurrentPeriodEnd,
          stripeCancelAtPeriodEnd: row.stripeCancelAtPeriodEnd,
          trial: trial
            ? {
                discordUserId: trial.discordUserId,
                // Sans abonnement rattaché, la ligne n'est qu'une réservation :
                // quelqu'un a ouvert la page de paiement sans aller au bout.
                consumed: Boolean(trial.subscriptionId),
                reservedAt: trial.reservedAt,
                startedAt: trial.startedAt,
              }
            : null,
        };
      });

      const counts: Record<string, number> = {};
      for (const key of PLAN_KEYS) counts[key] = 0;
      for (const guild of guilds) counts[guild.plan] = (counts[guild.plan] ?? 0) + 1;

      return reply(c, 200, {
        enabled: isBillingEnabled(),
        // Pro et Ultimate ne s'attribuent plus ; restent listés tant qu'un serveur les a.
        plans: PLAN_REGISTRY.filter((d) => d.listed || d.key === 'CUSTOM' || (counts[d.key] ?? 0) > 0).map((definition) => ({ key: definition.key, name: definition.name })),
        counts,
        trialDays: TRIAL_DAYS,
        subscriptions: guilds.filter((g) => g.stripeSubscriptionId).length,
        trials: trials.filter((t) => t.subscriptionId).length,
        guilds,
      });
    } catch (err) {
      logger.error('AdminAPI', "Erreur lors de la lecture de l'état de facturation :", err);
      return fail(c, err, "Erreur lors de la lecture de l'état de facturation.", 'AdminAPI');
    }

  }

  // PUT /api/admin/guilds/:guildId/plan : pose une offre à la main
  if (parts.length === 5 && parts[2] === 'guilds' && parts[4] === 'plan' && method === 'PUT') {
    const guildId = parts[3];
    try {
      const body = await readBody<{ plan?: string; reason?: string }>(c);
      const requested = typeof body?.plan === 'string' ? body.plan.toUpperCase() : '';

      // `normalizePlanKey` retomberait silencieusement sur FREE : ici on refuse,
      // une faute de frappe ne doit pas fermer les modules d'un client.
      if (!(PLAN_KEYS as readonly string[]).includes(requested)) {
        return reply(c, 400, { error: `Offre inconnue. Attendu : ${PLAN_KEYS.join(', ')}.` });

      }

      const plan = requested as PlanKey;
      const reason = typeof body?.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'geste administrateur';

      // `upsert` : un serveur peut n'avoir aucune ligne (jamais configuré) et
      // recevoir tout de même une offre négociée avant sa première connexion.
      await prisma.guild.upsert({
        where: { id: guildId },
        update: { plan },
        create: { id: guildId, plan },
      });
      await invalidatePlan(guildId);

      await audit({
        action: 'guild.plan.set',
        targetType: 'guild',
        targetId: guildId,
        summary: `Offre de ${await getGuildName(client, guildId)} posée à ${plan} (${reason})`,
        metadata: { plan, reason },
      });

      return reply(c, 200, {
        ok: true,
        plan,
        message: `Offre posée à ${plan}. Les modules suivent d'ici trente secondes (durée du cache).`,
      });
    } catch (err) {
      logger.error('AdminAPI', "Erreur lors de la pose de l'offre :", err);
      return fail(c, err, "Erreur lors de la pose de l'offre.", 'AdminAPI');
    }

  }

  // POST /api/admin/guilds/:guildId/billing/gift : offre une période à un serveur
  if (parts.length === 6 && parts[2] === 'guilds' && parts[4] === 'billing' && parts[5] === 'gift' && method === 'POST') {
    const guildId = parts[3];
    try {
      const body = await readBody<{ plan?: string; months?: number; note?: string }>(c);
      const requested = typeof body?.plan === 'string' ? body.plan.toUpperCase() : '';

      if (!(PLAN_KEYS as readonly string[]).includes(requested) || requested === 'FREE') {
        return reply(c, 400, { error: `Offre inconnue. Attendu : ${PLAN_KEYS.filter((k) => k !== 'FREE').join(', ')}.` });

      }

      const months = Number(body?.months);
      if (!isGiftDuration(months)) {
        return reply(c, 400, { error: `Durée invalide. Attendu : ${GIFT_DURATIONS_MONTHS.join(', ')} mois.` });

      }

      // Passe par le même chemin qu'un cadeau acheté : activation si le serveur
      // ne l'était pas, offre posée par `planService`, durée par
      // `accessService`. L'historique d'un serveur ne doit pas dépendre de la
      // façon dont il a obtenu son offre.
      const { application, gift } = await grantAdminGift({
        guildId,
        plan: requested as PlanKey,
        months,
        actorId: user.userId,
        note: body?.note ?? null,
      });

      await audit({
        action: 'guild.billing.gift',
        targetType: 'guild',
        targetId: guildId,
        summary: `${gift.planName} offert à ${await getGuildName(client, guildId)} pour ${months} mois`,
        metadata: { plan: gift.plan, months, giftId: gift.id, note: gift.note },
      });

      return reply(c, 200, {
        ok: true,
        gift,
        message: application.keptPermanentAccess
          ? `${gift.planName} posé. Ce serveur a un accès permanent : aucune date d'expiration n'a été écrite.`
          : `${gift.planName} offert pour ${months} mois.`,
      });
    } catch (err) {
      logger.error('AdminAPI', "Erreur lors de l'attribution d'un cadeau :", err);
      return fail(c, err, "Erreur lors de l'attribution du cadeau.", 'AdminAPI');
    }

  }

  // POST /api/admin/guilds/:guildId/billing/detach : coupe le lien avec Stripe
  if (parts.length === 6 && parts[2] === 'guilds' && parts[4] === 'billing' && parts[5] === 'detach' && method === 'POST') {
    const guildId = parts[3];
    try {
      // On n'annule rien côté Stripe : un abonnement continue de se facturer
      // tant qu'il n'est pas résilié là-bas. Cette route ne fait qu'oublier le
      // lien de notre côté, pour un serveur dont la facturation est reprise
      // hors ligne ou dont l'abonnement a été déplacé sur un autre compte.
      const existing = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { stripeSubscriptionId: true, stripeCustomerId: true },
      });

      if (!existing) {
        return reply(c, 404, { error: "Ce serveur n'est pas enregistré." });

      }

      await prisma.guild.update({
        where: { id: guildId },
        data: {
          stripeCustomerId: null,
          stripeSubscriptionId: null,
          stripeSubscriptionStatus: null,
          stripePriceId: null,
          stripeCancelAtPeriodEnd: false,
          stripeCurrentPeriodEnd: null,
        },
      });
      await invalidatePlan(guildId);

      await audit({
        action: 'guild.billing.detach',
        targetType: 'guild',
        targetId: guildId,
        summary: `Facturation Stripe détachée de ${await getGuildName(client, guildId)}`,
        metadata: {
          previousSubscriptionId: existing.stripeSubscriptionId,
          previousCustomerId: existing.stripeCustomerId,
        },
      });

      return reply(c, 200, {
        ok: true,
        message: existing.stripeSubscriptionId
          ? "Lien Stripe oublié. L'abonnement continue d'exister côté Stripe : le résilier là-bas si le client ne doit plus être débité."
          : 'Lien Stripe oublié.',
      });
    } catch (err) {
      logger.error('AdminAPI', 'Erreur lors du détachement de la facturation :', err);
      return fail(c, err, 'Erreur lors du détachement de la facturation.', 'AdminAPI');
    }

  }

  // POST /api/admin/guilds/:guildId/billing/trial-reset : rend son essai gratuit
  if (parts.length === 6 && parts[2] === 'guilds' && parts[4] === 'billing' && parts[5] === 'trial-reset' && method === 'POST') {
    const guildId = parts[3];
    try {
      const trial = await prisma.billingTrial.findUnique({ where: { guildId } });
      if (!trial) {
        return reply(c, 404, { error: "Ce serveur n'a jamais ouvert d'essai." });

      }

      // La ligne porte les deux gardes à la fois : la supprimer rend l'essai au
      // serveur *et* au compte Discord qui l'avait déclenché. C'est voulu - on
      // ne peut pas en rendre un sans l'autre - mais ça se dit.
      await prisma.billingTrial.delete({ where: { guildId } });

      await audit({
        action: 'guild.billing.trial_reset',
        targetType: 'guild',
        targetId: guildId,
        summary: `Essai gratuit rendu à ${await getGuildName(client, guildId)}`,
        metadata: { discordUserId: trial.discordUserId, consumed: Boolean(trial.subscriptionId) },
      });

      return reply(c, 200, {
        ok: true,
        message: `Essai rendu au serveur et au compte ${trial.discordUserId}.`,
      });
    } catch (err) {
      logger.error('AdminAPI', "Erreur lors de la remise à zéro de l'essai :", err);
      return fail(c, err, "Erreur lors de la remise à zéro de l'essai.", 'AdminAPI');
    }

  }

  // POST /api/admin/guilds/:guildId/billing/transfer : déplace l'abonnement vers un autre serveur
  if (parts.length === 6 && parts[2] === 'guilds' && parts[4] === 'billing' && parts[5] === 'transfer' && method === 'POST') {
    const guildId = parts[3];
    try {
      const body = await readBody<{ targetGuildId?: string }>(c);
      const targetGuildId = typeof body?.targetGuildId === 'string' ? body.targetGuildId.trim() : '';
      if (!/^\d{15,25}$/.test(targetGuildId)) {
        return reply(c, 400, { error: 'Identifiant du serveur de destination invalide.' });

      }

      // Pas de contrôle d'appartenance ici : c'est le rôle du transfert manuel.
      // Le propriétaire de facturation reste celui d'origine (l'admin ne le devient pas).
      const { transferSubscription, TransferError } = await import('../../services/billing/subscriptionSync.js');
      try {
        await transferSubscription(guildId, targetGuildId, null);
      } catch (err) {
        if (err instanceof TransferError) {
          return reply(c, err.status, { error: err.message });

        }
        throw err;
      }
      await Promise.all([invalidatePlan(guildId), invalidatePlan(targetGuildId)]);

      await audit({
        action: 'guild.billing.transfer',
        targetType: 'guild',
        targetId: guildId,
        summary: `Abonnement de ${await getGuildName(client, guildId)} transféré vers ${await getGuildName(client, targetGuildId)}`,
        metadata: { targetGuildId, manual: true },
      });

      return reply(c, 200, { ok: true, message: 'Abonnement transféré.' });
    } catch (err) {
      logger.error('AdminAPI', "Erreur lors du transfert d'abonnement :", err);
      return fail(c, err, "Erreur lors du transfert d'abonnement.", 'AdminAPI');
    }

  }

  // POST /api/admin/guilds/:guildId/billing/resync : relit l'abonnement Stripe
  if (parts.length === 6 && parts[2] === 'guilds' && parts[4] === 'billing' && parts[5] === 'resync' && method === 'POST') {
    const guildId = parts[3];
    try {
      const guild = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { stripeSubscriptionId: true },
      });

      if (!guild?.stripeSubscriptionId) {
        return reply(c, 404, { error: "Ce serveur n'a pas d'abonnement Stripe rattaché." });

      }

      // Rattrapage d'un webhook perdu : `syncSubscription` recalcule l'état
      // complet à partir de l'abonnement, exactement comme le ferait
      // l'événement manquant. Idempotent, donc sans risque à relancer.
      const { retrieveSubscription } = await import('../../services/billing/stripeService.js');
      const { syncSubscription } = await import('../../services/billing/subscriptionSync.js');

      const subscription = await retrieveSubscription(guild.stripeSubscriptionId);
      if (!subscription) {
        return reply(c, 404, { error: "Cet abonnement n'existe plus côté Stripe (ou la clé est celle d'un autre compte)." });

      }

      await syncSubscription(subscription);

      await audit({
        action: 'guild.billing.resync',
        targetType: 'guild',
        targetId: guildId,
        summary: `Abonnement Stripe resynchronisé pour ${await getGuildName(client, guildId)}`,
        metadata: { subscriptionId: guild.stripeSubscriptionId, status: subscription.status },
      });

      return reply(c, 200, { ok: true, status: subscription.status, message: `Abonnement relu : statut ${subscription.status}.` });
    } catch (err) {
      logger.error('AdminAPI', 'Erreur lors de la resynchronisation Stripe :', err);
      return fail(c, err, 'Erreur lors de la resynchronisation Stripe.', 'AdminAPI');
    }

  }

  // GET /api/admin/activation-codes
  if (parts.length === 3 && parts[2] === 'activation-codes' && method === 'GET') {
    try {
      const shardGuilds = await collectShardGuilds(client);
      const shardGuildNames = new Map(shardGuilds.map((g: { id: string; name: string }) => [g.id, g.name] as const));
      const codes = await prisma.activationCode.findMany({
        orderBy: { createdAt: 'desc' }
      });
      // État d'accès des serveurs ayant consommé un code, pour afficher
      // l'échéance et le temps restant à côté du code.
      const usedGuildIds = codes.map((c) => c.usedByGuildId).filter((id): id is string => !!id);
      const absentUsedIds = usedGuildIds.filter((id) => !shardGuildNames.has(id));
      const knownNames = absentUsedIds.length > 0 ? await getKnownGuildNames(client, absentUsedIds) : new Map<string, string>();
      const accessRows = usedGuildIds.length
        ? await prisma.guild.findMany({
            where: { id: { in: usedGuildIds } },
            select: { id: true, accessType: true, accessExpiresAt: true, accessExpiredAt: true },
          })
        : [];
      const accessByGuild = new Map(accessRows.map((g) => [g.id, g] as const));

      const enrichedCodes = await Promise.all(codes.map(async (c) => {
        let guildName = null;
        if (c.usedByGuildId) {
          guildName = shardGuildNames.get(c.usedByGuildId) ?? knownNames.get(c.usedByGuildId) ?? getGuildName(client, c.usedByGuildId);
        }
        const access = c.usedByGuildId ? accessByGuild.get(c.usedByGuildId) : null;
        return {
          ...c,
          guildName,
          accessExpiresAt: access?.accessExpiresAt ?? null,
          accessExpiredAt: access?.accessExpiredAt ?? null,
        };
      }));
      return reply(c, 200, enrichedCodes);
    } catch (err) {
      logger.error('AdminAPI', 'Erreur lors de la récupération des codes :', err);
      return fail(c, err, "Erreur lors de la récupération des codes d'activation.", 'AdminAPI');
    }

  }

  // POST /api/admin/activation-codes
  if (parts.length === 3 && parts[2] === 'activation-codes' && method === 'POST') {
    try {
      // Corps optionnel : sans lui, on retombe sur un code permanent, le
      // comportement historique de cet endpoint.
      const body = isJsonRequest(c)
        ? await readBody<{ accessType?: string; durationMinutes?: number | null; label?: string | null }>(c)
        : null;
      const access = normalizeAccessGrant(body?.accessType, body?.durationMinutes);
      if ('error' in access) {
        return reply(c, 400, { error: access.error });

      }

      const code = generateActivationCode();

      const newCode = await prisma.activationCode.create({
        data: {
          code,
          createdById: user.userId,
          isActive: true,
          accessType: access.accessType,
          durationMinutes: access.durationMinutes,
          label: body?.label?.trim() || null,
        }
      });

      // Le code lui-même n'est pas journalisé : il suffit à activer un serveur.
      await audit({
        action: 'activation_code.create',
        targetType: 'activation_code',
        targetId: newCode.id,
        summary: `Code d'activation créé (${newCode.accessType}${newCode.label ? `, « ${newCode.label} »` : ''})`,
        metadata: { accessType: newCode.accessType, durationMinutes: newCode.durationMinutes ?? null },
      });
      return reply(c, 201, newCode);
    } catch (err) {
      logger.error('AdminAPI', "Erreur lors de la création d'un code :", err);
      return fail(c, err, "Erreur lors de la création du code d'activation.", 'AdminAPI');
    }

  }

  // DELETE /api/admin/activation-codes/:id
  if (parts.length === 4 && parts[2] === 'activation-codes' && method === 'DELETE') {
    const codeId = parts[3];
    try {
      const codeRow = await prisma.activationCode.findUnique({
        where: { id: codeId }
      });

      if (!codeRow) {
        return reply(c, 404, { error: 'Code introuvable.' });

      }

      if (codeRow.usedByGuildId) {
        // Le serveur perd son accès sur décision humaine : il faut le lui dire.
        // Jamais bloquant, une notification ratée ne doit pas annuler la révocation.
        if (await revokeCodeAccess(codeRow.usedByGuildId)) {
          await announceAccessRevoked(client, codeRow.usedByGuildId).catch((err) =>
            logger.warn('AdminAPI', `Impossible de prévenir ${codeRow.usedByGuildId} de la révocation :`, err),
          );
        }
      }

      await prisma.activationCode.delete({
        where: { id: codeId }
      });
      await audit({
        action: 'activation_code.revoke',
        targetType: 'activation_code',
        targetId: codeId,
        summary: codeRow.usedByGuildId
          ? `Code d'activation révoqué pour le serveur ${codeRow.usedByGuildId}`
          : "Code d'activation inutilisé révoqué",
        metadata: { guildId: codeRow.usedByGuildId ?? null },
      });

      return reply(c, 200, { ok: true });
    } catch (err) {
      logger.error('AdminAPI', 'Erreur lors de la suppression du code :', err);
      return fail(c, err, "Erreur lors de la suppression du code d'activation.", 'AdminAPI');
    }

  }

  // POST /api/admin/staff-servers/reconcile - resynchronise l'activation de tous les serveurs staff liés
  if (parts.length === 4 && parts[2] === 'staff-servers' && parts[3] === 'reconcile' && method === 'POST') {
    try {
      const links = await prisma.staffServerLink.findMany({
        where: { enabled: true },
        select: { staffGuildId: true },
        distinct: ['staffGuildId'],
      });

      const counts = { checked: 0, inherited: 0, released: 0, unchanged: 0 };

      for (const link of links) {
        counts.checked++;
        try {
          const result = await syncStaffGuildPlan(link.staffGuildId);
          counts[result]++;
        } catch (err) {
          logger.error('AdminAPI', `Erreur de réconciliation du serveur staff ${link.staffGuildId} :`, err);
          counts.unchanged++;
        }
      }

      await audit({
        action: 'staff_server.reconcile',
        summary: `Serveurs staff réconciliés : ${counts.inherited} alignés, ${counts.released} détachés sur ${counts.checked}`,
        metadata: counts,
      });
      return reply(c, 200, { ok: true, ...counts });
    } catch (err) {
      logger.error('AdminAPI', 'Erreur lors de la synchronisation des serveurs staff :', err);
      return fail(c, err, 'Erreur lors de la synchronisation des serveurs staff.', 'AdminAPI');
    }

  }

  // POST /api/admin/guilds/:guildId/access/extend : prolonge un accès à durée limitée
  if (parts.length === 6 && parts[2] === 'guilds' && parts[4] === 'access' && parts[5] === 'extend' && method === 'POST') {
    const guildId = parts[3];
    try {
      const body = await readBody<{ minutes?: number; accessType?: string }>(c);
      const minutes = typeof body?.minutes === 'number' ? body.minutes : Number(body?.minutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_ACCESS_DURATION_MINUTES) {
        return reply(c, 400, { error: `La durée doit être un nombre entier de minutes entre 1 et ${MAX_ACCESS_DURATION_MINUTES}.` });

      }

      const type = body?.accessType ? normalizeAccessGrant(body.accessType, minutes) : null;
      if (type && 'error' in type) {
        return reply(c, 400, { error: type.error });

      }

      const status = await extendAccess(guildId, minutes, type ? { type: type.accessType } : {});
      if (!status) {
        return reply(c, 404, { error: "Ce serveur n'est pas enregistré." });

      }
      await audit({
        action: 'guild.access_extend',
        targetType: 'guild',
        targetId: guildId,
        summary: `Accès prolongé de ${formatDuration(minutes)} (${status.accessType})`,
        metadata: { minutes, accessType: status.accessType, accessExpiresAt: status.accessExpiresAt?.toISOString() ?? null },
      });

      return reply(c, 200, {
        ok: true,
        accessType: status.accessType,
        accessExpiresAt: status.accessExpiresAt,
        minutesLeft: status.minutesLeft,
        message: status.accessExpiresAt
          ? `Accès prolongé jusqu'au ${status.accessExpiresAt.toLocaleString('fr-FR')}.`
          : 'Ce serveur dispose déjà d\'un accès permanent.',
      });
    } catch (err) {
      logger.error('AdminAPI', "Erreur lors de la prolongation de l'accès :", err);
      return fail(c, err, "Erreur lors de la prolongation de l'accès.", 'AdminAPI');
    }

  }

  // POST /api/admin/guilds/:guildId/rescan-stats
  if (parts.length === 5 && parts[2] === 'guilds' && parts[4] === 'rescan-stats' && method === 'POST') {
    const guildId = parts[3];

    // Check if guild exists across shards
    let guildExists = false;
    if (client.shard) {
      const results = await client.shard.broadcastEval<boolean, string>((c, id) => c.guilds.cache.has(id), { context: guildId });
      guildExists = results.some(r => r);
    } else {
      guildExists = client.guilds.cache.has(guildId) || !!(await client.guilds.fetch(guildId).catch(() => null));
    }

    if (!guildExists) {
      return reply(c, 404, { error: 'Serveur introuvable' });

    }

    try {
      const body = await readBody<{ force?: boolean; forcer?: boolean }>(c);
      const force = !!(body?.force || body?.forcer);
      await audit({
        action: 'guild.rescan_stats',
        targetType: 'guild',
        targetId: guildId,
        summary: `Rescan de l'historique demandé${force ? ' (forcé)' : ''}`,
      });

      if (client.shard) {
        const results = await client.shard.broadcastEval<{ status: string; error?: string } | null, { guildId: string; force: boolean; servicePath: string }>(async (shardClient, context) => {
          const guild = shardClient.guilds.cache.get(context.guildId);
          if (!guild) return null;
          try {
            const { startHistoricalScraping } = await import(context.servicePath);
            const result = await startHistoricalScraping(shardClient, context.guildId, context.force);
            return { status: result.status };
          } catch (err) {
            return { status: 'FAILED', error: err instanceof Error ? err.message : String(err) };
          }
        }, { context: { guildId, force, servicePath } });

        const result = results.find(r => r !== null);
        if (!result) {
          return reply(c, 404, { error: 'Serveur introuvable' });
        } else if (result.status === 'STARTED') {
          return reply(c, 200, { ok: true, message: 'Scraping historique lancé avec succès.' });
        } else if (result.status === 'ALREADY_COMPLETED') {
          return reply(c, 200, { ok: true, message: "L'historique est déjà entièrement synchronisé." });
        } else if (result.status === 'ALREADY_RUNNING') {
          return reply(c, 409, { error: 'Une synchronisation est déjà en cours sur ce serveur.' });
        } else {
          return reply(c, 500, { error: result.error || 'Erreur lors du lancement du scraping' });
        }
      } else {
        const { startHistoricalScraping } = await import('../../services/analytics/messageScraperService.js');
        const result = await startHistoricalScraping(client, guildId, force);
        if (result.status === 'ALREADY_RUNNING') {
          return reply(c, 409, { error: 'Une synchronisation est déjà en cours sur ce serveur.' });
        } else {
          return reply(c, 200, {
            ok: true,
            message: result.status === 'ALREADY_COMPLETED'
              ? "L'historique est déjà entièrement synchronisé."
              : 'Scraping historique lancé avec succès.',
          });
        }
      }
    } catch (err) {
      logger.error('AdminAPI', 'POST rescan-stats error:', err);
      return fail(c, err, 'Erreur lors du lancement du scraping', 'AdminAPI');
    }

  }

  // POST /api/admin/guilds/:guildId/resync-all
  if (parts.length === 5 && parts[2] === 'guilds' && parts[4] === 'resync-all' && method === 'POST') {
    const guildId = parts[3];

    try {
      await audit({
        action: 'guild.resync_all',
        targetType: 'guild',
        targetId: guildId,
        summary: 'Synchronisation complète demandée',
      });
      if (client.shard) {
        const results = await client.shard.broadcastEval<
          { status: string; error?: string } | null,
          { guildId: string; servicePath: string }
        >(async (shardClient, context) => {
          if (!shardClient.guilds.cache.has(context.guildId)) return null;
          try {
            const { startGuildDataSync } = await import(context.servicePath);
            const result = await startGuildDataSync(shardClient, context.guildId);
            return { status: result.status };
          } catch (error) {
            return { status: 'FAILED', error: error instanceof Error ? error.message : String(error) };
          }
        }, { context: { guildId, servicePath: guildDataSyncServicePath } });

        const result = results.find((entry) => entry !== null);
        if (!result) {
          return reply(c, 404, { error: 'Serveur introuvable' });
        } else if (result.status === 'STARTED') {
          return reply(c, 202, { ok: true, status: result.status, message: 'Synchronisation complète lancée.' });
        } else if (result.status === 'ALREADY_RUNNING') {
          return reply(c, 409, { error: 'Une synchronisation est déjà en cours sur ce serveur.' });
        } else if (result.status === 'NOT_ACTIVATED') {
          return reply(c, 400, { error: "Le serveur doit être activé avant d'être synchronisé." });
        } else {
          return reply(c, 500, { error: result.error || 'Impossible de lancer la synchronisation complète.' });
        }
      } else {
        if (!client.guilds.cache.has(guildId) && !(await client.guilds.fetch(guildId).catch(() => null))) {
          return reply(c, 404, { error: 'Serveur introuvable' });

        }

        const { startGuildDataSync } = await import('../../services/analytics/guildDataSyncService.js');
        const result = await startGuildDataSync(client, guildId);
        if (result.status === 'STARTED') {
          return reply(c, 202, { ok: true, status: result.status, message: 'Synchronisation complète lancée.' });
        } else if (result.status === 'ALREADY_RUNNING') {
          return reply(c, 409, { error: 'Une synchronisation est déjà en cours sur ce serveur.' });
        } else if (result.status === 'NOT_ACTIVATED') {
          return reply(c, 400, { error: "Le serveur doit être activé avant d'être synchronisé." });
        } else {
          return reply(c, 404, { error: 'Serveur introuvable' });
        }
      }
    } catch (error) {
      logger.error('AdminAPI', 'POST resync-all error:', error);
      return fail(c, error, 'Erreur lors du lancement de la synchronisation complète.', 'AdminAPI');
    }

  }

  // POST /api/admin/guilds/:guildId/reset-server-template
  if (parts.length === 5 && parts[2] === 'guilds' && parts[4] === 'reset-server-template' && method === 'POST') {
    const guildId = parts[3];

    try {
      const guildRow = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { serverTemplateAppliedAt: true, serverTemplateAppliedBy: true },
      });
      if (!guildRow) {
        return reply(c, 404, { error: 'Serveur introuvable' });

      }
      if (!guildRow.serverTemplateAppliedAt) {
        return reply(c, 409, { error: "La mise en place du serveur n'a jamais été lancée sur ce serveur." });

      }

      // `serverTemplateRefs` survit a la remise a zero : les salons deja crees
      // existent toujours, et c'est cette trace qui evite qu'une seconde mise
      // en place les double.
      await prisma.guild.update({
        where: { id: guildId },
        data: {
          serverTemplateAppliedAt: null,
          serverTemplateAppliedBy: null,
          serverTemplateSections: [],
        },
      });
      await cache.invalidateGuild(guildId).catch(() => null);
      await audit({
        action: 'guild.reset_template',
        targetType: 'guild',
        targetId: guildId,
        summary: 'Mise en place du serveur rouverte',
        metadata: { previouslyAppliedBy: guildRow.serverTemplateAppliedBy ?? null },
      });

      return reply(c, 200, {
        ok: true,
        message: `Mise en place rouverte (précédemment faite par ${guildRow.serverTemplateAppliedBy ?? 'un administrateur'}).`,
      });
    } catch (error) {
      logger.error('AdminAPI', 'POST reset-server-template error:', error);
      return fail(c, error, 'Erreur lors de la réinitialisation de la mise en place.', 'AdminAPI');
    }

  }

  // POST /api/admin/guilds/:guildId/skip-onboarding : sort le serveur du parcours
  if (parts.length === 5 && parts[2] === 'guilds' && parts[4] === 'skip-onboarding' && method === 'POST') {
    const guildId = parts[3];

    try {
      const guildRow = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { onboardingCompletedAt: true },
      });
      if (!guildRow) {
        return reply(c, 404, { error: 'Serveur introuvable' });

      }
      if (guildRow.onboardingCompletedAt) {
        return reply(c, 409, { error: 'Ce serveur a déjà terminé son parcours de configuration.' });

      }

      // Ne touche pas a l'offre : le serveur sort du parcours avec l'acces
      // qu'il a, FREE compris.
      const { markOnboardingComplete } = await import('../../services/core/onboardingGate.js');
      await markOnboardingComplete(guildId, 'admin_skip');

      await audit({
        action: 'guild.onboarding.skip',
        targetType: 'guild',
        targetId: guildId,
        summary: `Parcours de configuration passé pour ${await getGuildName(client, guildId)}`,
      });

      return reply(c, 200, { ok: true, message: 'Parcours de configuration passé.' });
    } catch (error) {
      logger.error('AdminAPI', 'POST skip-onboarding error:', error);
      return fail(c, error, 'Erreur lors du passage du parcours.', 'AdminAPI');
    }

  }

  // POST /api/admin/guilds/:guildId/rescan-members
  if (parts.length === 5 && parts[2] === 'guilds' && parts[4] === 'rescan-members' && method === 'POST') {
    const guildId = parts[3];

    let guildExists = false;
    if (client.shard) {
      const results = await client.shard.broadcastEval<boolean, string>((c, id) => c.guilds.cache.has(id), { context: guildId });
      guildExists = results.some(r => r);
    } else {
      guildExists = client.guilds.cache.has(guildId) || !!(await client.guilds.fetch(guildId).catch(() => null));
    }

    if (!guildExists) {
      return reply(c, 404, { error: 'Serveur introuvable' });

    }

    try {
      const body = await readBody<{ force?: boolean }>(c);
      const force = !!body?.force;
      await audit({
        action: 'guild.rescan_members',
        targetType: 'guild',
        targetId: guildId,
        summary: `Rescan des membres demandé${force ? ' (forcé)' : ''}`,
      });

      const memberServicePath = path.resolve(__dirname, '../../services/analytics/memberScraperService.js');

      if (client.shard) {
        const results = await client.shard.broadcastEval<{ status: string; error?: string } | null, { guildId: string; force: boolean; servicePath: string }>(async (shardClient, context) => {
          const guild = shardClient.guilds.cache.get(context.guildId);
          if (!guild) return null;
          try {
            const { startMemberScraping } = await import(context.servicePath);
            const result = await startMemberScraping(shardClient, context.guildId, context.force);
            return { status: result.status };
          } catch (err) {
            return { status: 'FAILED', error: err instanceof Error ? err.message : String(err) };
          }
        }, { context: { guildId, force, servicePath: memberServicePath } });

        const result = results.find(r => r !== null);
        if (!result) {
          return reply(c, 404, { error: 'Serveur introuvable' });
        } else if (result.status === 'STARTED') {
          return reply(c, 200, { ok: true, message: 'Scraping des membres lancé avec succès.' });
        } else if (result.status === 'ALREADY_COMPLETED') {
          return reply(c, 200, { ok: true, message: 'Les membres sont déjà synchronisés.' });
        } else if (result.status === 'ALREADY_RUNNING') {
          return reply(c, 409, { error: 'Une synchronisation est déjà en cours sur ce serveur.' });
        } else {
          return reply(c, 500, { error: result.error || 'Erreur lors du lancement du scraping membres' });
        }
      } else {
        const { startMemberScraping } = await import('../../services/analytics/memberScraperService.js');
        const result = await startMemberScraping(client, guildId, force);
        if (result.status === 'ALREADY_RUNNING') {
          return reply(c, 409, { error: 'Une synchronisation est déjà en cours sur ce serveur.' });
        } else {
          return reply(c, 200, {
            ok: true,
            message: result.status === 'ALREADY_COMPLETED'
              ? 'Les membres sont déjà synchronisés.'
              : 'Scraping des membres lancé avec succès.',
          });
        }
      }
    } catch (err) {
      logger.error('AdminAPI', 'POST rescan-members error:', err);
      return fail(c, err, 'Erreur lors du lancement du scraping membres', 'AdminAPI');
    }

  }

  // ============================================================================
  // WHITE-LABEL INSTANCE MANAGEMENT
  // ============================================================================

  // GET /api/admin/whitelabel - List all instances
  if (parts[2] === 'whitelabel' && parts.length === 3 && method === 'GET') {
    try {
      const instances = await prisma.whiteLabelInstance.findMany({
        include: { _count: { select: { guilds: true } }, guilds: { select: { id: true }, take: 1 } },
        orderBy: { createdAt: 'desc' },
      });

      // Les bots perso des serveurs (`cb-<serveur>`) se gèrent depuis la page
      // Identité du serveur : on joint leur serveur et leur état pour les reconnaître.
      const customGuildIds = instances.filter((i) => i.slug.startsWith('cb-')).map((i) => i.slug.slice(3));
      // `Guild` n'a pas de colonne `name` : les noms viennent du cache / de DiscordExternalGuild.
      const [customConfigs, customGuilds, customNames] = await Promise.all([
        prisma.customBotConfig.findMany({
          where: { guildId: { in: customGuildIds } },
          select: { guildId: true, isRunning: true, lastError: true, customDashboardUrl: true, customDomainVerifiedAt: true },
        }),
        prisma.guild.findMany({ where: { id: { in: customGuildIds } }, select: { id: true, plan: true } }),
        customGuildIds.length > 0 ? getKnownGuildNames(client, customGuildIds) : new Map<string, string>(),
      ]);
      const configByGuild = new Map(customConfigs.map((c) => [c.guildId, c]));
      const guildById = new Map(customGuilds.map((g) => [g.id, g]));

      const safe = instances.map(inst => {
        const customGuildId = inst.slug.startsWith('cb-') ? inst.slug.slice(3) : null;
        const config = customGuildId ? configByGuild.get(customGuildId) : undefined;
        const guild = customGuildId ? guildById.get(customGuildId) : undefined;
        return {
          id: inst.id,
          slug: inst.slug,
          name: inst.name,
          enabled: inst.enabled,
          discordClientId: inst.discordClientId,
          dashboardUrl: inst.dashboardUrl,
          apiPort: inst.apiPort,
          brandName: inst.brandName,
          brandColor: inst.brandColor,
          brandLogoUrl: inst.brandLogoUrl,
          brandFaviconUrl: inst.brandFaviconUrl,
          brandFooterText: inst.brandFooterText,
          ownerId: inst.ownerId,
          maxGuilds: inst.maxGuilds,
          guildCount: inst._count.guilds,
          createdAt: inst.createdAt,
          updatedAt: inst.updatedAt,
          kind: customGuildId ? 'custom-bot' : 'whitelabel',
          customBot: customGuildId ? {
            guildId: customGuildId,
            guildName: customGuildId ? customNames.get(customGuildId) ?? null : null,
            plan: guild?.plan ?? null,
            isRunning: config?.isRunning ?? false,
            lastError: config?.lastError ?? null,
            domain: config?.customDomainVerifiedAt ? config.customDashboardUrl : null,
            /** Le serveur est servi par ce bot (Kotbo l'a quitté). */
            switched: inst.guilds.some((g) => g.id === customGuildId),
          } : null,
        };
      });

      return reply(c, 200, { instances: safe });
    } catch (err) {
      logger.error('AdminAPI', 'GET whitelabel error:', err);
      return fail(c, err, 'Erreur lors de la récupération des instances', 'AdminAPI');
    }

  }

  // POST /api/admin/whitelabel/:id/(start|stop) - Lance ou arrête une instance à chaud
  if (parts[2] === 'whitelabel' && parts[3] && (parts[4] === 'start' || parts[4] === 'stop') && parts.length === 5 && method === 'POST') {
    try {
      const instance = await prisma.whiteLabelInstance.findUnique({ where: { id: parts[3] } });
      if (!instance) {
        return reply(c, 404, { error: 'Instance introuvable' });

      }
      if (!client.shard) {
        return reply(c, 503, { error: 'Le bot ne tourne pas sous le gestionnaire de shards.' });

      }
      const start = parts[4] === 'start';
      await prisma.whiteLabelInstance.update({ where: { id: instance.id }, data: { enabled: start } });
      if (!start && instance.slug.startsWith('cb-')) {
        await prisma.customBotConfig.updateMany({ where: { guildId: instance.slug.slice(3) }, data: { isRunning: false } });
      }
      await client.shard.send({ type: start ? 'custom-instance-start' : 'custom-instance-stop', instanceId: instance.id });
      await audit({
        action: start ? 'whitelabel.start' : 'whitelabel.stop',
        targetType: 'whitelabel',
        targetId: instance.id,
        summary: `Instance ${instance.slug} ${start ? 'lancée' : 'arrêtée'} depuis la console`,
        metadata: { slug: instance.slug },
      });
      return reply(c, 200, { ok: true });
    } catch (err) {
      logger.error('AdminAPI', 'POST whitelabel start/stop error:', err);
      return fail(c, err, "Erreur lors du lancement ou de l'arrêt de l'instance", 'AdminAPI');
    }

  }

  // POST /api/admin/whitelabel - Create instance
  if (parts[2] === 'whitelabel' && parts.length === 3 && method === 'POST') {
    try {
      // Creation d'une instance marque blanche : tous les champs viennent du
      // corps de requete, valides juste en dessous.
      const body = await readBody<Partial<{
        slug: string;
        name: string;
        discordToken: string;
        discordClientId: string;
        discordClientSecret: string;
        discordRedirectUri: string;
        dashboardUrl: string;
        apiPort: string | number;
        brandName: string;
        brandColor: string;
        brandLogoUrl: string;
        brandFaviconUrl: string;
        brandFooterText: string;
        ownerId: string;
        maxGuilds: string | number;
      }>>(c);
      if (!body) { return reply(c, 400, { error: 'Body JSON requis' });  }

      const { slug, name, discordToken, discordClientId, discordClientSecret,
        discordRedirectUri, dashboardUrl, apiPort, brandName, brandColor,
        brandLogoUrl, brandFaviconUrl, brandFooterText, ownerId, maxGuilds } = body;

      if (!slug || !name || !discordToken || !discordClientId || !discordClientSecret || !ownerId) {
        return reply(c, 400, { error: 'Champs requis: slug, name, discordToken, discordClientId, discordClientSecret, ownerId' });

      }

      if (apiPort && !isPort(Number(apiPort))) {
        return reply(c, 400, { error: 'Port invalide' });
      }
      if (maxGuilds && !isCount(Number(maxGuilds))) {
        return reply(c, 400, { error: 'Nombre de serveurs invalide' });
      }

      const existing = await prisma.whiteLabelInstance.findUnique({ where: { slug } });
      if (existing) {
        return reply(c, 409, { error: `Le slug "${slug}" est déjà utilisé.` });

      }

      const instance = await prisma.whiteLabelInstance.create({
        data: {
          slug,
          name,
          discordToken,
          discordClientId,
          discordClientSecret,
          discordRedirectUri: discordRedirectUri || null,
          dashboardUrl: dashboardUrl || null,
          apiPort: apiPort ? Number(apiPort) : null,
          brandName: brandName || null,
          brandColor: brandColor || '#5865F2',
          brandLogoUrl: brandLogoUrl || null,
          brandFaviconUrl: brandFaviconUrl || null,
          brandFooterText: brandFooterText || null,
          ownerId,
          maxGuilds: maxGuilds ? Number(maxGuilds) : 1,
        },
      });

      await audit({
        action: 'whitelabel.create',
        targetType: 'whitelabel',
        targetId: instance.id,
        summary: `Instance marque blanche créée : ${instance.name} (${instance.slug})`,
      });
      return reply(c, 201, { instance: { id: instance.id, slug: instance.slug, name: instance.name } });
    } catch (err) {
      logger.error('AdminAPI', 'POST whitelabel error:', err);
      return fail(c, err, 'Erreur lors de la création de l\'instance', 'AdminAPI');
    }

  }

  // GET /api/admin/whitelabel/:id - Get instance details
  if (parts[2] === 'whitelabel' && parts[3] && parts.length === 4 && method === 'GET') {
    try {
      const instance = await prisma.whiteLabelInstance.findUnique({
        where: { id: parts[3] },
        include: {
          guilds: { select: { id: true, activated: true } },
        },
      });

      if (!instance) {
        return reply(c, 404, { error: 'Instance introuvable' });

      }

      return reply(c, 200, {
        instance: {
          ...instance,
          discordToken: '••••' + instance.discordToken.slice(-6),
          discordClientSecret: '••••' + instance.discordClientSecret.slice(-4),
          jwtSecret: instance.jwtSecret ? '••••' : null,
        },
      });
    } catch (err) {
      logger.error('AdminAPI', 'GET whitelabel/:id error:', err);
      return fail(c, err, 'Erreur lors de la récupération de l\'instance', 'AdminAPI');
    }

  }

  // PATCH /api/admin/whitelabel/:id - Update instance
  if (parts[2] === 'whitelabel' && parts[3] && parts.length === 4 && method === 'PATCH') {
    try {
      const body = await readBody(c);
      if (!body) { return reply(c, 400, { error: 'Body JSON requis' });  }

      const existing = await prisma.whiteLabelInstance.findUnique({ where: { id: parts[3] } });
      if (!existing) {
        return reply(c, 404, { error: 'Instance introuvable' });

      }

      const allowedFields = [
        'name', 'slug', 'enabled', 'discordToken', 'discordClientId',
        'discordClientSecret', 'discordRedirectUri', 'dashboardUrl', 'apiPort',
        'brandName', 'brandColor', 'brandLogoUrl', 'brandFaviconUrl',
        'brandFooterText', 'jwtSecret', 'ownerId', 'maxGuilds',
      ] as const;

      const updateData: Record<string, unknown> = {};
      for (const field of allowedFields) {
        if (body[field] !== undefined) {
          if (field === 'apiPort' || field === 'maxGuilds') {
            updateData[field] = body[field] === null ? null : Number(body[field]);
          } else if (field === 'enabled') {
            updateData[field] = Boolean(body[field]);
          } else {
            updateData[field] = body[field];
          }
        }
      }

      if (typeof updateData.apiPort === 'number' && !isPort(updateData.apiPort)) {
        return reply(c, 400, { error: 'Port invalide' });
      }
      if (updateData.maxGuilds !== undefined && !isCount(updateData.maxGuilds)) {
        return reply(c, 400, { error: 'Nombre de serveurs invalide' });
      }
      // Adresse retirée : l'origine qui en découlait ne doit plus être acceptée.
      if (updateData.dashboardUrl === null || updateData.dashboardUrl === '') {
        updateData.dashboardUrl = null;
        updateData.dashboardOrigin = null;
      }

      const dashboardUrl = typeof updateData.dashboardUrl === 'string' ? updateData.dashboardUrl : null;
      if (dashboardUrl) {
        try {
          updateData.dashboardOrigin = new URL(dashboardUrl).origin;
        } catch {
          updateData.dashboardOrigin = dashboardUrl.replace(/\/$/, '');
        }
      }

      const updated = await prisma.whiteLabelInstance.update({
        where: { id: parts[3] },
        data: updateData,
      });

      // Les noms des champs seulement : jeton, secret OAuth et secret JWT
      // passent par cette route et n'ont rien à faire dans un journal.
      const fields = Object.keys(updateData).filter((field) => field !== 'dashboardOrigin');
      await audit({
        action: 'whitelabel.update',
        targetType: 'whitelabel',
        targetId: updated.id,
        summary: `Instance marque blanche modifiée : ${updated.slug} (${fields.join(', ')})`,
        metadata: { fields },
      });
      return reply(c, 200, { instance: { id: updated.id, slug: updated.slug, name: updated.name } });
    } catch (err) {
      logger.error('AdminAPI', 'PATCH whitelabel/:id error:', err);
      return fail(c, err, 'Erreur lors de la mise à jour de l\'instance', 'AdminAPI');
    }

  }

  // DELETE /api/admin/whitelabel/:id - Delete instance
  if (parts[2] === 'whitelabel' && parts[3] && parts.length === 4 && method === 'DELETE') {
    try {
      const existing = await prisma.whiteLabelInstance.findUnique({
        where: { id: parts[3] },
        include: { _count: { select: { guilds: true } } },
      });

      if (!existing) {
        return reply(c, 404, { error: 'Instance introuvable' });

      }

      if (existing._count.guilds > 0) {
        return reply(c, 409, { error: `Impossible de supprimer : ${existing._count.guilds} guild(s) rattachée(s). Détachez-les d'abord.` });

      }

      await prisma.whiteLabelInstance.delete({ where: { id: parts[3] } });
      await audit({
        action: 'whitelabel.delete',
        targetType: 'whitelabel',
        targetId: parts[3],
        summary: `Instance marque blanche supprimée : ${existing.slug}`,
      });
      return reply(c, 200, { ok: true });
    } catch (err) {
      logger.error('AdminAPI', 'DELETE whitelabel/:id error:', err);
      return fail(c, err, 'Erreur lors de la suppression de l\'instance', 'AdminAPI');
    }

  }

  // POST /api/admin/whitelabel/:id/guilds - Bind a guild to an instance
  if (parts[2] === 'whitelabel' && parts[3] && parts[4] === 'guilds' && parts.length === 5 && method === 'POST') {
    try {
      const body = await readBody(c);
      if (!body?.guildId) { return reply(c, 400, { error: 'guildId requis' });  }

      const instance = await prisma.whiteLabelInstance.findUnique({
        where: { id: parts[3] },
        include: { _count: { select: { guilds: true } } },
      });

      if (!instance) {
        return reply(c, 404, { error: 'Instance introuvable' });

      }

      if (instance._count.guilds >= instance.maxGuilds) {
        return reply(c, 409, { error: `Limite atteinte : ${instance.maxGuilds} guild(s) maximum pour cette instance.` });

      }

      const { count: bound } = await prisma.guild.updateMany({
        where: { id: String(body.guildId) },
        data: { instanceId: instance.id },
      });
      if (bound === 0) {
        return reply(c, 404, { error: 'Serveur introuvable' });
      }
      await audit({
        action: 'whitelabel.bind_guild',
        targetType: 'guild',
        targetId: String(body.guildId),
        summary: `Serveur rattaché à l'instance marque blanche ${instance.slug}`,
        metadata: { instanceId: instance.id },
      });
      await refreshGuildOwnership();

      return reply(c, 200, { ok: true });
    } catch (err) {
      logger.error('AdminAPI', 'POST whitelabel/:id/guilds error:', err);
      return fail(c, err, 'Erreur lors du rattachement de la guild', 'AdminAPI');
    }

  }

  // DELETE /api/admin/whitelabel/:id/guilds/:guildId - Unbind a guild
  if (parts[2] === 'whitelabel' && parts[3] && parts[4] === 'guilds' && parts[5] && parts.length === 6 && method === 'DELETE') {
    try {
      await prisma.guild.update({
        where: { id: parts[5] },
        data: { instanceId: null },
      });
      await audit({
        action: 'whitelabel.unbind_guild',
        targetType: 'guild',
        targetId: parts[5],
        summary: "Serveur détaché de son instance marque blanche",
        metadata: { instanceId: parts[3] },
      });
      await refreshGuildOwnership();

      return reply(c, 200, { ok: true });
    } catch (err) {
      logger.error('AdminAPI', 'DELETE whitelabel guild unbind error:', err);
      return fail(c, err, 'Erreur lors du détachement de la guild', 'AdminAPI');
    }

  }

  // ── Instances self-host : telemetrie + bannissement a distance ──
  // GET /api/admin/instances - liste des instances rapportant leurs stats
  if (parts[2] === 'instances' && parts.length === 3 && method === 'GET') {
    try {
      const ONLINE_WINDOW_MS = 20 * 60 * 1000; // cadence de ping (15min) + marge
      const [instances, activeBans, authorizations] = await Promise.all([
        prisma.botInstanceStats.findMany({ orderBy: { lastPingAt: 'desc' } }),
        prisma.bannedInstance.findMany({ where: { unbannedAt: null } }),
        prisma.authorizedInstance.findMany({ where: { revokedAt: null } }),
      ]);
      const authorizedIds = new Set(authorizations.map(a => a.botClientId));

      const byClientId = new Map(activeBans.filter(b => b.botClientId).map(b => [b.botClientId as string, b]));
      const byFingerprint = new Map(activeBans.filter(b => b.machineFingerprint).map(b => [b.machineFingerprint as string, b]));

      const result = instances.map(inst => {
        const ban = byClientId.get(inst.botClientId)
          ?? (inst.machineFingerprint ? byFingerprint.get(inst.machineFingerprint) : undefined);
        return {
          ...inst,
          status: (Date.now() - inst.lastPingAt.getTime() < ONLINE_WINDOW_MS ? 'online' : 'stale') as 'online' | 'stale',
          banned: !!ban,
          ban: ban ? { reason: ban.reason, mode: ban.mode, bannedBy: ban.bannedBy, createdAt: ban.createdAt } : null,
          authorized: authorizedIds.has(inst.botClientId),
        };
      });

      // Une instance coupee en SHUTDOWN ne pingue plus : sa ligne de stats est
      // purgee au bout de 48 h (cleanUpStaleStats) alors que le ban, lui, reste
      // actif. Sans cette liste, elle deviendrait invisible et impossible a
      // debannir depuis la console.
      const matchedBanIds = new Set(result.flatMap(inst => {
        const ids: string[] = [];
        const byId = byClientId.get(inst.botClientId);
        if (byId) ids.push(byId.id);
        const byFp = inst.machineFingerprint ? byFingerprint.get(inst.machineFingerprint) : undefined;
        if (byFp) ids.push(byFp.id);
        return ids;
      }));
      const orphanBans = activeBans
        .filter(b => !matchedBanIds.has(b.id))
        .map(b => ({
          id: b.id,
          botClientId: b.botClientId,
          machineFingerprint: b.machineFingerprint,
          reason: b.reason,
          mode: b.mode,
          bannedBy: b.bannedBy,
          createdAt: b.createdAt,
        }));

      return reply(c, 200, { instances: result, orphanBans });
    } catch (err) {
      logger.error('AdminAPI', 'GET instances error:', err);
      return fail(c, err, 'Erreur lors de la récupération des instances', 'AdminAPI');
    }

  }

  // POST /api/admin/instances/:botClientId/ban
  if (parts.length === 5 && parts[2] === 'instances' && parts[4] === 'ban' && method === 'POST') {
    const botClientId = parts[3];
    try {
      const body = await readBody<{ reason?: string; mode?: string }>(c);
      if (!body || (body.mode !== 'SHUTDOWN' && body.mode !== 'DISABLE_FEATURES')) {
        return reply(c, 400, { error: "Le champ 'mode' est requis: 'SHUTDOWN' ou 'DISABLE_FEATURES'." });

      }

      const instance = await prisma.botInstanceStats.findUnique({ where: { botClientId } });
      if (!instance) {
        return reply(c, 404, { error: 'Instance introuvable.' });

      }

      await prisma.bannedInstance.create({
        data: {
          botClientId,
          machineFingerprint: instance.machineFingerprint,
          reason: body.reason || null,
          mode: body.mode,
          bannedBy: user.userId,
        },
      });

      await audit({
        action: 'instance.ban',
        targetType: 'botInstance',
        targetId: botClientId,
        summary: `Instance ${instance.botName} (${botClientId}) bannie (mode=${body.mode})${body.reason ? ' : ' + body.reason : ''}`,
        metadata: { botClientId, machineFingerprint: instance.machineFingerprint, mode: body.mode, reason: body.reason ?? null },
      });

      return reply(c, 200, { ok: true });
    } catch (err) {
      logger.error('AdminAPI', 'POST instances/:id/ban error:', err);
      return fail(c, err, "Erreur lors du bannissement de l'instance.", 'AdminAPI');
    }

  }

  // POST /api/admin/instances/:botClientId/unban
  if (parts.length === 5 && parts[2] === 'instances' && parts[4] === 'unban' && method === 'POST') {
    const botClientId = parts[3];
    try {
      const instance = await prisma.botInstanceStats.findUnique({ where: { botClientId } });

      // Leve tous les bans actifs correspondant a l'UN OU l'AUTRE identifiant
      // (pas seulement le botClientId de l'URL) : un ban trouve uniquement via
      // l'empreinte machine survivrait sinon a un debannissement par client ID.
      const { count } = await prisma.bannedInstance.updateMany({
        where: {
          unbannedAt: null,
          OR: [
            { botClientId },
            ...(instance?.machineFingerprint ? [{ machineFingerprint: instance.machineFingerprint }] : []),
          ],
        },
        data: { unbannedAt: new Date(), unbannedBy: user.userId },
      });

      await audit({
        action: 'instance.unban',
        targetType: 'botInstance',
        targetId: botClientId,
        summary: `Instance ${instance?.botName ?? botClientId} débannie (${count} entrée(s))`,
      });

      return reply(c, 200, { ok: true });
    } catch (err) {
      logger.error('AdminAPI', 'POST instances/:id/unban error:', err);
      return fail(c, err, "Erreur lors du débannissement de l'instance.", 'AdminAPI');
    }

  }

  // POST /api/admin/instances/:botClientId/authorize - autorise une instance externe
  // (liste blanche : voir instanceRegistry.ts). L'instance doit avoir déjà pingué.
  if (parts.length === 5 && parts[2] === 'instances' && parts[4] === 'authorize' && method === 'POST') {
    const botClientId = parts[3];
    try {
      const instance = await prisma.botInstanceStats.findUnique({ where: { botClientId } });
      if (!instance) {
        return reply(c, 404, { error: "Instance introuvable : elle doit avoir envoyé au moins un ping." });
      }

      await prisma.authorizedInstance.upsert({
        where: { botClientId },
        create: { botClientId, label: instance.botName, authorizedBy: user.userId },
        update: { revokedAt: null, revokedBy: null, authorizedBy: user.userId },
      });

      await audit({
        action: 'instance.authorize',
        targetType: 'botInstance',
        targetId: botClientId,
        summary: `Instance ${instance.botName} (${botClientId}) autorisée`,
      });

      return reply(c, 200, { ok: true });
    } catch (err) {
      logger.error('AdminAPI', 'POST instances/:id/authorize error:', err);
      return fail(c, err, "Erreur lors de l'autorisation de l'instance.", 'AdminAPI');
    }

  }

  // POST /api/admin/instances/:botClientId/revoke - retire l'autorisation
  if (parts.length === 5 && parts[2] === 'instances' && parts[4] === 'revoke' && method === 'POST') {
    const botClientId = parts[3];
    try {
      const { count } = await prisma.authorizedInstance.updateMany({
        where: { botClientId, revokedAt: null },
        data: { revokedAt: new Date(), revokedBy: user.userId },
      });

      await audit({
        action: 'instance.revoke',
        targetType: 'botInstance',
        targetId: botClientId,
        summary: `Autorisation de l'instance ${botClientId} révoquée (${count} entrée(s))`,
      });

      return reply(c, 200, { ok: true });
    } catch (err) {
      logger.error('AdminAPI', 'POST instances/:id/revoke error:', err);
      return fail(c, err, "Erreur lors de la révocation de l'instance.", 'AdminAPI');
    }

  }

  // ── RGPD : retrait des avis de satisfaction publiés sur Discord ──
  // DELETE /api/admin/gdpr/:userId/satisfaction-reviews
  // À appeler avant d'effacer les lignes en base : l'identifiant du message
  // publié n'existe que sur la ligne de l'avis.
  if (parts[2] === 'gdpr' && parts[3] && parts[4] === 'satisfaction-reviews' && parts.length === 5 && method === 'DELETE') {
    const userId = parts[3];

    if (!/^\d{5,25}$/.test(userId)) {
      return reply(c, 400, { error: 'Identifiant Discord invalide.' });

    }

    try {
      const { deleteSatisfactionReviewMessages } = await import('../../services/features/ticketSatisfactionService.js');
      const result = await deleteSatisfactionReviewMessages(client, userId);
      logger.info('AdminAPI', `Avis de satisfaction de ${userId} retirés de Discord (${result.deleted} supprimés, ${result.cleared} déjà absents, ${result.failed} en échec) par ${user.userId}`);
      await audit({
        action: 'gdpr.delete_reviews',
        targetType: 'user',
        targetId: userId,
        summary: `Avis de satisfaction retirés de Discord (${result.deleted} supprimés, ${result.failed} en échec)`,
        metadata: { deleted: result.deleted, cleared: result.cleared, failed: result.failed },
        outcome: result.failed > 0 ? 'FAILED' : 'OK',
      });
      return reply(c, 200, result);
    } catch (err) {
      logger.error('AdminAPI', 'GDPR satisfaction reviews deletion error:', err);
      return fail(c, err, 'Erreur lors du retrait des avis publiés.', 'AdminAPI');
    }

  }

  // ── RGPD : effacement des données Wrapped d'un membre ──
  // DELETE /api/admin/gdpr/:userId/wrapped
  if (parts[2] === 'gdpr' && parts[3] && parts[4] === 'wrapped' && parts.length === 5 && method === 'DELETE') {
    const userId = parts[3];
    if (!/^\d{5,25}$/.test(userId)) return reply(c, 400, { error: 'Identifiant Discord invalide.' });
    try {
      const { eraseMemberWrapped } = await import('../../services/wrapped/wrappedErasure.js');
      const report = await eraseMemberWrapped(userId);
      const total = Object.values(report).reduce((sum, n) => sum + n, 0);
      logger.info('AdminAPI', `Données Wrapped de ${userId} effacées (${total} lignes) par ${user.userId}`);
      await audit({ action: 'gdpr.delete_wrapped', targetType: 'user', targetId: userId, summary: `Données Wrapped effacées (${total} lignes)`, metadata: report });
      return reply(c, 200, { deleted: report, total });
    } catch (err) {
      logger.error('AdminAPI', 'GDPR Wrapped erasure error:', err);
      return fail(c, err, "Erreur lors de l'effacement des données Wrapped.", 'AdminAPI');
    }
  }

  // ── RGPD : export des données d'un utilisateur ──────────────────
  // GET /api/admin/gdpr/:userId/preview - résumé (catégories + décomptes)
  // GET /api/admin/gdpr/:userId/export  - archive ZIP complète
  if (parts[2] === 'gdpr' && parts[3] && parts.length === 5 && method === 'GET') {
    const userId = parts[3];
    const action = parts[4];

    if (!/^\d{5,25}$/.test(userId)) {
      return reply(c, 400, { error: 'Identifiant Discord invalide.' });

    }

    if (action !== 'preview' && action !== 'export') {
      return null;
    }

    try {
      const data = await collectUserData(client, userId);

      // Consulter comme exporter les données d'une personne est un traitement
      // de données personnelles : les deux sont tracés.
      if (action === 'preview') {
        await audit({ action: 'gdpr.preview', targetType: 'user', targetId: userId, summary: 'Aperçu RGPD consulté' });
        return reply(c, 200, {
          meta: data.meta,
          identity: data.identity,
          categories: data.categories.map((c) => ({
            key: c.key,
            label: c.label,
            description: c.description,
            count: c.count,
            tables: c.tables.map((t) => ({ key: t.key, label: t.label, count: t.count })),
          })),
        });

      }

      // action === 'export'
      const zip = buildGdprZip(data);
      const safeName = (data.meta.username ?? userId).replace(/[^a-zA-Z0-9_-]/g, '_');
      const filename = `kotbo_rgpd_${safeName}_${new Date().toISOString().slice(0, 10)}.zip`;
      const buffer = Buffer.from(zip);
      const response = c.body(new Uint8Array(buffer), 200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(buffer.length),
      });
      logger.info('AdminAPI', `Export RGPD généré pour ${userId} (${data.meta.totalRecords} enregistrements) par ${user.userId}`);
      await audit({
        action: 'gdpr.export',
        targetType: 'user',
        targetId: userId,
        summary: `Export RGPD généré (${data.meta.totalRecords} enregistrements)`,
      });
      return response;

    } catch (err) {
      logger.error('AdminAPI', 'GDPR export error:', err);
      return fail(c, err, "Erreur lors de la génération de l'export RGPD.", 'AdminAPI');

    }
  }

  return null;
}

export function createAdminRouter(client: Client): Hono {
  const router = new Hono();

  const handleAdmin = async (c: Context, next: () => Promise<void>) => {
    const url = new URL(c.req.url);
    try {
      const response = await handleAdminRoutes(c, splitPath(url.pathname), url, client);
      return response ?? next();
    } catch (err) {
      logger.error('AdminAPI', err);
      return reply(c, 500, { error: 'Erreur interne admin' });
    }
  };

  router.all('/api/admin', (c, next) => handleAdmin(c, next));
  router.all('/api/admin/*', (c, next) => handleAdmin(c, next));

  return router;
}
