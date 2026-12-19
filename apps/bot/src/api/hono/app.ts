import { OpenAPIHono } from '@hono/zod-openapi';
import { swaggerUI } from '@hono/swagger-ui';
import { HTTPException } from 'hono/http-exception';
import { compress } from 'hono/compress';
import type { Client } from 'discord.js';
import { dashboardCors } from './middleware/cors.js';
import { labelHiddenChannels } from './middleware/hiddenChannels.js';
import { createHealthRouter } from './routes/health.js';
import { configRouter } from './routes/config.js';
import { eventBusRouter } from './routes/eventBus.js';
import { authRouter } from './routes/auth.js';
import { createPublicProfileRouter } from './routes/public/profile.js';
import { createPublicInviteRouter } from './routes/public/invite.js';
import { createPublicStatsRouter } from './routes/public/stats.js';
import { createPublicFunnelRouter } from './routes/public/funnel.js';
import { createPublicWidgetDataRouter } from './routes/public/widgetData.js';
import { createPublicEmbedWidgetsRouter } from './routes/public/embedWidgets.js';
import { createPublicTicketsRouter } from './routes/public/publicTickets.js';
import { createPublicShopRouter } from './routes/public/publicShop.js';
import { createPublicPlanningCalendarRouter } from './routes/public/planningCalendar.js';
import { createVerificationRouter } from './routes/verification.js';
import { createChangelogRouter } from './routes/public/changelog.js';
import { createPublicFeaturePagesRouter } from './routes/public/featurePages.js';
import { createOgRouter } from './routes/public/og.js';
import { createOgWrappedRouter } from './routes/public/ogWrapped.js';
import { createBillingRouter } from './routes/billing.js';
import { createSiteRenderRouter } from './routes/public/siteRender.js';
import { createSiteApiRouter } from './routes/public/siteApi.js';
import { createSiteAdminRouter } from './routes/siteAdmin.js';
import { createShopAdminRouter } from './routes/shopAdmin.js';
import { createActivityRolesRouter } from './routes/activityRoles.js';
import { createAdminSitesRouter } from './routes/adminSites.js';
import { logger } from '../../utils/logger.js';
import { createDashboardRouter } from './dashboard/index.js';
import { createAdminRouter } from '../routes/admin.js';
import { createUserRouter } from '../routes/user.js';
import { createWrappedRouter } from '../routes/wrapped.js';
import { createWrappedAnnounceRouter } from '../routes/wrappedAnnounce.js';
import { createWrappedDiscordRouter } from '../routes/wrappedDiscord.js';
import { createReportErrorRouter } from '../routes/error.js';
import { createReportFeedbackRouter } from '../routes/feedback.js';
import { createRestApiRouter } from '../mcp/restApi.js';
import { createTicketsRestRouter } from '../mcp/ticketsRestApi.js';
import { createMcpServerRouter } from '../mcp/mcpServer.js';
import { createPublicMiscRouter } from './routes/public/publicMisc.js';
import { createPublicCommunityRouter } from './routes/public/publicCommunity.js';
import { createPublicRpgClansRouter } from './routes/public/publicRpgClans.js';
import { createPublicFilesRouter } from './routes/public/publicFiles.js';
import { createPublicFormsRouter } from './routes/public/publicForms.js';
import { fail } from './dashboard/kit.js';
import { INSTANCE_BLOCKED_MESSAGE, instanceBlockReason, isInstanceBlocked, isPathAllowedWhileBlocked } from '../../services/system/instanceBlock.js';

/**
 * Crée et configure l'application Hono avec tous les middlewares et routes.
 * Le Client Discord est injecté pour les routes qui en ont besoin.
 */
