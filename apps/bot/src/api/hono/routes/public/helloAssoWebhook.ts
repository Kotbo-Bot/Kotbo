/**
 * Notifications HelloAsso. L'URL fait foi : son jeton désigne le serveur, et la
 * commande annoncée est relue par l'API avant tout effet.
 */
import { Hono } from 'hono';
import type { Client } from 'discord.js';
import { handleNotification } from '../../../../services/integrations/helloAssoService.js';
import { logger } from '../../../../utils/logger.js';

const TOKEN = /^[a-f0-9]{48}$/;
const PER_MINUTE = 120;
const hits = new Map<string, number[]>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  if (hits.size > 10_000) hits.clear();
  hits.set(key, recent);
  return recent.length > PER_MINUTE;
}

export function createHelloAssoWebhookRouter(client: Client) {
  const router = new Hono();

  router.post('/api/helloasso/webhook/:token', async (c) => {
    const token = c.req.param('token') ?? '';
    if (!TOKEN.test(token)) return c.json({ error: 'Introuvable' }, 404);
    if (rateLimited(token)) return c.json({ error: 'Trop de requêtes' }, 429);
    const body: unknown = await c.req.json().catch(() => null);
    try {
      const outcome = await handleNotification(client, token, body);
      if (outcome === 'missing') return c.json({ error: 'Introuvable' }, 404);
      return c.json({ ok: true });
    } catch (err) {
      // Notification perdue : /adhesion relit alors la commande à la demande.
      logger.warn('HelloAsso', 'Notification non traitée :', err);
      return c.json({ error: 'Erreur' }, 500);
    }
  });

  return router;
}
