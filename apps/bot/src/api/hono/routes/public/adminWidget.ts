import { Hono } from 'hono';
import type { Client } from 'discord.js';
import { getWidgetSummary, verifyWidgetKey } from '../../../../services/system/adminWidgetService.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { logger } from '../../../../utils/logger.js';

const limiter = new Map<string, number[]>();

/**
 * GET /api/public/admin-widget : chiffres de la flotte pour le widget de l'admin.
 *
 * Clé dans l'en-tête `Authorization: Bearer kbw_…` uniquement, jamais dans l'URL
 * (elle finirait dans les journaux du proxy). La limite par IP compte aussi les
 * clés fausses, ce qui borne les essais.
 */
export function createPublicAdminWidgetRouter(client: Client) {
  const router = new Hono();

  router.get('/api/public/admin-widget', rateLimit(limiter, 30, 60_000), async (c) => {
    const key = c.req.header('authorization')?.match(/^Bearer\s+(kbw_[a-f0-9]{64})$/)?.[1];
    if (!key || !(await verifyWidgetKey(key))) return c.json({ error: 'Clé invalide' }, 401);

    try {
      c.header('Cache-Control', 'no-store');
      return c.json(await getWidgetSummary(client));
    } catch (err) {
      logger.error('AdminWidget', 'Lecture des chiffres impossible:', err);
      return c.json({ error: 'Erreur interne' }, 500);
    }
  });

  return router;
}