export function createHonoApp(client: Client): OpenAPIHono {
  const app = new OpenAPIHono();

  // ---------------------------------------------------------------------------
  // Middlewares globaux
  // ---------------------------------------------------------------------------

  // CORS + headers de sécurité (toutes les routes)
  app.use('*', dashboardCors());

  // Logging des requêtes
  app.use('*', async (c, next) => {
    const start = Date.now();
    await next();
    if (c.res.status === 404) return;
    const ms = Date.now() - start;
    logger.info('HonoAPI', `${c.req.method} ${c.req.path} → ${c.res.status} (${ms}ms)`);
  });

  // Instance bloquée (sans bail ou bannie) : tout est fermé sauf la connexion et
  // ce qu'il faut au dashboard pour afficher le motif (voir instanceBlock.ts).
  // Un 403 et non un 503 : le dashboard lirait un 503 comme une panne.
  app.use('*', async (c, next) => {
    if (isInstanceBlocked() && !isPathAllowedWhileBlocked(c.req.path)) {
      return c.json({ error: INSTANCE_BLOCKED_MESSAGE, code: 'instance_blocked', reason: instanceBlockReason() }, 403);
    }
    await next();
  });

  // ---------------------------------------------------------------------------
  // Routes
  // ---------------------------------------------------------------------------

  // L'ancien pont gzipait les réponses > 1 Ko ; les pages publiques lourdes (clans, RPG) en dépendent.
  app.use('/api/public/*', compress());
  app.use('/api/admin/*', compress());
  app.use('/api/mcp/*', compress());
  app.use('/api/mcp-direct/*', compress());
  // Après la compression : il doit lire le corps en clair.
  app.use('/api/*', labelHiddenChannels);

  app.route('/', createHealthRouter(client));
  app.route('/', configRouter);
  app.route('/', eventBusRouter);
  app.route('/', authRouter);
  app.route('/', createPublicProfileRouter(client));
  app.route('/', createPublicInviteRouter());
  app.route('/', createPublicStatsRouter(client));
  app.route('/', createPublicFunnelRouter());
  app.route('/', createPublicWidgetDataRouter(client));
  app.route('/', createPublicEmbedWidgetsRouter(client));
  app.route('/', createPublicTicketsRouter(client));
  app.route('/', createPublicShopRouter(client));
  app.route('/', createPublicPlanningCalendarRouter(client));
  app.route('/', createVerificationRouter(client));
  app.route('/', createChangelogRouter());
  app.route('/', createPublicFeaturePagesRouter());
  // Avant le routeur OG : il prend les chemins /w/... que le proxy envoie sur /api/og/preview.
  app.route('/', createOgWrappedRouter(client));
  app.route('/', createOgRouter(client));
  app.route('/', createBillingRouter(client));
  // Sites communautaires : le rendu avant l'API, dont le préfixe /api/site/:siteId l'engloberait.
  app.route('/', createSiteRenderRouter(client));
  app.route('/', createSiteApiRouter(client));
  app.route('/', createSiteAdminRouter(client));
  app.route('/', createShopAdminRouter(client));
  app.route('/', createActivityRolesRouter(client));
  app.route('/', createAdminSitesRouter(client));
  // Console admin (/api/admin/*) : après les routeurs admin spécialisés, qui passent la main via next().
  app.route('/', createAdminRouter(client));
  app.route('/', createWrappedRouter(client));
  app.route('/', createWrappedAnnounceRouter(client));
  app.route('/', createWrappedDiscordRouter(client));
  app.route('/', createUserRouter(client));
  app.route('/', createReportErrorRouter(client));
  app.route('/', createReportFeedbackRouter(client));
  app.route('/', createTicketsRestRouter(client));
  app.route('/', createRestApiRouter(client));
  app.route('/', createMcpServerRouter(client));
  app.route('/', createPublicMiscRouter(client));
  app.route('/', createPublicCommunityRouter(client));
  app.route('/', createPublicRpgClansRouter(client));
  app.route('/', createPublicFilesRouter());
  app.route('/', createPublicFormsRouter(client));
  app.route('/', createDashboardRouter(client));

  // ---------------------------------------------------------------------------
  // OpenAPI / Swagger UI (uniquement en développement)
  // ---------------------------------------------------------------------------

  app.doc('/api/openapi.json', {
    openapi:  '3.1.0',
    info: {
      title:   'Kotbo Dashboard API',
      version: '1.0.0',
    },
  });

  if (process.env.NODE_ENV !== 'production') {
    app.get('/api/docs', swaggerUI({ url: '/api/openapi.json' }));
    logger.info('HonoAPI', 'Swagger UI disponible sur /api/docs');
  }

  // ---------------------------------------------------------------------------
  // Gestion d'erreurs globale
  // ---------------------------------------------------------------------------

  app.onError((err, c) => {
    // HTTPException : erreur intentionnelle avec status code
    if (err instanceof HTTPException) {
      return err.getResponse();
    }

    logger.error('HonoAPI', 'Erreur non gérée:', err);
    // Même réponse que l'ancien routeur : statut et texte selon la panne.
    return fail(c, err, 'Erreur interne du serveur', 'HonoAPI');
  });

  app.notFound((c) => {
    return c.json({ error: 'Route introuvable' }, 404);
  });

  return app;
}

/**
 * Type exporté pour le client Hono côté frontend (hono/client).
 * Permet un typage automatique des fetch depuis le dashboard Svelte.
 */
export type AppType = ReturnType<typeof createHonoApp>;
