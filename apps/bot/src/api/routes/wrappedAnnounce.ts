/**
 * Réglage par serveur de l'annonce du Wrapped, pour les administrateurs du serveur :
 *
 *   GET /api/user/wrapped/guilds/:guildId/announce   { settings, announced }
 *   PUT /api/user/wrapped/guilds/:guildId/announce   { enabled?, channelId? }  (channelId null = salon par défaut)
 */
import { Hono, type Context } from 'hono';
import type { Client } from 'discord.js';
import { checkRateLimit, getGuildName, pushAudit, resolveDashboardAccess } from '../shared.js';
import { auditUserOf, dashboardAuth, fail, readBody, send } from '../hono/dashboard/kit.js';
import { WrappedError } from '../../services/wrapped/wrappedContext.js';
import { assertGuildId } from '../../services/wrapped/wrappedReads.js';
import { describeChannels, prismaStore, type AnnounceSettings } from '../../services/wrapped/share/wrappedAnnounce.js';
import { logger } from '../../utils/logger.js';

const LOG = 'WrappedAnnounceAPI';
const limiter = new Map<string, number[]>();
const DISCORD_ID = /^\d{17,20}$/;

function failure(c: Context, err: unknown, fallback: string): Response {
  return err instanceof WrappedError ? send(c, { error: err.message }, err.status) : fail(c, err, fallback, LOG);
}

export function createWrappedAnnounceRouter(client: Client) {
  const router = new Hono();
  const path = '/api/user/wrapped/guilds/:guildId/announce';

  async function adminOf(c: Context, guildId: string) {
    assertGuildId(guildId);
    const access = await resolveDashboardAccess(client, guildId, c.var.dashboardUser.userId);
    if (!access.canManageSettings) throw new WrappedError(403, 'Réservé aux administrateurs du serveur.');
  }

  router.get(path, dashboardAuth, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      await adminOf(c, guildId);
      const [settings, finished] = await Promise.all([prismaStore.settings(guildId), prismaStore.finished()]);
      return send(c, { settings, announced: finished.has(guildId) });
    } catch (err) {
      return failure(c, err, "Impossible de charger le réglage de l'annonce.");
    }
  });

  router.put(path, dashboardAuth, async (c) => {
    const { userId } = c.var.dashboardUser;
    if (!checkRateLimit(limiter, userId, 20, 60_000)) return send(c, { error: 'Trop de requêtes. Réessaie dans un instant.' }, 429);
    const guildId = c.req.param('guildId');
    try {
      await adminOf(c, guildId);
      const body = await readBody<{ enabled?: unknown; channelId?: unknown }>(c);
      const current = await prismaStore.settings(guildId);
      const next: AnnounceSettings = { ...current };
      if (body?.enabled !== undefined) {
        if (typeof body.enabled !== 'boolean') throw new WrappedError(400, 'Valeur invalide.');
        next.enabled = body.enabled;
      }
      if (body?.channelId !== undefined) {
        if (body.channelId === null) next.channelId = null;
        else {
          const id = typeof body.channelId === 'string' && DISCORD_ID.test(body.channelId) ? body.channelId : null;
          const guild = client.guilds.cache.get(guildId);
          // Le bot doit pouvoir y écrire : on ne stocke pas un salon qui échouerait le jour J.
          if (!id || !guild || !describeChannels(guild).some((ch) => ch.id === id && ch.canSend)) throw new WrappedError(400, 'Kotbo ne peut pas écrire dans ce salon.');
          next.channelId = id;
        }
      }
      await prismaStore.saveSettings(guildId, next);
      await pushAudit(guildId, {
        user: auditUserOf(c), action: next.enabled ? 'Annonce du Wrapped réglée' : 'Annonce du Wrapped désactivée',
        context: getGuildName(client, guildId), module: 'Wrapped', eventType: 'Settings', details: '', channelId: next.channelId,
      }).catch((err) => logger.warn(LOG, 'Journal non écrit :', err));
      return send(c, { settings: next });
    } catch (err) {
      return failure(c, err, "Impossible d'enregistrer le réglage de l'annonce.");
    }
  });

  return router;
}
