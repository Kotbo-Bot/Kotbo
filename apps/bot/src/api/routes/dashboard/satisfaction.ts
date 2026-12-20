import { Hono, type Context } from 'hono';
import type { Client } from 'discord.js';
import { logger } from '../../../utils/logger.js';
import { deleteSatisfactionReview, requestSatisfactionReviewDeletion, getSatisfactionDashboardData, getSatisfactionLogConfig, getSatisfactionReviews, getSatisfactionTrend, getStaffSatisfactionReviews, type SatisfactionReviewSort } from '../../../services/features/ticketSatisfactionService.js';
import { fail, guildRoute, send } from '../../hono/dashboard/kit.js';
import { getCachedFeatureAccess } from './featureGate.js';

// Retire l'auteur (`user` + `userId`) de chaque avis dans une réponse.
function stripAuthors(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripAuthors);
  if (!value || typeof value !== 'object') return value;
  const obj = value as Record<string, unknown>;
  const hide = 'user' in obj && 'userId' in obj;
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, hide && (k === 'user' || k === 'userId') ? null : stripAuthors(v)]));
}

export function createSatisfactionRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/satisfaction';

  // Lecteur du salon des avis sans la section Tickets : il voit ce que le salon
  // montre, donc pas l'auteur quand « Masquer l'auteur » est coché.
  const sendReviews = async (c: Context, data: unknown) => {
    const guildId = c.req.param('guildId')!;
    const access = c.var.effectiveAccess;
    if (!access.canManageSettings) {
      const features = await getCachedFeatureAccess(client, guildId, access, c.var.dashboardUser.userId);
      if (features.tickets?.canView === false && (await getSatisfactionLogConfig(guildId)).anonymous) {
        return send(c, stripAuthors(data));
      }
    }
    return send(c, data);
  };

  router.get(base, ...guildRoute(client), async (c) => {
    try {
      return await sendReviews(c, await getSatisfactionDashboardData(c.req.param('guildId'), client));
    } catch (err) {
      logger.error('SatisfactionAPI', 'Error fetching satisfaction data:', err);
      return fail(c, err, 'Erreur lors de la récupération des données', 'SatisfactionAPI');
    }
  });

  router.get(`${base}/staff/:staffId/reviews`, ...guildRoute(client), async (c) => {
    const staffId = c.req.param('staffId');
    if (!/^\d{5,25}$/.test(staffId)) return send(c, { error: 'Identifiant staff invalide' }, 400);
    try {
      const data = await getStaffSatisfactionReviews(
        c.req.param('guildId'),
        staffId,
        {
          limit: Number(c.req.query('limit') ?? 20),
          offset: Number(c.req.query('offset') ?? 0),
          commentsOnly: c.req.query('commentsOnly') === 'true',
        },
        client,
      );
      return await sendReviews(c, data);
    } catch (err) {
      logger.error('SatisfactionAPI', 'Error fetching staff reviews:', err);
      return fail(c, err, 'Erreur lors de la récupération des avis', 'SatisfactionAPI');
    }
  });

  router.get(`${base}/trend`, ...guildRoute(client), async (c) => {
    try {
      return send(c, await getSatisfactionTrend(c.req.param('guildId'), Number(c.req.query('days') ?? 30)));
    } catch (err) {
      logger.error('SatisfactionAPI', 'Error fetching satisfaction trend:', err);
      return fail(c, err, 'Erreur lors de la récupération de la tendance', 'SatisfactionAPI');
    }
  });

  router.get(`${base}/reviews`, ...guildRoute(client), async (c) => {
    const staffId = c.req.query('staffId');
    if (staffId && !/^\d{5,25}$/.test(staffId)) return send(c, { error: 'Identifiant staff invalide' }, 400);
    const sort = c.req.query('sort');
    try {
      const data = await getSatisfactionReviews(
        c.req.param('guildId'),
        {
          limit: Number(c.req.query('limit') ?? 20),
          offset: Number(c.req.query('offset') ?? 0),
          days: c.req.query('days') ? Number(c.req.query('days')) : undefined,
          rating: c.req.query('rating') ? Number(c.req.query('rating')) : undefined,
          staffId,
          commentsOnly: c.req.query('commentsOnly') === 'true',
          q: c.req.query('q') ?? undefined,
          sort: (['newest', 'oldest', 'rating_desc', 'rating_asc'] as const).includes(sort as SatisfactionReviewSort) ? (sort as SatisfactionReviewSort) : 'newest',
        },
        client,
      );
      return await sendReviews(c, data);
    } catch (err) {
      logger.error('SatisfactionAPI', 'Error fetching satisfaction reviews:', err);
      return fail(c, err, 'Erreur lors de la récupération des avis', 'SatisfactionAPI');
    }
  });

  // Suppression : le répartiteur exige « Supprimer » sur Tickets (admin par défaut).
  router.delete(`${base}/:id`, ...guildRoute(client), async (c) => {
    try {
      const ok = await deleteSatisfactionReview(client, c.req.param('guildId')!, c.req.param('id')!);
      return ok ? send(c, { success: true }) : send(c, { error: 'Avis introuvable' }, 404);
    } catch (err) {
      logger.error('SatisfactionAPI', 'Error deleting review:', err);
      return fail(c, err, "Erreur lors de la suppression de l'avis", 'SatisfactionAPI');
    }
  });

  // Sans le droit de supprimer : demande aux administrateurs. Réservée à qui voit les avis.
  router.post(`${base}/:id/delete-request`, ...guildRoute(client), async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const access = c.var.effectiveAccess;
      if (!access.canManageSettings) {
        const features = await getCachedFeatureAccess(client, guildId, access, c.var.dashboardUser.userId);
        if (!features.tickets?.canView && !features.ticket_reviews?.canView) return send(c, { error: 'Accès refusé' }, 403);
      }
      const ok = await requestSatisfactionReviewDeletion(client, guildId, c.req.param('id')!, c.var.dashboardUser.userId);
      return ok ? send(c, { success: true }) : send(c, { error: 'Avis introuvable' }, 404);
    } catch (err) {
      logger.error('SatisfactionAPI', 'Error requesting review deletion:', err);
      return fail(c, err, 'Erreur lors de la demande', 'SatisfactionAPI');
    }
  });

  return router;
}
