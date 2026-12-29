import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { Client, PermissionFlagsBits, Routes, type Guild, type GuildMember } from 'discord.js';
import prisma, { prismaRead } from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { cache } from '../../../utils/cache.js';
import { memberDisplaysGuildTag } from '../../../services/moderation/tagRoleService.js';
import { guildTagBadgeUrl } from '../../../services/core/serverTagService.js';
import {
  getGuildMembers,
  splitPath,
} from '../../shared.js';
import {
  getHourlyHeatmapData,
  getWeekOverWeekComparison,
  getGrowthAndRetention,
  getGlobalInteractions,
  getCommandUsageAnalytics,
  getStaffPerformanceAnalytics,
} from '../../../services/analytics/dashboardAnalyticsService.js';
import { BucketZoner, ZONE_MARGIN_DAYS, shiftKey } from '../../../services/analytics/zonedBuckets.js';
import { resolveViewTimezone } from '../../../utils/timezone.js';
import { resolveOnlineMembersCount } from '../../../services/core/presenceDetectionService.js';
import { canViewFeatureSection } from './featureGate.js';
import { applyFreeAnalyticsLimits } from './analyticsFreeTier.js';
import { FREE_ANALYTICS_ASKS_PER_MONTH } from '@kotbo/contracts';
import { getGuildPlan } from '../../../services/system/planService.js';
import { splitText } from '../../../services/staff/regulationService.js';
import { getModuleChoice } from '../../../services/ai/aiAccess.js';
import { AI_REPORT_MAX_CHARS, writeAnalyticsReport } from '../../../services/analytics/analyticsAiReport.js';
import { UserFacingError } from '../../../utils/userFacingError.js';

export type LiveGuildCounts = {
  totalMembers: number;
  onlineNow: number;
  idleNow: number;
  dndNow: number;
  voiceNow: number;
  botsCount: number;
};

/** Point de la courbe : ligne `guildDailyStat`, ou créneau de 30 min reconstitué. */
type DailyStatRow = {
  dateKey: string;
  messagesCount: number;
  voiceMinutes: number;
  voiceSessionsCount: number;
  membersJoined: number;
  membersLeft: number;
  totalMembers: number;
  onlineMembers: number;
  peakOnline: number;
  peakVoice: number;
  sanctionsCount: number;
};

type LiveMemberLike = {
  user: { bot: boolean };
  presence?: { status?: string | null } | null;
  voice?: { channelId?: string | null } | null;
};

type LiveGuildLike = {
  memberCount: number;
  members: { cache: { values(): Iterable<LiveMemberLike> } };
};

/**
 * Compte les membres en ligne / idle / dnd / vocal "en direct" pour la carte
 * d'accueil du dashboard.
 *
 * Le cache discord.js n'est pas l'état de Discord : un cache vide (ou partiel,
 * juste après un redémarrage ou sur un gros serveur) veut dire "on ne sait pas",
 * pas "personne en ligne". `resolveOnlineMembersCount` (déjà testée, utilisée
 * par les snapshots d'activité) gère ce cas en retombant sur le compte
 * approximatif de l'API Discord ; on ne réinvente pas cette logique ici.
 * Les bots ne comptent ni dans le "en ligne" ni dans le "vocal".
 */
export async function resolveLiveGuildCounts(
  discordGuild: LiveGuildLike | null | undefined,
  fetchApproximatePresenceCount?: () => Promise<number | null | undefined>
): Promise<LiveGuildCounts> {
  if (!discordGuild) {
    return { totalMembers: 0, onlineNow: 0, idleNow: 0, dndNow: 0, voiceNow: 0, botsCount: 0 };
  }

  const totalMembers = discordGuild.memberCount ?? 0;
  const allMembers = [...discordGuild.members.cache.values()];
  const humans = allMembers.filter(m => !m.user.bot);

  const onlineFromCache = humans.filter(m => m.presence?.status === 'online').length;
  const onlineNow = await resolveOnlineMembersCount({
    totalMembers,
    onlineMembersFromCache: onlineFromCache,
    fetchApproximatePresenceCount,
  });

  const idleNow = humans.filter(m => m.presence?.status === 'idle').length;
  const dndNow = humans.filter(m => m.presence?.status === 'dnd').length;
  const voiceNow = humans.filter(m => !!m.voice?.channelId).length;
  const botsCount = allMembers.length - humans.length;

  return { totalMembers, onlineNow, idleNow, dndNow, voiceNow, botsCount };
}

import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';
declare module 'hono' {
  interface ContextVariableMap {
    /** Paramètres de la requête, bornés par l'offre gratuite. */
    analyticsQuery: URLSearchParams;
  }
}

