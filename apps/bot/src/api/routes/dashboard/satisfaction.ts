import { Hono } from 'hono';
import type { Client } from 'discord.js';
import { logger } from '../../../utils/logger.js';
import { getSatisfactionDashboardData, getSatisfactionReviews, getSatisfactionTrend, getStaffSatisfactionReviews, type SatisfactionReviewSort } from '../../../services/features/ticketSatisfactionService.js';
import { fail, guildRoute, send } from '../../hono/dashboard/kit.js';

export function createSatisfactionRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/satisfaction';

  router.get(base, ...guildRoute(client), async (c) => {
    try {
      return send(c, await getSatisfactionDashboardData(c.req.param('guildId'), client));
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
      return send(c, data);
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
      return send(c, data);
    } catch (err) {
      logger.error('SatisfactionAPI', 'Error fetching satisfaction reviews:', err);
      return fail(c, err, 'Erreur lors de la récupération des avis', 'SatisfactionAPI');
    }
  });

  return router;
}
