/**
 * Routes du Kotbo Wrapped 2026.
 *
 * Connecté (`/api/user/wrapped/*`) : seul l'identifiant de session désigne le propriétaire d'un Wrapped membre,
 * aucun identifiant de membre ne vient de l'URL. Public (`/api/public/wrapped/*`) : jeton de partage, ou
 * version publique du Wrapped serveur activée par un admin. Le verrou `WRAPPED_PUBLIC_FROM` s'applique partout.
 */
import { Hono, type Context } from 'hono';
import type { Client } from 'discord.js';
import type { WrappedShareResponse, WrappedVisibilityBody } from '@kotbo/contracts';
import {
  checkRateLimit, getGuildName, pushAudit, resolveAdminAccess, resolveDashboardAccess,
} from '../shared.js';
import { auditUserOf, dashboardAuth, fail, readBody, send } from '../hono/dashboard/kit.js';
import { ipOf } from '../hono/routes/public/kit.js';
import { WrappedError } from '../../services/wrapped/wrappedContext.js';
import {
  readGlobalWrapped, readMemberWrapped, readPublicServer, readPublicShared, readServerWrapped, readStaffWrapped,
  assertGuildId, isGuildMember,
} from '../../services/wrapped/wrappedReads.js';
import { revokeMemberShare, setPublicEnabled, shareMemberWrapped, getOrComputeRow, getGuildSetting } from '../../services/wrapped/wrappedService.js';
import { publicationState } from '../../services/wrapped/wrappedPolicy.js';
import { readGlobalStatus, readGuildStatus } from '../../services/wrapped/wrappedStatus.js';
import { parseReactionBody, readReactions, setReaction } from '../../services/wrapped/wrappedReactions.js';
import { logger } from '../../utils/logger.js';

const LOG = 'WrappedAPI';
const readLimiter = new Map<string, number[]>();
const writeLimiter = new Map<string, number[]>();
const publicLimiter = new Map<string, number[]>();
const reactionLimiter = new Map<string, number[]>();

/** Une erreur écrite pour l'utilisateur garde son statut ; le reste passe par la réponse publique commune. */
function failure(c: Context, err: unknown, fallback: string): Response {
  if (err instanceof WrappedError) {
    const body: Record<string, unknown> = { error: err.message };
    if (err.status === 403 && err.message.startsWith('Le Wrapped ouvre')) body.code = 'wrapped_locked';
    return send(c, body, err.status);
  }
  return fail(c, err, fallback, LOG);
}

const tooMany = (c: Context) => send(c, { error: 'Trop de requêtes. Réessaie dans un instant.' }, 429);