export function createAnalyticsRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId';
  // Offre gratuite : analyses payantes refusées, période et filtres bornés.
  const analyticsPlan = createMiddleware(async (c, next) => {
    const query = new URL(c.req.url).searchParams;
    if ((await getGuildPlan(c.req.param('guildId')!)) === 'FREE' && !applyFreeAnalyticsLimits(splitPath(c.req.path), c.req.method, query)) {
      return send(c, { error: 'plan_required', message: "Cette analyse fait partie de l'offre Plus." }, 402);
    }
    c.set('analyticsQuery', query);
    await next();
  });
  const gate = [...guildRoute(client), analyticsPlan] as const;

  // POST /api/dashboard/guilds/:guildId/analytics/ask : une question Ctrl J. Gratuit : 3 par mois et par serveur.
  router.post(`${base}/analytics/ask`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    if ((await getGuildPlan(guildId)) !== 'FREE') return send(c, { used: null, limit: null });
    const monthKey = new Date().toISOString().slice(0, 7);
    const { count } = await prisma.analyticsAskUsage.upsert({
      where: { guildId_monthKey: { guildId, monthKey } },
      create: { guildId, monthKey, count: 1 },
      update: { count: { increment: 1 } },
    });
    const limit = FREE_ANALYTICS_ASKS_PER_MONTH;
    if (count > limit) {
      return send(c, { error: 'plan_required', message: `Le plan Gratuit permet ${limit} questions par mois : passe à Plus pour en poser sans limite.` }, 402);
    }
    return send(c, { used: count, limit });
  });

  // POST …/analytics/ai-report : le commentaire rédigé par IA du mini rapport Ctrl J.
  // Reçoit les chiffres déjà calculés, membres pseudonymisés par le dashboard. `report` nul : IA éteinte ou offre gratuite.
  router.post(`${base}/analytics/ai-report`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      if (!(await canViewFeatureSection(client, guildId, c.var.effectiveAccess, c.var.dashboardUser.userId, 'analytics'))) {
        return send(c, { error: 'Accès à Analytics requis.' }, 403);
      }
      if ((await getGuildPlan(guildId)) === 'FREE' || (await getModuleChoice(guildId, 'analytics')) === 'off') {
        return send(c, { report: null });
      }
      const body = await readBody<{ digest?: unknown; locale?: unknown }>(c);
      const digest = typeof body?.digest === 'string' ? body.digest.replace(/<\/?rapport>/gi, '').trim() : '';
      if (!digest || digest.length > AI_REPORT_MAX_CHARS) return send(c, { error: 'Message invalide' }, 400);
      return send(c, { report: await writeAnalyticsReport(guildId, digest, body?.locale === 'en' ? 'en' : 'fr') });
    } catch (err) {
      if (err instanceof UserFacingError) return send(c, { error: err.message }, 400);
      return fail(c, err, "Rédaction du rapport impossible", 'AnalyticsAPI');
    }
  });

  // POST /api/dashboard/guilds/:guildId/analytics/share : le mini rapport Ctrl J posté par le bot.
  router.post(`${base}/analytics/share`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      if (!c.var.effectiveAccess.canManageSettings) return send(c, { error: 'Action réservée aux administrateurs du dashboard.' }, 403);
      const body = await readBody<{ channelId?: unknown; content?: unknown; image?: unknown }>(c);
      const content = typeof body?.content === 'string' ? body.content.trim() : '';
      const image = typeof body?.image === 'string' ? body.image : '';
      const prefix = 'data:image/png;base64,';
      if (typeof body?.channelId !== 'string' || !content || content.length > 8000 || (image && (!image.startsWith(prefix) || image.length > 4_000_000))) {
        return send(c, { error: 'Message invalide' }, 400);
      }
      const guild = client.guilds.cache.get(guildId);
      const channel = guild?.channels.cache.get(body.channelId);
      if (!guild || !channel?.isTextBased()) return send(c, { error: 'Salon introuvable' }, 404);
      // La personne ne fait pas écrire le bot là où elle ne peut pas écrire elle-même.
      const author = await guild.members.fetch(c.var.dashboardUser.userId).catch(() => null);
      if (author && !channel.permissionsFor(author).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
        return send(c, { error: "Tu n'as pas le droit d'écrire dans ce salon." }, 403);
      }
      const parts = splitText(content, 2000);
      for (const [i, part] of parts.entries()) {
        const files = image && i === parts.length - 1 ? [{ attachment: Buffer.from(image.slice(prefix.length), 'base64'), name: 'rapport.png' }] : [];
        // Les mentions s'affichent sans notifier personne.
        await channel.send({ content: part, files, allowedMentions: { parse: [] } });
      }
      return send(c, { ok: true });
    } catch (err) {
      logger.error('AnalyticsAPI', 'POST share error:', err);
      return fail(c, err, "Envoi impossible : vérifie que le bot peut écrire dans ce salon.", 'AnalyticsAPI');
    }
  });

  // POST /api/dashboard/guilds/:guildId/analytics/rescan-members
  router.post(`${base}/analytics/rescan-members`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const body = await readBody<{ force?: boolean }>(c);
      const force = !!body?.force;

      const { startMemberScraping } = await import('../../../services/analytics/memberScraperService.js');
      const result = await startMemberScraping(client, guildId, force);
      if (result.status === 'ALREADY_RUNNING') {
        return send(c, { error: 'Une synchronisation est déjà en cours sur ce serveur.' }, 409);
      } else {
        return send(c, {
          ok: true,
          message: result.status === 'ALREADY_COMPLETED'
            ? 'Les membres sont déjà synchronisés.'
            : 'Scraping des membres lancé avec succès.',
        });
      }
    } catch (err) {
      logger.error('AnalyticsAPI', 'POST rescan-members error:', err);
      return fail(c, err, 'Erreur lors du lancement du scraping membres', 'AnalyticsAPI');
    }
  });

  // …/analytics/annotations : notes datées posées sur les courbes. Tout lecteur
  // d'Analytics en pose ; l'auteur retire la sienne, un administrateur
  // n'importe laquelle. Le répartiteur laisse passer ces écritures sans
  // `canManageSettings` (cf. isAnalyticsAnnotationAction) : le droit de lecture
  // de la section est donc revérifié ici.
  const handleAnnotations = async (c: Context) => {
    const guildId = c.req.param('guildId')!;
    const user = c.var.dashboardUser;
    const access = c.var.effectiveAccess;
    const method = c.req.method;
    const q = c.var.analyticsQuery;
    const id = c.req.param('id');
    const insights = await import('../../../services/analytics/activityInsightsService.js');
    try {
      // Lire les notes demande le même droit que les écrire : sans ce contrôle, un rôle à
      // qui la page Analytics est interdite les lisait quand même.
      if (!access.canViewDashboard || !(await canViewFeatureSection(client, guildId, access, user.userId, 'analytics'))) {
        return send(c, { error: 'Accès à Analytics requis.' }, 403);
      }
      if (method === 'GET') {
        const { parseRange } = await import('../../../services/analytics/contentAnalyticsService.js');
        const range = parseRange(q);
        return send(c, await insights.listAnnotations(client, guildId, range.start, range.end));
      }
      if (method === 'POST' && !id) {
        const input = insights.validateAnnotation((await readBody<Record<string, unknown>>(c)) ?? {});
        if (typeof input === 'string') {
          return send(c, { error: input === 'invalid_date' ? 'Date invalide' : `Texte requis (${insights.ANNOTATION_LABEL_MAX} caractères au plus)` }, 400);
        }
        const created = await insights.createAnnotation(guildId, user.userId, input);
        if (created === 'too_many') return send(c, { error: 'Trop de notes sur ce serveur : supprime les plus anciennes.' }, 409);
        else return send(c, { id: created.id }, 201);
      }
      if (method === 'DELETE' && !!id) {
        const outcome = await insights.deleteAnnotation(guildId, id!, user.userId, access.canManageSettings);
        if (outcome === 'not_found') return send(c, { error: 'Note introuvable' }, 404);
        else if (outcome === 'forbidden') return send(c, { error: 'Seul l\'auteur ou un administrateur peut retirer cette note.' }, 403);
        else return send(c, { ok: true });
      }
    } catch (err) {
      logger.error('AnalyticsAPI', 'Erreur annotations:', err);
      return fail(c, err, 'Erreur sur les annotations', 'AnalyticsAPI');
    }
  };
  router.all(`${base}/analytics/annotations`, ...gate, handleAnnotations);
  router.delete(`${base}/analytics/annotations/:id`, ...gate, handleAnnotations);

  // …/analytics/views[/:id] : vues enregistrées (onglet, période, filtres).
  // Chacun voit les siennes et celles partagées ; l'auteur retire la sienne,
  // un administrateur n'importe laquelle. Écriture ouverte aux lecteurs
  // d'Analytics (cf. isAnalyticsAnnotationAction), droit revérifié ici.
  const handleViews = async (c: Context) => {
    const guildId = c.req.param('guildId')!;
    const user = c.var.dashboardUser;
    const access = c.var.effectiveAccess;
    const method = c.req.method;
    const id = c.req.param('id');
    try {
      if (!access.canViewDashboard || !(await canViewFeatureSection(client, guildId, access, user.userId, 'analytics'))) {
        return send(c, { error: 'Accès à Analytics requis.' }, 403);
      }
      if (method === 'GET') {
        const views = await prismaRead.analyticsSavedView.findMany({
          where: { guildId, OR: [{ userId: user.userId }, { shared: true }] },
          orderBy: { createdAt: 'asc' },
          take: 100,
        });
        return send(c, views.map((v) => ({ ...v, mine: v.userId === user.userId })));
      }
      if (method === 'POST' && !id) {
        const body = (await readBody<Record<string, unknown>>(c)) ?? {};
        const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
        const payload = body.payload && typeof body.payload === 'object' ? body.payload : null;
        if (!name || !payload || JSON.stringify(payload).length > 4000) {
          return send(c, { error: 'Vue invalide' }, 400);
        }
        const count = await prisma.analyticsSavedView.count({ where: { guildId, userId: user.userId } });
        if (count >= 30) {
          return send(c, { error: '30 vues au plus par personne.' }, 409);
        }
        const view = await prisma.analyticsSavedView.create({
          data: { guildId, userId: user.userId, name, payload: payload as object, shared: body.shared === true },
        });
        return send(c, { ...view, mine: true }, 201);
      }
      if (method === 'DELETE' && !!id) {
        const view = await prisma.analyticsSavedView.findFirst({ where: { id: id!, guildId } });
        if (!view) return send(c, { error: 'Vue introuvable' }, 404);
        else if (view.userId !== user.userId && !access.canManageSettings) return send(c, { error: "Seul l'auteur ou un administrateur peut retirer cette vue." }, 403);
        else {
          await prisma.analyticsSavedView.delete({ where: { id: view.id } });
          return send(c, { ok: true });
        }
        return send(c, { error: 'Route introuvable' }, 404);
      }
    } catch (err) {
      logger.error('AnalyticsAPI', 'Erreur vues enregistrées:', err);
      return fail(c, err, 'Erreur sur les vues enregistrées', 'AnalyticsAPI');
    }
  };
  router.all(`${base}/analytics/views`, ...gate, handleViews);
  router.delete(`${base}/analytics/views/:id`, ...gate, handleViews);

  // …/analytics/alerts[/:id] et …/analytics/reports[/:id[/test]] : alertes sur
  // seuil et rapports planifiés. Lecture pour qui voit Analytics ; écriture
  // gardée par le répartiteur (droit de configuration).
  const handleAlerts = async (c: Context) => {
    const guildId = c.req.param('guildId')!;
    const user = c.var.dashboardUser;
    const method = c.req.method;
    const isAlerts = c.req.param('kind') === 'alerts';
    const id = c.req.param('id');
    try {
      if (isAlerts) {
        const alerts = await import('../../../services/analytics/analyticsAlertsService.js');
        if (method === 'GET' && !id) {
          const [rules, events] = await Promise.all([
            prismaRead.analyticsAlertRule.findMany({ where: { guildId }, orderBy: { createdAt: 'asc' } }),
            prismaRead.analyticsAlertEvent.findMany({ where: { guildId }, orderBy: { triggeredAt: 'desc' }, take: 50 }),
          ]);
          return send(c, { rules, events });
        }
        if ((method === 'POST' && !id) || (method === 'PUT' && (!!id && !c.req.param('tail')))) {
          const input = alerts.validateAlertRule((await readBody<Record<string, unknown>>(c)) ?? {});
          if (typeof input === 'string') {
            return send(c, { error: 'Règle invalide', field: input }, 400);
          }
          if (method === 'POST') {
            const count = await prisma.analyticsAlertRule.count({ where: { guildId } });
            if (count >= alerts.ALERT_RULES_PER_GUILD_MAX) {
              return send(c, { error: `${alerts.ALERT_RULES_PER_GUILD_MAX} alertes au plus par serveur.` }, 409);
            }
            const rule = await prisma.analyticsAlertRule.create({ data: { ...input, guildId, createdById: user.userId } });
            return send(c, rule, 201);
          } else {
            // Une règle modifiée repart de zéro : sa prochaine période sera évaluée.
            const updated = await prisma.analyticsAlertRule.updateMany({ where: { id: id!, guildId }, data: { ...input, lastPeriodKey: null } });
            return send(c, updated.count > 0 ? { ok: true } : { error: 'Alerte introuvable' }, updated.count > 0 ? 200 : 404);
          }
          return send(c, { error: 'Route introuvable' }, 404);
        }
        if (method === 'DELETE' && (!!id && !c.req.param('tail'))) {
          const deleted = await prisma.analyticsAlertRule.deleteMany({ where: { id: id!, guildId } });
          return send(c, deleted.count > 0 ? { ok: true } : { error: 'Alerte introuvable' }, deleted.count > 0 ? 200 : 404);
        }
      } else {
        const reports = await import('../../../services/analytics/analyticsReportService.js');
        if (method === 'GET' && !id) {
          return send(c, { schedules: await prismaRead.analyticsReportSchedule.findMany({ where: { guildId }, orderBy: { createdAt: 'asc' } }) });
        }
        if (method === 'POST' && c.req.param('tail') === 'test') {
          const sent = await reports.sendReportNow(client, id!, guildId);
          return send(c, sent ? { ok: true } : { error: 'Rapport non envoyé : vérifie le salon et les destinataires.' }, sent ? 200 : 422);
        }
        if ((method === 'POST' && !id) || (method === 'PUT' && (!!id && !c.req.param('tail')))) {
          const input = reports.validateReportSchedule((await readBody<Record<string, unknown>>(c)) ?? {});
          if (typeof input === 'string') {
            return send(c, { error: 'Rapport invalide', field: input }, 400);
          }
          const { resolveGuildTimezone } = await import('../../../utils/timezone.js');
          const nextRunAt = reports.computeNextRun(input, await resolveGuildTimezone(guildId), new Date());
          if (method === 'POST') {
            const count = await prisma.analyticsReportSchedule.count({ where: { guildId } });
            if (count >= reports.REPORT_SCHEDULES_PER_GUILD_MAX) {
              return send(c, { error: `${reports.REPORT_SCHEDULES_PER_GUILD_MAX} rapports au plus par serveur.` }, 409);
            }
            return send(c, await prisma.analyticsReportSchedule.create({ data: { ...input, nextRunAt, guildId, createdById: user.userId } }), 201);
          } else {
            const updated = await prisma.analyticsReportSchedule.updateMany({ where: { id: id!, guildId }, data: { ...input, nextRunAt } });
            return send(c, updated.count > 0 ? { ok: true } : { error: 'Rapport introuvable' }, updated.count > 0 ? 200 : 404);
          }
          return send(c, { error: 'Route introuvable' }, 404);
        }
        if (method === 'DELETE' && (!!id && !c.req.param('tail'))) {
          const deleted = await prisma.analyticsReportSchedule.deleteMany({ where: { id: id!, guildId } });
          return send(c, deleted.count > 0 ? { ok: true } : { error: 'Rapport introuvable' }, deleted.count > 0 ? 200 : 404);
        }
      }
    } catch (err) {
      logger.error('AnalyticsAPI', `Erreur ${isAlerts ? 'alertes' : 'rapports'}:`, err);
      return fail(c, err, 'Erreur lors de l\'enregistrement', 'AnalyticsAPI');
    }
  };
  router.all(`${base}/analytics/:kind{alerts|reports}`, ...gate, handleAlerts);
  router.all(`${base}/analytics/:kind{alerts|reports}/:id`, ...gate, handleAlerts);
  router.all(`${base}/analytics/:kind{alerts|reports}/:id/:tail`, ...gate, handleAlerts);

  // GET …/analytics/activity/{hourly|rankings|breakdown} : pas horaire,
  // classements filtrés et ventilation des vues Messages et Vocal.
  router.get(`${base}/analytics/activity/:view{hourly|rankings|breakdown}`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    const service = await import('../../../services/analytics/contentAnalyticsService.js');
    const insights = await import('../../../services/analytics/activityInsightsService.js');
    const view = c.req.param('view');
    try {
      const range = service.parseRange(q);
      const scope = await service.resolveScope(client, guildId, q);
      const scopeKey = service.scopeCacheKey(scope, range);
      const metric = q.get('metric') === 'voice' ? 'voice' : 'messages';
      if (view === 'hourly') {
        const timezone = await resolveViewTimezone(q.get('tz'), guildId);
        return send(c, await cache.wrap(`guild:${guildId}:analytics:activity-hourly:${scopeKey}:${timezone}`, 120, () =>
          insights.getActivityHourly(guildId, range, scope, timezone)));
      } else if (view === 'rankings') {
        const dimension = q.get('dimension') === 'channels' ? 'channels' : 'members';
        const limit = Number.parseInt(q.get('limit') ?? '10', 10) || 10;
        const includeBots = q.get('includeBots') === '1';
        return send(c, await cache.wrap(`guild:${guildId}:analytics:rankings:${scopeKey}:${metric}:${dimension}:${limit}:${includeBots ? 'b' : ''}`, 120, () =>
          insights.getActivityRankings(client, guildId, range, scope, metric, dimension, limit, includeBots)));
      } else {
        const dimension = q.get('dimension') === 'category' ? 'category' : 'channel';
        return send(c, await cache.wrap(`guild:${guildId}:analytics:breakdown:${scopeKey}:${metric}:${dimension}`, 120, () =>
          insights.getActivityBreakdown(client, guildId, range, scope, metric, dimension)));
      }
    } catch (err) {
      logger.error('AnalyticsAPI', `Erreur analytics (activity/${view}):`, err);
      return fail(c, err, 'Erreur lors du calcul des statistiques', 'AnalyticsAPI');
    }
  });

  // GET …/analytics/audience/{engagement|cohorts|funnel|lifecycle} : membres et
  // rétention (DAU/WAU/MAU, cohortes d'activité, entonnoir, cycle de vie).
  router.get(`${base}/analytics/audience/:view{engagement|cohorts|funnel|lifecycle}`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    const service = await import('../../../services/analytics/contentAnalyticsService.js');
    const audience = await import('../../../services/analytics/audienceInsightsService.js');
    const view = c.req.param('view');
    try {
      const range = service.parseRange(q);
      const scope = await service.resolveScope(client, guildId, q);
      const scopeKey = service.scopeCacheKey(scope, range);
      const key = `guild:${guildId}:analytics:audience:${view}:${scopeKey}`;
      if (view === 'engagement') {
        return send(c, await cache.wrap(key, 600, () => audience.getEngagement(guildId, range, scope)));
      } else if (view === 'cohorts') {
        return send(c, await cache.wrap(key, 1800, () =>
          audience.getActivityCohorts(guildId, scope)));
      } else if (view === 'funnel') {
        return send(c, await cache.wrap(key, 600, () => audience.getOnboardingFunnel(client, guildId, range, scope)));
      } else {
        return send(c, await cache.wrap(key, 600, () => audience.getLifecycle(client, guildId, range, scope)));
      }
    } catch (err) {
      logger.error('AnalyticsAPI', `Erreur analytics (audience/${view}):`, err);
      return fail(c, err, 'Erreur lors du calcul des statistiques', 'AnalyticsAPI');
    }
  });

  // GET …/analytics/conversation/{responses|concentration|channel-health|network} :
  // temps de réponse, concentration de l'activité, santé des salons, réseau,
  // effet des mentions de masse.
  router.get(`${base}/analytics/conversation/:view{responses|concentration|channel-health|network|mentions}`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    const service = await import('../../../services/analytics/contentAnalyticsService.js');
    const conversation = await import('../../../services/analytics/conversationInsightsService.js');
    const view = c.req.param('view');
    try {
      const range = service.parseRange(q);
      const scope = await service.resolveScope(client, guildId, q);
      const scopeKey = service.scopeCacheKey(scope, range);
      const key = `guild:${guildId}:analytics:conversation:${view}:${scopeKey}`;
      if (view === 'mentions') {
        const { getMentionImpact } = await import('../../../services/analytics/massPingStatsService.js');
        return send(c, await cache.wrap(key, 300, () => getMentionImpact(client, guildId, range, scope)));
      } else if (view === 'responses') {
        return send(c, await cache.wrap(key, 300, () => conversation.getResponseTimes(client, guildId, range, scope)));
      } else if (view === 'concentration') {
        const metric = q.get('metric') === 'voice' ? 'voice' : 'messages';
        return send(c, await cache.wrap(`${key}:${metric}`, 600, () => conversation.getConcentration(guildId, range, scope, metric)));
      } else if (view === 'channel-health') {
        return send(c, await cache.wrap(`guild:${guildId}:analytics:conversation:channel-health:${range.start}:${range.end}`, 600, () =>
          conversation.getChannelHealthReport(client, guildId, range)));
      } else {
        return send(c, await cache.wrap(key, 600, () => conversation.getConversationNetwork(client, guildId, range, scope)));
      }
    } catch (err) {
      logger.error('AnalyticsAPI', `Erreur analytics (conversation/${view}):`, err);
      return fail(c, err, 'Erreur lors du calcul des statistiques', 'AnalyticsAPI');
    }
  });

  // GET …/analytics/commands/stats : usage des commandes par jour. Période seule.
  router.get(`${base}/analytics/commands/stats`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const { parseRange } = await import('../../../services/analytics/contentAnalyticsService.js');
      const { getCommandAnalytics } = await import('../../../services/analytics/commandStatsService.js');
      const range = parseRange(q);
      return send(c, await cache.wrap(`guild:${guildId}:analytics:commands:${range.start}:${range.end}`, 300, () =>
        getCommandAnalytics(client, guildId, range)));
    } catch (err) {
      logger.error('AnalyticsAPI', 'Erreur analytics (commands/stats):', err);
      return fail(c, err, 'Erreur lors du calcul des statistiques', 'AnalyticsAPI');
    }
  });

  // GET …/analytics/reaction-roles/stats : rôles pris et retirés depuis les menus. Période seule.
  router.get(`${base}/analytics/reaction-roles/stats`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const { parseRange } = await import('../../../services/analytics/contentAnalyticsService.js');
      const { getReactionRoleAnalytics } = await import('../../../services/analytics/reactionRoleStatsService.js');
      const range = parseRange(q);
      return send(c, await cache.wrap(`guild:${guildId}:analytics:reaction-roles:${range.start}:${range.end}`, 300, () =>
        getReactionRoleAnalytics(client, guildId, range)));
    } catch (err) {
      logger.error('AnalyticsAPI', 'Erreur analytics (reaction-roles/stats):', err);
      return fail(c, err, 'Erreur lors du calcul des statistiques', 'AnalyticsAPI');
    }
  });

  // GET …/analytics/climate : toxicité et émotions (Kotbo × AegisAI). Période seule.
  router.get(`${base}/analytics/climate`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const { parseRange } = await import('../../../services/analytics/contentAnalyticsService.js');
      const { getClimateAnalytics } = await import('../../../services/moderation/aegis/aegisInsights.js');
      const range = parseRange(q);
      return send(c, await cache.wrap(`guild:${guildId}:analytics:climate:${range.start}:${range.end}`, 300, () =>
        getClimateAnalytics(client, guildId, range)));
    } catch (err) {
      logger.error('AnalyticsAPI', 'Erreur analytics (climate):', err);
      return fail(c, err, 'Erreur lors du calcul des statistiques', 'AnalyticsAPI');
    }
  });

  // GET …/analytics/server-tags : repartition des tags de serveur et serveurs associes
  router.get(`${base}/analytics/server-tags`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const { getServerTagAnalytics } = await import('../../../services/analytics/serverTagAnalyticsService.js');
      const includeBots = q.get('includeBots') === '1';
      return send(c, await cache.swr(`guild:${guildId}:analytics:server-tags:${includeBots ? 'b' : ''}`, 120, () =>
          getServerTagAnalytics(client, guildId, { includeBots }),
        ),);
    } catch (err) {
      logger.error('AnalyticsAPI', 'Erreur analytics (server-tags):', err);
      return fail(c, err, 'Erreur lors du calcul des tags de serveur', 'AnalyticsAPI');
    }
  });

  // GET …/analytics/boosts?days= : boosts du serveur, boosters et journal
  router.get(`${base}/analytics/boosts`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const { getBoostAnalytics } = await import('../../../services/analytics/boostService.js');
      const days = Math.min(365, Math.max(1, Number.parseInt(q.get('days') ?? '', 10) || 30));
      return send(c, await cache.wrap(`guild:${guildId}:analytics:boosts:${days}`, 120, () => getBoostAnalytics(client, guildId, days)),);
    } catch (err) {
      logger.error('AnalyticsAPI', 'Erreur analytics (boosts):', err);
      return fail(c, err, 'Erreur lors du calcul des boosts', 'AnalyticsAPI');
    }
  });

  /**
   * La fiche d'un serveur n'a de sens que pour un serveur dont des membres d'ici portent le
   * tag. Sans ce lien, n'importe quel identifiant servait de sonde sur les serveurs des
   * autres (résolution externe, compteurs transversaux, recoupement de membres).
   */
  const isLinkedTargetGuild = async (guildId: string, targetGuildId: string): Promise<boolean> =>
    (await prisma.memberProfile.count({ where: { guildId, primaryGuildId: targetGuildId }, take: 1 })) > 0;

  // GET …/analytics/servers/:targetGuildId/insights : ses porteurs chez nous,
  // le recoupement en nombre et la moderation (onglets Membres et Moderation de la fiche)
  router.get(`${base}/analytics/servers/:targetGuildId/insights`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const targetGuildId = c.req.param('targetGuildId');
    if (!/^\d{17,20}$/.test(targetGuildId)) {
      return send(c, { error: 'Identifiant de serveur invalide.' }, 400);
    }
    try {
      if (!(await isLinkedTargetGuild(guildId, targetGuildId))) {
        return send(c, { error: 'Serveur introuvable pour ce tag.' }, 404);
      }
      const { getServerMemberInsights } = await import('../../../services/analytics/serverMemberInsightsService.js');
      return send(c, await cache.wrap(`guild:${guildId}:analytics:server-insights:${targetGuildId}`, 120, () =>
        getServerMemberInsights(client, guildId, targetGuildId)));
    } catch (err) {
      logger.error('AnalyticsAPI', `Erreur analytics (servers/${targetGuildId}/insights):`, err);
      return fail(c, err, 'Erreur lors du chargement de la fiche serveur', 'AnalyticsAPI');
    }
  });

  // GET …/analytics/servers/:targetGuildId : fiche detaillee d'un serveur
  router.get(`${base}/analytics/servers/:targetGuildId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const targetGuildId = c.req.param('targetGuildId');
    if (!/^\d{17,20}$/.test(targetGuildId)) {
      return send(c, { error: 'Identifiant de serveur invalide.' }, 400);
    }
    try {
      if (!(await isLinkedTargetGuild(guildId, targetGuildId))) {
        return send(c, { error: 'Serveur introuvable pour ce tag.' }, 404);
      }
      const { getServerDetails } = await import('../../../services/analytics/serverTagAnalyticsService.js');
      return send(c, await cache.wrap(`guild:${guildId}:analytics:server-detail:${targetGuildId}`, 120, () =>
          getServerDetails(client, guildId, targetGuildId),
        ),);
    } catch (err) {
      logger.error('AnalyticsAPI', `Erreur analytics (servers/${targetGuildId}):`, err);
      return fail(c, err, 'Erreur lors du chargement de la fiche serveur', 'AnalyticsAPI');
    }
  });

  // GET …/analytics/members/overview : effectif, arrivées par source, inviteurs
  // et qualité des nouveaux. Période seule.
  router.get(`${base}/analytics/members/overview`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const { parseRange } = await import('../../../services/analytics/contentAnalyticsService.js');
      const { getMemberOverview } = await import('../../../services/analytics/memberOverviewService.js');
      const range = parseRange(q);
      const includeBots = q.get('includeBots') === '1';
      return send(c, await cache.wrap(`guild:${guildId}:analytics:members-overview:${range.start}:${range.end}:${includeBots ? 'b' : ''}`, 300, () =>
        getMemberOverview(client, guildId, range, includeBots)));
    } catch (err) {
      logger.error('AnalyticsAPI', 'Erreur analytics (members/overview):', err);
      return fail(c, err, 'Erreur lors du calcul des statistiques', 'AnalyticsAPI');
    }
  });

  // GET …/analytics/insights/{growth|moderation|staff|words} : analyses poussées
  // de Croissance, Modération, Staff et Contenu. Période seule.
  router.get(`${base}/analytics/insights/:view{growth|moderation|staff|words}`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    const service = await import('../../../services/analytics/contentAnalyticsService.js');
    const insights = await import('../../../services/analytics/sectionInsightsService.js');
    const view = c.req.param('view');
    try {
      const range = service.parseRange(q);
      const key = `guild:${guildId}:analytics:insights:${view}:${range.start}:${range.end}`;
      if (view === 'growth') {
        return send(c, await cache.wrap(key, 600, () => insights.getGrowthInsights(client, guildId, range)));
      } else if (view === 'moderation') {
        return send(c, await cache.wrap(key, 300, () => insights.getModerationTrends(client, guildId, range)));
      } else if (view === 'staff') {
        const timezone = await resolveViewTimezone(q.get('tz'), guildId);
        return send(c, await cache.wrap(`${key}:${timezone}`, 300, () => insights.getStaffInsights(client, guildId, range, timezone)));
      } else {
        return send(c, await cache.wrap(key, 900, () => insights.getRisingWords(guildId, range)));
      }
    } catch (err) {
      logger.error('AnalyticsAPI', `Erreur analytics (insights/${view}):`, err);
      return fail(c, err, 'Erreur lors du calcul des statistiques', 'AnalyticsAPI');
    }
  });

  // GET …/analytics/{content|activity|channel-tree|filters} et …/analytics/categories/:id
  // Nouvelle page Analytics : période (`period` ou `startDate`/`endDate`) et
  // filtres (`channel`, `role`, `excludeStaff`, `userId`).
  const handleContent = async (c: Context) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    const service = await import('../../../services/analytics/contentAnalyticsService.js');
    const section = c.req.param('section');
    try {
      if (section === 'filters') {
        return send(c, await cache.wrap(`guild:${guildId}:analytics:filters`, 60, () => service.getFilterOptions(client, guildId)));
      }
      const range = service.parseRange(q);
      if (section === 'categories') {
        const categoryId = c.req.param('categoryId')!;
        if (!/^\d{17,20}$/.test(categoryId)) {
          return send(c, { error: 'Identifiant de catégorie invalide' }, 400);
        }
        const data = await cache.wrap(`guild:${guildId}:analytics:category:${categoryId}:${range.start}:${range.end}`, 300, () =>
          service.getCategoryDetail(client, guildId, categoryId, range));
        if (!data) return send(c, { error: 'Catégorie introuvable' }, 404);
        else return send(c, data);
      }
      if (section === 'channel-tree') {
        return send(c, await cache.wrap(`guild:${guildId}:analytics:channel-tree:${range.start}:${range.end}`, 300, () =>
          service.getChannelTree(client, guildId, range)));
      }
      const scope = await service.resolveScope(client, guildId, q);
      const scopeKey = service.scopeCacheKey(scope, range);
      if (section === 'content') {
        return send(c, await cache.wrap(`guild:${guildId}:analytics:content:${scopeKey}`, 300, () =>
          service.getContentAnalytics(client, guildId, range, scope)));
      } else {
        const includeBots = q.get('includeBots') === '1';
        const insights = await import('../../../services/analytics/activityInsightsService.js');
        return send(c, await cache.wrap(`guild:${guildId}:analytics:activity:${scopeKey}:${includeBots ? 'b' : ''}`, 120, () =>
          insights.getActivityInsights(client, guildId, range, scope, includeBots)));
      }
    } catch (err) {
      logger.error('AnalyticsAPI', `Erreur analytics (${section}):`, err);
      return fail(c, err, 'Erreur lors du calcul des statistiques', 'AnalyticsAPI');
    }
  };
  router.get(`${base}/analytics/:section{content|activity|channel-tree|filters}`, ...gate, handleContent);
  router.get(`${base}/analytics/:section{categories}/:categoryId`, ...gate, handleContent);

  // GET /api/dashboard/guilds/:guildId/analytics/advanced?section=<retention|activity|churn|channels|social|words|moderation>
  router.get(`${base}/analytics/advanced`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    const section = q.get('section') ?? '';
    const { ADVANCED_SECTIONS, getAdvancedAnalytics } = await import('../../../services/analytics/advancedAnalyticsService.js');
    if (!(ADVANCED_SECTIONS as string[]).includes(section)) {
      return send(c, { error: `Section invalide. Attendu: ${ADVANCED_SECTIONS.join(', ')}` }, 400);
    }
    try {
      // Préfixe `guild:<id>:` obligatoire : c'est ce que cache.invalidateGuild()
      // purge quand la config change (ex. activation des stats de mots).
      const timezone = await resolveViewTimezone(q.get('tz'), guildId);
      const cacheKey = `guild:${guildId}:analytics:advanced:${section}:${timezone}`;
      // wrap() et non get() puis set() : a l'expiration, les onglets du staff
      // ouverts en meme temps relancaient chacun le calcul complet.
      // « social » et « channels » agregent 30 jours de message_logs, les plus
      // couteuses de loin : sur une fenetre de 30 jours, 30 min de retard ne
      // changent rien a la lecture.
      const ttlSeconds = section === 'social' || section === 'channels' ? 1800 : 300;
      const data = await cache.wrap(cacheKey, ttlSeconds, () =>
        getAdvancedAnalytics(guildId, section as never, timezone),
      );
      return send(c, data);
    } catch (err) {
      logger.error('AnalyticsAPI', `Erreur analytics avancées (${section}):`, err);
      return fail(c, err, 'Erreur lors du calcul des statistiques avancées', 'AnalyticsAPI');
    }
  });

  // GET /api/dashboard/guilds/:guildId/analytics/channels/:channelId - Vue détaillée d'un salon
  router.get(`${base}/analytics/channels/:channelId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    const channelId = c.req.param('channelId');
    if (!/^\d{17,20}$/.test(channelId)) {
      return send(c, { error: 'Identifiant de salon invalide' }, 400);
    }
    try {
      const days = Math.min(90, Math.max(7, parseInt(q.get('days') || '30', 10) || 30));
      const timezone = await resolveViewTimezone(q.get('tz'), guildId);
      const cacheKey = `guild:${guildId}:analytics:channel:${channelId}:${days}:${timezone}`;
      const cached = await cache.get<Record<string, unknown>>(cacheKey);
      if (cached) {
        return send(c, cached);
      }
      const { getChannelDetail } = await import('../../../services/analytics/channelDetailService.js');
      const data = await getChannelDetail(client, guildId, channelId, days, timezone);
      await cache.set(cacheKey, data, 120); // 2 min - agrégats + lectures Discord
      return send(c, data);
    } catch (err) {
      logger.error('AnalyticsAPI', `Erreur détail salon ${channelId}:`, err);
      return fail(c, err, 'Erreur lors de la récupération des détails du salon', 'AnalyticsAPI');
    }
  });

  // GET /api/dashboard/guilds/:guildId/analytics/members/:userId - Member detailed analytics
  router.get(`${base}/analytics/members`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    const userId = q.get('userId');
    if (!userId) {
      return send(c, { error: 'userId requis' }, 400);
    }
    try {
      const periodDays = Math.min(90, Math.max(7, parseInt(q.get('period') || '30', 10) || 30));
      const now = new Date();
      const startDate = new Date(now);
      startDate.setDate(startDate.getDate() - periodDays);
      const startDateKey = `${startDate.getFullYear()}-${String(startDate.getMonth() + 1).padStart(2, '0')}-${String(startDate.getDate()).padStart(2, '0')}`;

      const dailyStats = await prismaRead.memberDailyStat.findMany({
        where: { guildId, userId, dateKey: { gte: startDateKey } },
        orderBy: { dateKey: 'asc' },
      });

      const totalMessages = dailyStats.reduce((s, d) => s + d.messagesCount, 0);
      const totalVoice = dailyStats.reduce((s, d) => s + d.voiceMinutes, 0);
      const activeDays = dailyStats.length;

      return send(c, {
        userId,
        period: periodDays,
        totalMessages,
        totalVoiceMinutes: totalVoice,
        activeDays,
        dailyTrend: dailyStats.map(d => ({
          dateKey: d.dateKey,
          messages: d.messagesCount,
          voiceMinutes: d.voiceMinutes,
        })),
      });
    } catch (err) {
      logger.error('AnalyticsAPI', 'Error computing member analytics:', err);
      return fail(c, err, 'Erreur analytics membre', 'AnalyticsAPI');
    }
  });

  // GET /api/dashboard/guilds/:guildId/analytics/correlation - Messages vs Voice correlation
  router.get(`${base}/analytics/correlation`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      // Bornée comme les autres périodes : non numérique, elle donnait une date invalide ;
      // démesurée, elle lançait une lecture de toute l'histoire du serveur.
      const periodDays = Math.min(365, Math.max(1, parseInt(q.get('period') || '30', 10) || 30));
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - periodDays);
      const startDateKey = `${startDate.getFullYear()}-${String(startDate.getMonth() + 1).padStart(2, '0')}-${String(startDate.getDate()).padStart(2, '0')}`;

      const memberStats = await prismaRead.memberDailyStat.groupBy({
        by: ['userId'],
        where: { guildId, dateKey: { gte: startDateKey } },
        _sum: { messagesCount: true, voiceMinutes: true },
      });

      const scatterData = memberStats
        .filter(m => (m._sum.messagesCount ?? 0) > 0 || (m._sum.voiceMinutes ?? 0) > 0)
        .map(m => ({
          userId: m.userId,
          messages: m._sum.messagesCount ?? 0,
          voice: m._sum.voiceMinutes ?? 0,
        }));

      return send(c, { data: scatterData });
    } catch (err) {
      logger.error('AnalyticsAPI', 'Error computing correlation:', err);
      return fail(c, err, 'Erreur analytics correlation', 'AnalyticsAPI');
    }
  });

  // GET /api/dashboard/guilds/:guildId/analytics/invites - Active invitation codes
  router.get(`${base}/analytics/invites`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const discordGuild = client.guilds.cache.get(guildId);
      if (!discordGuild) {
        return send(c, { error: 'Serveur Discord introuvable' }, 404);
      }

      const activeInvites = await discordGuild.invites.fetch().catch(() => new Map());
      const invitesArray = [...activeInvites.values()];

      const periodDays = Math.min(365, Math.max(1, parseInt(q.get('days') || q.get('period') || '30', 10) || 30));
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - periodDays + 1);

      const memberJoins = await prismaRead.memberInvite.findMany({
        where: {
          guildId,
          joinedAt: { gte: startDate },
          inviteCode: { not: null }
        },
        select: { inviteCode: true, joinedAt: true }
      });

      const labels: string[] = [];
      for (let i = 0; i < periodDays; i++) {
        const d = new Date(startDate);
        d.setDate(startDate.getDate() + i);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        labels.push(key);
      }

      const joinMap = new Map<string, Map<string, number>>();
      for (const j of memberJoins) {
        const code = j.inviteCode ?? 'unknown';
        const d = new Date(j.joinedAt);
        const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (!joinMap.has(code)) joinMap.set(code, new Map());
        const dm = joinMap.get(code)!;
        dm.set(dateKey, (dm.get(dateKey) ?? 0) + 1);
      }

      // Batch-fetch all unique inviter members to avoid N+1 API calls
      const inviterIds = new Set<string>();
      for (const inv of invitesArray) {
        if (inv.inviter?.id && !discordGuild.members.cache.has(inv.inviter.id)) {
          inviterIds.add(inv.inviter.id);
        }
      }
      if (inviterIds.size > 0) {
        await discordGuild.members.fetch({ user: [...inviterIds] }).catch(() => null);
      }

      const formattedInvites: Array<{ code: string; inviterId: string | null; inviterTag: string; inviterAvatarUrl: string | null; createdBy: string; uses: number; maxUses: number | null; expiresAt: string | null; createdAt: string | null; trend: { labels: string[]; counts: number[]; totalJoined: number } }> = [];
      for (const inv of invitesArray) {
        const inviterId = inv.inviter?.id ?? null;
        let createdBy = inv.inviter?.tag || 'Inconnu';
        if (inviterId) {
          const member = discordGuild.members.cache.get(inviterId);
          if (member) createdBy = member.displayName || member.user?.tag || createdBy;
        }

        const code = inv.code ?? 'unknown';
        const dm = joinMap.get(code) ?? new Map();
        const counts = labels.map(l => dm.get(l) ?? 0);
        const totalJoined = counts.reduce((s, v) => s + v, 0);

        formattedInvites.push({
          code: inv.code,
          inviterId,
          inviterTag: inv.inviter?.tag || 'Inconnu',
          inviterAvatarUrl: inv.inviter?.displayAvatarURL ? inv.inviter.displayAvatarURL({ size: 64 }) : null,
          createdBy,
          uses: inv.uses || 0,
          maxUses: inv.maxUses,
          expiresAt: inv.expiresAt ? inv.expiresAt.toISOString() : null,
          createdAt: inv.createdAt ? inv.createdAt.toISOString() : null,
          trend: {
            labels,
            counts,
            totalJoined,
          }
        });
      }

      for (const [code, dm] of joinMap.entries()) {
        if (formattedInvites.find(f => f.code === code)) continue;
        const counts = labels.map(l => dm.get(l) ?? 0);
        const totalJoined = counts.reduce((s, v) => s + v, 0);
        formattedInvites.push({
          code,
          inviterId: null,
          inviterTag: 'Inconnu',
          inviterAvatarUrl: null,
          createdBy: 'Inconnu',
          uses: 0,
          maxUses: null,
          expiresAt: null,
          createdAt: null,
          trend: { labels, counts, totalJoined }
        });
      }

      formattedInvites.sort((a, b) => (b.uses || 0) - (a.uses || 0));
      return send(c, formattedInvites);
    } catch (err) {
      logger.error('AnalyticsAPI', 'Error computing invites analytics:', err);
      return fail(c, err, 'Erreur analytics invites', 'AnalyticsAPI');
    }
  });

  // GET /api/dashboard/guilds/:guildId/analytics/heatmap - Hourly activity heatmap
  router.get(`${base}/analytics/heatmap`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const days = Math.min(365, Math.max(1, parseInt(q.get('days') || '30', 10) || 30));
      const startDate = q.get('startDate');
      const endDate = q.get('endDate');
      if ([startDate, endDate].some((date) => date && Number.isNaN(Date.parse(`${date.slice(0, 10)}T00:00:00Z`)))) {
        return send(c, { error: 'Date de fenêtre invalide' }, 400);
      }
      const timezone = await resolveViewTimezone(q.get('tz'), guildId);
      const heatmapData = await getHourlyHeatmapData(guildId, { days, startDate, endDate, timezone });
      if (q.get('compare') !== '1') {
        return send(c, heatmapData);
      }
      // Avec `compare=1`, la grille de la période d'avant (même durée) suit,
      // pour montrer comment les créneaux se sont déplacés.
      const dayMs = 86_400_000;
      const endKey = (endDate ?? new Date().toISOString()).slice(0, 10);
      const startKey = startDate ? startDate.slice(0, 10) : new Date(Date.parse(`${endKey}T00:00:00Z`) - days * dayMs).toISOString().slice(0, 10);
      const span = Math.round((Date.parse(`${endKey}T00:00:00Z`) - Date.parse(`${startKey}T00:00:00Z`)) / dayMs);
      const prevEnd = new Date(Date.parse(`${startKey}T00:00:00Z`) - dayMs).toISOString().slice(0, 10);
      const prevStart = new Date(Date.parse(`${prevEnd}T00:00:00Z`) - span * dayMs).toISOString().slice(0, 10);
      const previous = await getHourlyHeatmapData(guildId, { startDate: prevStart, endDate: prevEnd, timezone });
      return send(c, { current: heatmapData, previous, timezone, range: { start: startKey, end: endKey, prevStart, prevEnd } });
    } catch (err) {
      logger.error('AnalyticsAPI', 'Error computing heatmap:', err);
      return fail(c, err, 'Erreur heatmap analytics', 'AnalyticsAPI');
    }
  });

  // GET /api/dashboard/guilds/:guildId/analytics/weekly-comparison - Week over week comparison
  router.get(`${base}/analytics/weekly-comparison`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const offset = Math.min(12, Math.max(1, parseInt(q.get('offset') || '1', 10) || 1));
      const rawMode = q.get('mode') || 'week';
      const mode = (rawMode === 'month' ? 'month' : 'week') as 'week' | 'month';
      const comparisonData = await getWeekOverWeekComparison(guildId, { offset, mode });
      return send(c, comparisonData);
    } catch (err) {
      logger.error('AnalyticsAPI', 'Error computing weekly comparison:', err);
      return fail(c, err, 'Erreur comparaison semaine/semaine', 'AnalyticsAPI');
    }
  });

  // GET /api/dashboard/guilds/:guildId/analytics/growth-retention - Growth and retention metrics
  router.get(`${base}/analytics/growth-retention`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const days = Math.min(365, Math.max(7, parseInt(q.get('days') || '90', 10)));
      const startDate = q.get('startDate');
      const endDate = q.get('endDate');
      const growthData = await getGrowthAndRetention(guildId, { days, startDate, endDate });
      return send(c, growthData);
    } catch (err) {
      logger.error('AnalyticsAPI', 'Error computing growth/retention:', err);
      return fail(c, err, 'Erreur growth/retention analytics', 'AnalyticsAPI');
    }
  });

  // GET /api/dashboard/guilds/:guildId/analytics/interactions
  router.get(`${base}/analytics/interactions`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const days = parseInt(q.get('period') || '30', 10);
      const startDate = q.get('startDate') || undefined;
      const endDate = q.get('endDate') || undefined;

      const cacheKey = `guild:${guildId}:analytics:interactions:${days}:${startDate || ''}:${endDate || ''}`;
      const cached = await cache.get<Record<string, unknown>>(cacheKey);
      if (cached) {
        return send(c, cached);
      }

      const data = await getGlobalInteractions(client, guildId, { days, startDate, endDate });
      await cache.set(cacheKey, data, 60); // 1 min - parsing complet des logs d'audit
      return send(c, data);
    } catch (err) {
      logger.error('AnalyticsAPI', 'Error getting global interactions:', err);
      return fail(c, err, 'Erreur récupération interactions', 'AnalyticsAPI');
    }
  });

  // GET /api/dashboard/guilds/:guildId/analytics - Full analytics data
  router.get(`${base}/analytics`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const q = c.var.analyticsQuery;
    try {
      const queryStartDate = q.get('startDate');
      const queryEndDate = q.get('endDate');
      const now = new Date();
      let startDate: Date;
      let endDate: Date;
      let periodDays: number;

      if (queryStartDate) {
        startDate = new Date(queryStartDate);
        endDate = queryEndDate ? new Date(queryEndDate) : new Date();
        const diffTime = Math.abs(endDate.getTime() - startDate.getTime());
        periodDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      } else {
        periodDays = Math.min(365, Math.max(1, parseInt(q.get('period') || '30', 10)));
        endDate = new Date();
        startDate = new Date(endDate);
        startDate.setDate(startDate.getDate() - periodDays);
      }

      // Fuseau de lecture : les creneaux horaires sont stockes en UTC, les
      // libelles doivent sortir a l'heure murale du lecteur. Il entre dans la
      // cle de cache, sans quoi deux lecteurs de fuseaux differents se
      // renvoyaient mutuellement des courbes decalees.
      const viewTimezone = await resolveViewTimezone(q.get('tz'), guildId);

      // Check cache (30s TTL - live data stays fresh enough, avoids hammering DB on refreshes)
      const cacheKey = `analytics:${guildId}:${periodDays}:${queryStartDate || ''}:${queryEndDate || ''}:${q.get('granularity') || ''}:${viewTimezone}`;
      const cached = await cache.get<Record<string, unknown>>(cacheKey);
      if (cached) {
        return send(c, cached);
      }

      const startDateKey = `${startDate.getFullYear()}-${String(startDate.getMonth() + 1).padStart(2, '0')}-${String(startDate.getDate()).padStart(2, '0')}`;
      const endDateKey = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, '0')}-${String(endDate.getDate()).padStart(2, '0')}`;

      const granularity = q.get('granularity');
      const use30Min = periodDays === 1 || granularity === '30';
      const useWeeklyAggregation = periodDays > 90 && !use30Min;

      const discordGuild = client.guilds.cache.get(guildId);
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      const sevenDaysAgo = new Date(endDate);
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

      // Ids des bots du serveur — necessaires pour exclure les bots du top
      // messages/vocal AVANT le `take: 100` cote base. `memberDailyStat` ne
      // porte pas `isBot` : sans cette liste, un `take` applique au niveau du
      // groupBy laisserait des bots a fort volume occuper des places dans le
      // top-100 remonte par la base, et le filtre `!isBot` fait plus bas
      // (apres la jointure avec memberProfile) ferait alors tomber le
      // classement final sous 100 membres reels.
      //
      // A noter : aucun code du depot n'ecrit `isBot: true` sur un
      // memberProfile — memberScraperService filtre `!m.user.bot` puis pose
      // `isBot: false`, et c'est le seul ecrivain du champ. Cette liste est
      // donc vide aujourd'hui. Elle est conservee parce qu'elle est exacte et
      // gratuite : si les profils bots venaient a etre marques, l'exclusion se
      // ferait des lors cote base. La garantie reelle vient du filtre sur la
      // presence d'un profil, applique a la jointure plus bas.
      const botUserIds = (
        await prismaRead.memberProfile.findMany({
          where: { guildId, isBot: true },
          select: { userId: true },
        })
      ).map(b => b.userId);

      // ── Wave 1: All independent DB queries in parallel ──
      const [
        dailyStatsRaw,
        channelStats,
        voiceChannelStats,
        topMessageStatsRaw,
        topVoiceStatsRaw,
        sanctions,
        activeSanctions,
        staffActivities,
        activeAbsences,
        totalStaff,
        meetings,
        candidatures,
        DBInvites,
        memberProfiles,
        inactiveMembers,
        avgTenureResult,
        recentSanctionsList,
        joinedInRange,
        stayedInRange,
        recentJoinsList,
        recentLeavesList,
      ] = await Promise.all([
        // Daily stats
        use30Min
          ? prismaRead.guildHourlyStat.findMany({
              // Fenetre elargie d'un jour de chaque cote : le fuseau du lecteur
              // fait entrer dans sa journee locale des creneaux UTC de la veille
              // ou du lendemain. Le tri sur les cles locales vient apres.
              where: {
                guildId,
                dateKey: {
                  gte: shiftKey(startDateKey, -ZONE_MARGIN_DAYS),
                  lte: shiftKey(endDateKey, ZONE_MARGIN_DAYS),
                },
              },
              orderBy: [{ dateKey: 'desc' }, { hour: 'desc' }],
              // 48 creneaux utiles, plus la marge des deux jours elargis.
              take: 48 + 48,
            }).then(hourlyStats => {
              hourlyStats.reverse();
              const zoner = new BucketZoner(viewTimezone);
              const inRange = hourlyStats
                .map(h => ({ stat: h, bucket: zoner.fromKeyHour(h.dateKey, h.hour) }))
                .filter(({ bucket }) => bucket.dateKey >= startDateKey && bucket.dateKey <= endDateKey)
                .slice(-48);

              const result: DailyStatRow[] = [];
              for (const { stat: h, bucket } of inRange) {
                const hourStr = String(bucket.hour).padStart(2, '0');
                result.push({
                  dateKey: `${bucket.dateKey} ${hourStr}h00`,
                  messagesCount: Math.round(h.messagesCount / 2),
                  voiceMinutes: Math.round(h.voiceMinutes / 2),
                  voiceSessionsCount: 0,
                  membersJoined: Math.round(h.joinsCount / 2),
                  membersLeft: Math.round(h.leavesCount / 2),
                  totalMembers: 0,
                  onlineMembers: h.onlineMembers,
                  peakOnline: h.onlineMembers,
                  peakVoice: h.voiceMembers,
                  sanctionsCount: 0,
                });
                result.push({
                  dateKey: `${bucket.dateKey} ${hourStr}h30`,
                  messagesCount: Math.floor(h.messagesCount / 2),
                  voiceMinutes: Math.floor(h.voiceMinutes / 2),
                  voiceSessionsCount: 0,
                  membersJoined: Math.floor(h.joinsCount / 2),
                  membersLeft: Math.floor(h.leavesCount / 2),
                  totalMembers: 0,
                  onlineMembers: h.onlineMembers,
                  peakOnline: h.onlineMembers,
                  peakVoice: h.voiceMembers,
                  sanctionsCount: 0,
                });
              }
              return result;
            })
          : prismaRead.guildDailyStat.findMany({
              where: { guildId, dateKey: { gte: startDateKey, lte: endDateKey } },
              orderBy: { dateKey: 'asc' },
            }),
        // Channel stats (messages)
        prismaRead.channelDailyStat.groupBy({
          by: ['channelId'],
          where: { guildId, dateKey: { gte: startDateKey, lte: endDateKey } },
          _sum: { messagesCount: true },
          orderBy: { _sum: { messagesCount: 'desc' } },
          take: 15,
        }),
        // Channel stats (voice)
        prismaRead.channelDailyStat.groupBy({
          by: ['channelId'],
          where: { guildId, dateKey: { gte: startDateKey, lte: endDateKey }, voiceMinutes: { gt: 0 } },
          _sum: { voiceMinutes: true },
          orderBy: { _sum: { voiceMinutes: 'desc' } },
          take: 15,
        }),
        // Top message members — FENÊTRÉ sur la période demandée via memberDailyStat.
        // `memberProfile.messageCount` est un CUMUL A VIE, jamais windowé : l'utiliser
        // ici faisait ressortir un membre à 6 600 messages sur une fenêtre de 7 jours,
        // davantage que le salon le plus actif sur cette même fenêtre (~4 800). La table
        // n'a pas de colonne `isBot` : les bots sont exclus ici via `botUserIds` (lu en
        // amont) pour que le `take: 100` soit exact ; l'affichage (displayName, avatar…)
        // est joint plus bas avec memberProfile (cf. topMessageMembers/topVoiceMembers).
        prismaRead.memberDailyStat.groupBy({
          by: ['userId'],
          where: { guildId, dateKey: { gte: startDateKey, lte: endDateKey }, userId: { notIn: botUserIds } },
          _sum: { messagesCount: true },
          orderBy: { _sum: { messagesCount: 'desc' } },
          take: 100,
        }),
        // Top voice members — même fenêtrage, même plafond, même exclusion des bots.
        prismaRead.memberDailyStat.groupBy({
          by: ['userId'],
          where: { guildId, dateKey: { gte: startDateKey, lte: endDateKey }, userId: { notIn: botUserIds } },
          _sum: { voiceMinutes: true },
          orderBy: { _sum: { voiceMinutes: 'desc' } },
          take: 100,
        }),
        // Sanctions
        prismaRead.sanction.findMany({
          where: { guildId, createdAt: { gte: startDate, lte: endDate } },
          select: { type: true, status: true, moderatorUserId: true, moderatorTag: true, targetUserId: true, targetTag: true, createdAt: true },
        }),
        // Active sanctions count
        prismaRead.sanction.count({ where: { guildId, status: 'ACTIVE' } }),
        // Staff activities
        prismaRead.staffActivity.findMany({
          where: { guildId, activityDate: { gte: startDate, lte: endDate } },
          include: { staffMember: { select: { userId: true, displayName: true, username: true, avatarUrl: true, grade: true } } },
        }),
        // Active absences
        prismaRead.staffAbsence.count({ where: { guildId, status: { in: ['PENDING', 'APPROVED', 'ACKNOWLEDGED'] } } }),
        // Total staff
        prismaRead.staffMember.count({ where: { guildId } }),
        // Meetings
        prismaRead.staffMeeting.findMany({
          where: { guildId, scheduledAt: { gte: startDate, lte: endDate } },
          include: { _count: { select: { presences: true } }, presences: { where: { status: 'PRESENT' }, select: { id: true } } },
        }),
        // Candidatures
        prismaRead.recruitmentCandidature.groupBy({
          by: ['status'],
          where: { guildId },
          _count: true,
        }),
        // Top inviters
        prismaRead.memberInvite.groupBy({
          by: ['inviterId'],
          where: { guildId, inviterId: { not: null }, joinedAt: { gte: startDate, lte: endDate } },
          _count: true,
          orderBy: { _count: { inviterId: 'desc' } },
          take: 10,
        }),
        // Répartition par rôle.
        //
        // Le décompte se faisait en JavaScript, après avoir rapatrié le tableau
        // de rôles de chaque membre actif : sur un gros serveur, des dizaines
        // de milliers de tableaux traversaient le réseau puis étaient agrégés
        // en mémoire pour n'en garder que vingt lignes. Postgres sait faire ce
        // regroupement lui-même, et ne renvoie alors qu'une ligne par rôle.
        prismaRead.$queryRaw<Array<{ roleId: string; count: bigint }>>`
          SELECT role_id AS "roleId", COUNT(*) AS count
          FROM (
            SELECT unnest("rolesSnapshot") AS role_id
            FROM "member_profiles"
            WHERE "guildId" = ${guildId}
              AND "isBot" = false
              AND "guildLeftAt" IS NULL
          ) AS roles
          GROUP BY role_id
          ORDER BY count DESC
          LIMIT 100
        `,
        // Inactive members
        prismaRead.memberProfile.count({
          where: {
            guildId,
            isBot: false,
            guildLeftAt: null,
            OR: [
              { lastMessageAt: null },
              { lastMessageAt: { lt: thirtyDaysAgo } },
            ],
          },
        }),
        // Avg tenure
        prismaRead.memberProfile.findMany({
          where: { guildId, isBot: false, guildLeftAt: null, guildJoinedAt: { not: null } },
          select: { guildJoinedAt: true },
        }).then((members) => {
          if (members.length === 0) return 0;
          return Math.round(members.reduce((sum, m) => sum + (now.getTime() - (m.guildJoinedAt?.getTime() ?? now.getTime())) / 86400000, 0) / members.length);
        }),
        // Recent sanctions
        prismaRead.sanction.findMany({
          where: { guildId },
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
        // Retention: joined in range
        prismaRead.memberProfile.count({
          where: { guildId, isBot: false, guildJoinedAt: { gte: startDate, lte: sevenDaysAgo } },
        }),
        // Retention: stayed in range
        prismaRead.memberProfile.count({
          where: {
            guildId,
            isBot: false,
            guildJoinedAt: { gte: startDate, lte: sevenDaysAgo },
            OR: [{ guildLeftAt: null }, { guildLeftAt: { gt: endDate } }],
          },
        }),
        // Recent joins
        prismaRead.memberProfile.findMany({
          where: { guildId, guildJoinedAt: { not: null } },
          orderBy: { guildJoinedAt: 'desc' },
          take: 20,
          select: { userId: true, displayName: true, username: true, globalName: true, avatarUrl: true, guildJoinedAt: true },
        }),
        // Recent leaves
        prismaRead.memberProfile.findMany({
          where: { guildId, guildLeftAt: { not: null } },
          orderBy: { guildLeftAt: 'desc' },
          take: 20,
          select: { userId: true, displayName: true, username: true, globalName: true, avatarUrl: true, guildLeftAt: true },
        }),
      ]);

      const [commandUsage, staffPerformance] = await Promise.all([
        getCommandUsageAnalytics(guildId, { startDate: startDate.toISOString(), endDate: endDate.toISOString() }),
        getStaffPerformanceAnalytics(guildId, { startDate: startDate.toISOString(), endDate: endDate.toISOString() }),
      ]);

      // ── Process daily stats for weekly aggregation if needed ──
      let dailyStats: DailyStatRow[] = dailyStatsRaw;
      if (useWeeklyAggregation && !use30Min) {
        const weekMap = new Map<string, DailyStatRow & { _dayCount: number }>();
        for (const d of dailyStats) {
          const date = new Date(d.dateKey + 'T12:00:00Z');
          const dayOfWeek = date.getUTCDay();
          const monday = new Date(date);
          monday.setUTCDate(date.getUTCDate() - ((dayOfWeek + 6) % 7));
          const weekKey = `${monday.getUTCFullYear()}-${String(monday.getUTCMonth() + 1).padStart(2, '0')}-${String(monday.getUTCDate()).padStart(2, '0')}`;
          if (!weekMap.has(weekKey)) {
            weekMap.set(weekKey, {
              dateKey: weekKey, messagesCount: 0, voiceMinutes: 0, voiceSessionsCount: 0,
              membersJoined: 0, membersLeft: 0, totalMembers: d.totalMembers,
              onlineMembers: 0, peakOnline: 0, peakVoice: 0, sanctionsCount: 0, _dayCount: 0,
            });
          }
          const w = weekMap.get(weekKey)!;
          w.messagesCount += d.messagesCount;
          w.voiceMinutes += d.voiceMinutes;
          w.voiceSessionsCount += d.voiceSessionsCount;
          w.membersJoined += d.membersJoined;
          w.membersLeft += d.membersLeft;
          w.totalMembers = d.totalMembers;
          w.onlineMembers = Math.max(w.onlineMembers, d.onlineMembers);
          w.peakOnline = Math.max(w.peakOnline, d.peakOnline);
          w.peakVoice = Math.max(w.peakVoice, d.peakVoice);
          w.sanctionsCount += d.sanctionsCount;
          w._dayCount++;
        }
        dailyStats = [...weekMap.values()].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      }

      // ── Wave 2: Queries that depend on Wave 1 results (in parallel) ──
      // Collect all user IDs that need avatar lookups to batch them
      const avatarUserIds = new Set<string>();
      const modCounts = new Map<string, { count: number; tag: string }>();
      for (const s of sanctions) {
        const existing = modCounts.get(s.moderatorUserId) ?? { count: 0, tag: s.moderatorTag ?? 'Inconnu' };
        existing.count++;
        modCounts.set(s.moderatorUserId, existing);
        avatarUserIds.add(s.moderatorUserId);
      }
      const targetCounts = new Map<string, { count: number; tag: string }>();
      for (const s of sanctions) {
        const existing = targetCounts.get(s.targetUserId) ?? { count: 0, tag: s.targetTag ?? 'Inconnu' };
        existing.count++;
        targetCounts.set(s.targetUserId, existing);
        avatarUserIds.add(s.targetUserId);
      }
      for (const s of recentSanctionsList) {
        avatarUserIds.add(s.targetUserId);
        avatarUserIds.add(s.moderatorUserId);
      }
      const inviterUserIds = DBInvites.filter(i => i.inviterId).map(i => i.inviterId!);
      for (const id of inviterUserIds) avatarUserIds.add(id);
      // Le classement messages/vocal vient de memberDailyStat, qui n'a pas `isBot` :
      // ces profils sont batchés ici pour que le filtrage bot se fasse APRES la
      // jointure, une fois les deux sources rapprochées (cf. topMessageMembers plus bas).
      for (const s of topMessageStatsRaw) avatarUserIds.add(s.userId);
      for (const s of topVoiceStatsRaw) avatarUserIds.add(s.userId);

      // Batch-fetch all needed profiles in one query
      const [allProfiles, clanData] = await Promise.all([
        avatarUserIds.size > 0
          ? prismaRead.memberProfile.findMany({
              where: { guildId, userId: { in: [...avatarUserIds] } },
              select: {
                userId: true, avatarUrl: true, displayName: true, username: true,
                globalName: true, isBot: true, lastMessageAt: true, voiceSessionCount: true,
              },
            })
          : Promise.resolve([]),
        // Tag du serveur (en parallèle du fetch des profils).
        // La détection s'appuie uniquement sur `user.primary_guild`, l'API
        // officielle : un membre porte le tag ou non. Chercher « [TAG] » dans
        // les pseudos comptait comme porteurs des membres qui écrivent juste le
        // nom du serveur dans leur pseudo, et ratait ceux qui portent le vrai
        // tag sans le mentionner.
        (async () => {
          if (!discordGuild) return { clanTag: null as string | null, clanTagBadgeUrl: null as string | null, clanTaggedMembersCount: 0, taggedMembersList: [] as GuildMember[] };
          let clanTag: string | null = null;
          let clanTagBadgeUrl: string | null = null;
          try {
            const rawGuild = await client.rest.get(Routes.guild(guildId)) as { clan?: { tag?: string; badge?: string } };
            if (rawGuild.clan?.tag) clanTag = rawGuild.clan.tag;
            clanTagBadgeUrl = guildTagBadgeUrl(guildId, rawGuild.clan?.badge);
          } catch (err) {
            logger.debug('AnalyticsAPI', 'Error fetching raw guild clan info (non-critical): ' + String(err));
          }
          const legacyGuild = discordGuild as Guild & { clan?: { tag?: string }; clanTag?: string };
          if (!clanTag) clanTag = legacyGuild.clan?.tag || legacyGuild.clanTag || null;

          let clanTaggedMembersCount = 0;
          let taggedMembersList: GuildMember[] = [];
          try {
            const allMembers = await getGuildMembers(discordGuild);
            if (!clanTag) {
              for (const [_, m] of allMembers) {
                const primaryGuild = m.user.primaryGuild;
                if (primaryGuild && primaryGuild.identityGuildId === guildId && primaryGuild.tag) {
                  clanTag = primaryGuild.tag;
                  break;
                }
              }
            }
            if (clanTag) {
              const taggedMembers = allMembers.filter((m) => memberDisplaysGuildTag(m));
              clanTaggedMembersCount = taggedMembers.size;
              taggedMembersList = Array.from(taggedMembers.values());
            }
          } catch (fetchErr) {
            logger.error('AnalyticsAPI', 'Error fetching guild members for tag analytics:', fetchErr);
          }
          return { clanTag, clanTagBadgeUrl, clanTaggedMembersCount, taggedMembersList };
        })(),
      ]);

      // Build profile lookup map
      const profileMap = new Map(allProfiles.map(p => [p.userId, p]));

      // Jointure memberDailyStat (fenêtré) x memberProfile (identité, isBot).
      //
      // Un userId présent dans memberDailyStat mais SANS memberProfile n'est pas
      // un humain par défaut : c'est un inconnu. Le déclarer humain (`?? false`)
      // le faisait entrer dans le classement.
      //
      // Le vecteur a été fermé à la source depuis : le `VoiceStateUpdate`
      // d'`advancedLogs.ts` incrémentait les minutes vocales sans regarder
      // `member.user.bot`, et ces écritures ont été retirées — le bus est
      // désormais la seule source, et il filtre au **publieur**
      // (`eventBusBridge.ts` sort dès `newState.member?.user.bot`), pas à
      // l'abonné : c'est pourquoi `analytics.module.ts` n'a pas de garde sur
      // `voice:*`, aucun événement vocal de bot n'y arrivant.
      //
      // Le filtre reste nécessaire pour autant : les lignes écrites avant ce
      // nettoyage demeurent en base, et le cas déborde les bots — un membre
      // actif dont `memberScraperService` n'a jamais créé le profil est lui
      // aussi un `userId` sans `memberProfile`.
      //
      // L'ancien code lisait memberProfile directement : un userId sans profil
      // ne pouvait pas apparaître. On conserve cette garantie en écartant les
      // profils absents, au lieu de supposer leur nature.
      const topMessageMembers = topMessageStatsRaw
        .filter(s => profileMap.has(s.userId))
        .map(s => {
          const p = profileMap.get(s.userId) as { displayName?: string | null; username?: string | null; globalName?: string | null; avatarUrl?: string | null; isBot?: boolean; lastMessageAt?: Date | null } | undefined;
          return {
            userId: s.userId,
            displayName: p?.displayName ?? null,
            username: p?.username ?? null,
            globalName: p?.globalName ?? null,
            avatarUrl: p?.avatarUrl ?? null,
            messageCount: s._sum.messagesCount ?? 0,
            lastMessageAt: p?.lastMessageAt ?? null,
            isBot: p?.isBot ?? false,
          };
        })
        .filter(m => !m.isBot && m.messageCount > 0)
        .slice(0, 100);

      const topVoiceMembers = topVoiceStatsRaw
        .filter(s => profileMap.has(s.userId))
        .map(s => {
          const p = profileMap.get(s.userId) as { displayName?: string | null; username?: string | null; globalName?: string | null; avatarUrl?: string | null; isBot?: boolean; voiceSessionCount?: number } | undefined;
          return {
            userId: s.userId,
            displayName: p?.displayName ?? null,
            username: p?.username ?? null,
            globalName: p?.globalName ?? null,
            avatarUrl: p?.avatarUrl ?? null,
            voiceTimeSeconds: (s._sum.voiceMinutes ?? 0) * 60,
            voiceSessionCount: p?.voiceSessionCount ?? 0,
            isBot: p?.isBot ?? false,
          };
        })
        .filter(m => !m.isBot && m.voiceTimeSeconds > 0)
        .slice(0, 100);

      const topChannels = channelStats.map(ch => {
        const discordChannel = discordGuild?.channels.cache.get(ch.channelId);
        return {
          channelId: ch.channelId,
          channelName: discordChannel?.name ?? `canal-${ch.channelId.slice(-4)}`,
          messagesCount: ch._sum.messagesCount ?? 0,
        };
      });

      const topVoiceChannels = voiceChannelStats.map(ch => {
        const discordChannel = discordGuild?.channels.cache.get(ch.channelId);
        return {
          channelId: ch.channelId,
          channelName: discordChannel?.name ?? `vocal-${ch.channelId.slice(-4)}`,
          voiceMinutes: ch._sum.voiceMinutes ?? 0,
        };
      });

      const sanctionsByType = {
        WARN: sanctions.filter(s => s.type === 'WARN').length,
        KICK: sanctions.filter(s => s.type === 'KICK').length,
        TIMEOUT: sanctions.filter(s => s.type === 'TIMEOUT').length,
        TEMP_BAN: sanctions.filter(s => s.type === 'TEMP_BAN').length,
        BAN: sanctions.filter(s => s.type === 'BAN').length,
      };

      const topModerators = [...modCounts.entries()]
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 10)
        .map(([userId, data]) => ({
          userId,
          moderatorTag: data.tag,
          count: data.count,
          avatarUrl: profileMap.get(userId)?.avatarUrl ?? null,
        }));

      const mostSanctioned = [...targetCounts.entries()]
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 10)
        .map(([userId, data]) => ({
          userId,
          tag: data.tag,
          count: data.count,
          avatarUrl: profileMap.get(userId)?.avatarUrl ?? null,
        }));

      const recentSanctions = recentSanctionsList.map(s => ({
        id: s.id,
        type: s.type,
        targetUserId: s.targetUserId,
        targetTag: s.targetTag ?? 'Inconnu',
        targetAvatarUrl: profileMap.get(s.targetUserId)?.avatarUrl ?? null,
        moderatorUserId: s.moderatorUserId,
        moderatorTag: s.moderatorTag ?? 'Inconnu',
        moderatorAvatarUrl: profileMap.get(s.moderatorUserId)?.avatarUrl ?? null,
        reason: s.reason,
        createdAt: s.createdAt.toISOString(),
      }));

      const topInviters = DBInvites.map(inv => {
        const p = inv.inviterId ? profileMap.get(inv.inviterId) : null;
        return {
          inviterId: inv.inviterId,
          tag: p?.displayName ?? p?.username ?? 'Inconnu',
          count: inv._count,
        };
      });

      const staffAgg = new Map<string, { messages: number; voiceMinutes: number; name: string; grade: string; avatarUrl: string | null }>();
      for (const a of staffActivities) {
        // Lignes orphelines (membre staff supprimé) : la relation arrive à null malgré le schéma.
        if (!a.staffMember) continue;
        const key = a.staffUserId;
        const existing = staffAgg.get(key) ?? { messages: 0, voiceMinutes: 0, name: a.staffMember.displayName ?? a.staffMember.username ?? 'Inconnu', grade: a.staffMember.grade, avatarUrl: a.staffMember.avatarUrl };
        existing.messages += a.messageCount;
        existing.voiceMinutes += a.voiceMinutes;
        staffAgg.set(key, existing);
      }
      const staffLeaderboard = [...staffAgg.entries()]
        // `userId`, comme les autres listes de la page : la fiche membre l'attend.
        .map(([id, data]) => ({ userId: id, ...data, score: data.messages + data.voiceMinutes * 2 }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 15);

      const avgMeetingAttendance = meetings.length > 0
        ? Math.round(meetings.reduce((sum, m) => sum + m.presences.length, 0) / meetings.length * 10) / 10
        : 0;

      const recruitmentPipeline = candidatures.map(c => ({ status: c.status, count: c._count }));

      // Le regroupement et le tri viennent de Postgres ; il reste à attacher
      // le nom et la couleur, que seul le cache Discord connaît.
      const roleDistribution = memberProfiles
        .map(({ roleId, count }) => {
          const discordRole = discordGuild?.roles.cache.get(roleId);
          return {
            roleId,
            roleName: discordRole?.name ?? `Rôle ${roleId.slice(-4)}`,
            color: discordRole?.hexColor ?? '#99AAB5',
            count: Number(count),
          };
        })
        .filter(r => r.roleName !== '@everyone')
        .slice(0, 20);

      const retentionRate = joinedInRange > 0 ? Math.round((stayedInRange / joinedInRange) * 100) : 0;
      const avgTenureDays = avgTenureResult;

      const { totalMembers, onlineNow, idleNow, dndNow, voiceNow, botsCount } = await resolveLiveGuildCounts(
        discordGuild,
        discordGuild
          ? async () => {
              try {
                const fetchedGuild = await client.guilds.fetch({ guild: guildId, withCounts: true, force: true });
                return fetchedGuild.approximatePresenceCount;
              } catch (e) {
                logger.debug('Analytics', `Failed to fetch approximate counts for ${guildId}: ${String(e)}`);
                return null;
              }
            }
          : undefined
      );

      // ── Join/Leave detail for daily trends ──
      let dailyJoinsLeaves: Array<{ dateKey: string; joins: unknown[]; leaves: unknown[]; invites: unknown[] }> = [];
      if (!useWeeklyAggregation) {
        const [allJoins, allLeaves, allInviteJoins] = await Promise.all([
          prismaRead.memberProfile.findMany({
            where: { guildId, isBot: false, guildJoinedAt: { gte: startDate, lte: endDate } },
            select: { userId: true, displayName: true, username: true, globalName: true, avatarUrl: true, guildJoinedAt: true },
            take: 2000,
          }),
          prismaRead.memberProfile.findMany({
            where: { guildId, isBot: false, guildLeftAt: { gte: startDate, lte: endDate } },
            select: { userId: true, displayName: true, username: true, globalName: true, avatarUrl: true, guildLeftAt: true },
            take: 2000,
          }),
          prismaRead.memberInvite.findMany({
            where: { guildId, joinedAt: { gte: startDate, lte: endDate } },
            select: { userId: true, inviteCode: true, inviterId: true, inviterTag: true, joinedAt: true, leftAt: true },
            take: 2000,
          }),
        ]);

        const joinsMap = new Map<string, unknown[]>();
        for (const j of allJoins) {
          if (!j.guildJoinedAt) continue;
          const d = j.guildJoinedAt;
          const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
          if (!joinsMap.has(key)) joinsMap.set(key, []);
          joinsMap.get(key)!.push({ userId: j.userId, name: j.displayName ?? j.globalName ?? j.username ?? 'Inconnu', avatarUrl: j.avatarUrl, joinedAt: j.guildJoinedAt?.toISOString() });
        }
        const leavesMap = new Map<string, unknown[]>();
        for (const l of allLeaves) {
          if (!l.guildLeftAt) continue;
          const d = l.guildLeftAt;
          const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
          if (!leavesMap.has(key)) leavesMap.set(key, []);
          leavesMap.get(key)!.push({ userId: l.userId, name: l.displayName ?? l.globalName ?? l.username ?? 'Inconnu', avatarUrl: l.avatarUrl, leftAt: l.guildLeftAt?.toISOString() });
        }
        const invitesMap = new Map<string, unknown[]>();
        for (const i of allInviteJoins) {
          if (!i.joinedAt) continue;
          const d = i.joinedAt as Date;
          const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
          if (!invitesMap.has(key)) invitesMap.set(key, []);
          invitesMap.get(key)!.push({ userId: i.userId, inviteCode: i.inviteCode, inviterId: i.inviterId, inviterTag: i.inviterTag, joinedAt: (i.joinedAt as Date)?.toISOString(), leftAt: (i.leftAt as Date | null)?.toISOString() ?? null });
        }

        dailyJoinsLeaves = dailyStats.map((d) => ({
          dateKey: d.dateKey,
          joins: joinsMap.get(d.dateKey.split(' ')[0]) ?? [],
          leaves: leavesMap.get(d.dateKey.split(' ')[0]) ?? [],
          invites: invitesMap.get(d.dateKey.split(' ')[0]) ?? [],
        }));
      } else {
        dailyJoinsLeaves = dailyStats.map((d) => ({ dateKey: d.dateKey, joins: [], leaves: [], invites: [] }));
      }

      const totalMessages = dailyStats.reduce((sum, d) => sum + d.messagesCount, 0);
      const totalVoiceMinutes = dailyStats.reduce((sum, d) => sum + d.voiceMinutes, 0);
      const totalJoins = dailyStats.reduce((sum, d) => sum + d.membersJoined, 0);
      const totalLeaves = dailyStats.reduce((sum, d) => sum + d.membersLeft, 0);

      const halfPeriod = Math.floor(periodDays / 2);
      const midDate = new Date(endDate);
      midDate.setDate(midDate.getDate() - halfPeriod);
      const midDateKey = `${midDate.getFullYear()}-${String(midDate.getMonth() + 1).padStart(2, '0')}-${String(midDate.getDate()).padStart(2, '0')}`;
      const recentStats = dailyStats.filter((d) => d.dateKey >= midDateKey);
      const olderStats = dailyStats.filter((d) => d.dateKey < midDateKey);
      const recentMessages = recentStats.reduce((s, d) => s + d.messagesCount, 0);
      const olderMessages = olderStats.reduce((s, d) => s + d.messagesCount, 0);
      const messagesTrend = olderMessages > 0 ? Math.round((recentMessages - olderMessages) / olderMessages * 100) : 0;

      const { clanTag, clanTagBadgeUrl, clanTaggedMembersCount, taggedMembersList } = clanData;

      const analyticsPayload = {
        period: periodDays,
        // Fuseau dans lequel les libelles horaires ont ete calcules : le
        // dashboard l'affiche, pour qu'un pic annonce a 14h ne laisse aucun
        // doute sur l'horloge qui le mesure.
        timezone: viewTimezone,
        clanTag,
        clanTagBadgeUrl,
        clanTaggedMembersCount,
        live: {
          totalMembers,
          onlineMembers: onlineNow,
          idleMembers: idleNow,
          dndMembers: dndNow,
          offlineMembers: totalMembers - onlineNow - idleNow - dndNow - botsCount,
          voiceConnected: voiceNow,
          botsCount,
          humansCount: totalMembers - botsCount,
        },
        totals: {
          messages: totalMessages,
          voiceMinutes: totalVoiceMinutes,
          joins: totalJoins,
          leaves: totalLeaves,
          netGrowth: totalJoins - totalLeaves,
          activeDays: dailyStats.length,
          sanctions: sanctions.length,
          warns: sanctionsByType.WARN,
          kicks: sanctionsByType.KICK,
          bans: sanctionsByType.BAN + sanctionsByType.TEMP_BAN,
          timeouts: sanctionsByType.TIMEOUT,
          retentionRate,
          activeAbsences,
          totalStaff,
          inactiveMembers,
          avgTenureDays,
          avgMeetingAttendance,
          messagesTrend,
        },
        summary: {
          totalMessages,
          totalVoiceMinutes,
          totalJoins,
          totalLeaves,
          messagesTrend,
        },
        dailyTrend: dailyStats.map((d) => {
          const datePart = d.dateKey.split(' ')[0];
          const trendDate = new Date(datePart + 'T23:59:59.999Z');
          const count = clanTag
            ? taggedMembersList.filter((m) => m.joinedAt && m.joinedAt <= trendDate).length
            : 0;
          const dayData = dailyJoinsLeaves.find(jl => jl.dateKey === d.dateKey);
          return {
            dateKey: d.dateKey,
            messages: d.messagesCount,
            voiceMinutes: d.voiceMinutes,
            voiceSessions: d.voiceSessionsCount,
            membersJoined: d.membersJoined,
            membersLeft: d.membersLeft,
            totalMembers: d.totalMembers,
            onlineMembers: d.onlineMembers,
            peakOnline: d.peakOnline,
            peakVoice: d.peakVoice,
            sanctions: d.sanctionsCount,
            taggedMembersCount: count,
            memberJoins: dayData?.joins || [],
            memberLeaves: dayData?.leaves || [],
            invites: dayData?.invites || [],
          };
        }),
        topChannels,
        topVoiceChannels,
        topMessageMembers: topMessageMembers.map(m => ({
          userId: m.userId,
          name: m.displayName ?? m.globalName ?? m.username ?? 'Inconnu',
          avatarUrl: m.avatarUrl,
          messageCount: m.messageCount,
          lastMessageAt: m.lastMessageAt?.toISOString() ?? null,
        })),
        topVoiceMembers: topVoiceMembers.map(m => ({
          userId: m.userId,
          name: m.displayName ?? m.globalName ?? m.username ?? 'Inconnu',
          avatarUrl: m.avatarUrl,
          voiceTimeSeconds: m.voiceTimeSeconds,
          voiceSessionCount: m.voiceSessionCount,
        })),
        topInviters,
        topModerators,
        topSanctionedMembers: mostSanctioned.map(s => ({
          userId: s.userId,
          targetUserId: s.userId,
          targetTag: s.tag,
          count: s.count,
          avatarUrl: s.avatarUrl,
        })),
        recentSanctions,
        moderation: {
          totals: {
            warns: sanctionsByType.WARN,
            kicks: sanctionsByType.KICK,
            bans: sanctionsByType.BAN + sanctionsByType.TEMP_BAN,
            timeouts: sanctionsByType.TIMEOUT,
          },
          topModerators: topModerators,
          topSanctionedMembers: mostSanctioned.map(s => ({
            userId: s.userId,
            targetUserId: s.userId,
            targetTag: s.tag,
            count: s.count,
            avatarUrl: s.avatarUrl,
          })),
          recentSanctions,
          activeSanctions,
        },
        staff: {
          leaderboard: staffLeaderboard,
          activeAbsences,
          totalStaff,
          meetings: meetings.length,
          avgMeetingAttendance,
        },
        recruitmentPipeline,
        roleDistribution,
        commandUsage,
        staffPerformance,
        recentJoins: recentJoinsList.map(m => ({
          userId: m.userId,
          name: m.displayName ?? m.globalName ?? m.username ?? 'Inconnu',
          avatarUrl: m.avatarUrl,
          date: m.guildJoinedAt?.toISOString(),
        })),
        recentLeaves: recentLeavesList.map(m => ({
          userId: m.userId,
          name: m.displayName ?? m.globalName ?? m.username ?? 'Inconnu',
          avatarUrl: m.avatarUrl,
          date: m.guildLeftAt?.toISOString(),
        })),
      };

      await cache.set(cacheKey, analyticsPayload, 30);
      return send(c, analyticsPayload);
    } catch (err) {
      logger.error('AnalyticsAPI', 'Error computing analytics:', err);
      return fail(c, err, 'Erreur lors du calcul des analytics', 'AnalyticsAPI');
    }
  });

  return router;
}