export function createWrappedRouter(client: Client) {
  const router = new Hono();
  const user = '/api/user/wrapped';

  // Statut léger (bandeau, menu) : aucun calcul, contrairement à `/me`.
  router.get(`${user}/guilds/:guildId/status`, dashboardAuth, async (c) => {
    const { userId } = c.var.dashboardUser;
    if (!checkRateLimit(readLimiter, userId, 60, 60_000)) return tooMany(c);
    try {
      const isBotAdmin = await resolveAdminAccess(client, userId);
      return send(c, await readGuildStatus(client, { viewerId: userId, guildId: c.req.param('guildId'), isBotAdmin }));
    } catch (err) {
      return failure(c, err, 'Impossible de charger le statut du Wrapped.');
    }
  });

  router.get(`${user}/status`, dashboardAuth, async (c) => {
    const { userId } = c.var.dashboardUser;
    if (!checkRateLimit(readLimiter, userId, 60, 60_000)) return tooMany(c);
    try {
      const isBotAdmin = await resolveAdminAccess(client, userId);
      return send(c, await readGlobalStatus({ viewerId: userId, isBotAdmin }));
    } catch (err) {
      return failure(c, err, 'Impossible de charger le statut du Wrapped.');
    }
  });

  // Réactions emoji sur le Wrapped serveur : compteurs agrégés, jamais nominatifs.
  router.get(`${user}/guilds/:guildId/reactions`, dashboardAuth, async (c) => {
    const { userId } = c.var.dashboardUser;
    if (!checkRateLimit(readLimiter, userId, 60, 60_000)) return tooMany(c);
    try {
      const isBotAdmin = await resolveAdminAccess(client, userId);
      return send(c, await readReactions(client, { viewerId: userId, guildId: c.req.param('guildId'), isBotAdmin }));
    } catch (err) {
      return failure(c, err, 'Impossible de charger les réactions.');
    }
  });

  for (const method of ['put', 'delete'] as const) {
    router[method](`${user}/guilds/:guildId/reactions`, dashboardAuth, async (c) => {
      const { userId } = c.var.dashboardUser;
      if (!checkRateLimit(reactionLimiter, userId, 30, 60_000)) return tooMany(c);
      try {
        const body = parseReactionBody(await readBody(c));
        const isBotAdmin = await resolveAdminAccess(client, userId);
        return send(c, await setReaction(client, { viewerId: userId, guildId: c.req.param('guildId'), isBotAdmin, present: method === 'put', ...body }));
      } catch (err) {
        return failure(c, err, 'Impossible d’enregistrer ta réaction.');
      }
    });
  }

  // Mon Wrapped sur un serveur.
  router.get(`${user}/guilds/:guildId/me`, dashboardAuth, async (c) => {
    const { userId } = c.var.dashboardUser;
    if (!checkRateLimit(readLimiter, userId, 60, 60_000)) return tooMany(c);
    try {
      const isBotAdmin = await resolveAdminAccess(client, userId);
      return send(c, await readMemberWrapped(client, { viewerId: userId, guildId: c.req.param('guildId'), isBotAdmin }));
    } catch (err) {
      return failure(c, err, 'Impossible de charger ton Wrapped.');
    }
  });

  // Mon Wrapped global (tous mes serveurs).
  router.get(`${user}/global`, dashboardAuth, async (c) => {
    const { userId } = c.var.dashboardUser;
    if (!checkRateLimit(readLimiter, userId, 60, 60_000)) return tooMany(c);
    try {
      const isBotAdmin = await resolveAdminAccess(client, userId);
      return send(c, await readGlobalWrapped(client, { viewerId: userId, isBotAdmin }));
    } catch (err) {
      return failure(c, err, 'Impossible de charger ton Wrapped global.');
    }
  });

  // Wrapped du serveur : visible par ses membres.
  router.get(`${user}/guilds/:guildId/server`, dashboardAuth, async (c) => {
    const { userId } = c.var.dashboardUser;
    if (!checkRateLimit(readLimiter, userId, 60, 60_000)) return tooMany(c);
    const guildId = c.req.param('guildId');
    try {
      assertGuildId(guildId);
      const [isBotAdmin, access] = await Promise.all([resolveAdminAccess(client, userId), resolveDashboardAccess(client, guildId, userId)]);
      return send(c, await readServerWrapped(client, { viewerId: userId, guildId, isBotAdmin, canManageSettings: access.canManageSettings }));
    } catch (err) {
      return failure(c, err, 'Impossible de charger le Wrapped du serveur.');
    }
  });

  // Wrapped staff : bilan d'équipe + sa fiche (admin : toutes les fiches, accès journalisé).
  router.get(`${user}/guilds/:guildId/staff`, dashboardAuth, async (c) => {
    const viewer = c.var.dashboardUser;
    if (!checkRateLimit(readLimiter, viewer.userId, 60, 60_000)) return tooMany(c);
    const guildId = c.req.param('guildId');
    try {
      assertGuildId(guildId);
      const [isBotAdmin, access] = await Promise.all([resolveAdminAccess(client, viewer.userId), resolveDashboardAccess(client, guildId, viewer.userId)]);
      const response = await readStaffWrapped(client, { viewerId: viewer.userId, guildId, isBotAdmin, access });
      if (access.canManageSettings) {
        await pushAudit(guildId, {
          user: auditUserOf(c), action: 'Wrapped staff consulté (pilotage)', context: getGuildName(client, guildId),
          module: 'Wrapped', eventType: 'Settings', details: 'Toutes les fiches du staff ont été affichées.', channelId: null,
        }).catch((err) => logger.warn(LOG, 'Journal non écrit :', err));
      }
      return send(c, response);
    } catch (err) {
      return failure(c, err, 'Impossible de charger le Wrapped du staff.');
    }
  });

  // Partager mon Wrapped : crée un lien public révocable.
  router.post(`${user}/guilds/:guildId/me/share`, dashboardAuth, async (c) => {
    const { userId } = c.var.dashboardUser;
    if (!checkRateLimit(writeLimiter, userId, 20, 60_000)) return tooMany(c);
    const guildId = c.req.param('guildId');
    try {
      assertGuildId(guildId);
      const isBotAdmin = await resolveAdminAccess(client, userId);
      const setting = await getGuildSetting(guildId);
      if (!publicationState({ now: new Date(), isBotAdmin, lockOverride: setting.lockOverride }).open) throw new WrappedError(403, 'Le Wrapped n’est pas encore ouvert.');
      if (!(await isGuildMember(client, guildId, userId))) throw new WrappedError(404, 'Serveur introuvable.');
      await getOrComputeRow(client, 'member', guildId, userId);
      return send(c, { share: await shareMemberWrapped(guildId, userId) } satisfies WrappedShareResponse);
    } catch (err) {
      return failure(c, err, 'Impossible de partager ton Wrapped.');
    }
  });

  router.delete(`${user}/guilds/:guildId/me/share`, dashboardAuth, async (c) => {
    const { userId } = c.var.dashboardUser;
    if (!checkRateLimit(writeLimiter, userId, 20, 60_000)) return tooMany(c);
    try {
      assertGuildId(c.req.param('guildId'));
      return send(c, { share: await revokeMemberShare(c.req.param('guildId'), userId) } satisfies WrappedShareResponse);
    } catch (err) {
      return failure(c, err, 'Impossible de retirer le partage.');
    }
  });

  // Version publique du Wrapped serveur : réservée aux admins du serveur.
  router.put(`${user}/guilds/:guildId/visibility`, dashboardAuth, async (c) => {
    const { userId } = c.var.dashboardUser;
    if (!checkRateLimit(writeLimiter, userId, 20, 60_000)) return tooMany(c);
    const guildId = c.req.param('guildId');
    try {
      assertGuildId(guildId);
      const access = await resolveDashboardAccess(client, guildId, userId);
      if (!access.canManageSettings) throw new WrappedError(403, 'Réservé aux administrateurs du serveur.');
      const body = await readBody<Partial<WrappedVisibilityBody>>(c);
      if (typeof body?.publicEnabled !== 'boolean') throw new WrappedError(400, 'Valeur invalide.');
      await setPublicEnabled(guildId, body.publicEnabled);
      await pushAudit(guildId, {
        user: auditUserOf(c), action: body.publicEnabled ? 'Wrapped serveur rendu public' : 'Wrapped serveur repassé privé',
        context: getGuildName(client, guildId), module: 'Wrapped', eventType: 'Settings', details: '', channelId: null,
      }).catch((err) => logger.warn(LOG, 'Journal non écrit :', err));
      return send(c, { visibility: { publicEnabled: body.publicEnabled } });
    } catch (err) {
      return failure(c, err, 'Impossible de modifier la visibilité.');
    }
  });

  // --- Public, sans session.
  router.get('/api/public/wrapped/share/:token', async (c) => {
    if (!checkRateLimit(publicLimiter, ipOf(c), 60, 60_000)) return tooMany(c);
    try {
      c.header('Cache-Control', 'public, max-age=60');
      return send(c, await readPublicShared(c.req.param('token')));
    } catch (err) {
      c.header('Cache-Control', 'no-store');
      return failure(c, err, 'Impossible de charger ce Wrapped.');
    }
  });

  router.get('/api/public/wrapped/server/:guildId', async (c) => {
    if (!checkRateLimit(publicLimiter, ipOf(c), 60, 60_000)) return tooMany(c);
    try {
      c.header('Cache-Control', 'public, max-age=60');
      return send(c, await readPublicServer(client, c.req.param('guildId')));
    } catch (err) {
      c.header('Cache-Control', 'no-store');
      return failure(c, err, 'Impossible de charger ce Wrapped.');
    }
  });

  return router;
}
