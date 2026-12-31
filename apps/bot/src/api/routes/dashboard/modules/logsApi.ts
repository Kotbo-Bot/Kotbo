/**
 * Routes de la page Journaux (refonte) : activité agrégée, liste à curseur,
 * vues enregistrées et fiche de rôle. Préfixe : `/api/dashboard/guilds/:guildId/logs`.
 *
 * La garde `guildRoute` vérifie déjà l'accès au serveur ET la fonctionnalité
 * `logs` en lecture ; la source `staff` demande en plus la fonctionnalité
 * `activity`, comme l'état du dashboard.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Client } from 'discord.js';
import { isSensitiveLogAction, normalizeLogText, safeTimeZone, type LogMemberIdentity, type LogRoleCard, type LogSource } from '@kotbo/shared';
import prisma from '../../../../utils/db.js';
import { cache } from '../../../../utils/cache.js';
import { logger } from '../../../../utils/logger.js';
import { auditUserOf, fail, guildRoute, readBody, send } from '../../../hono/dashboard/kit.js';
import { getCachedFeatureAccess } from '../featureGate.js';
import { DANGEROUS_PERMISSIONS } from '../../../../services/moderation/dangerousPermissions.js';
import { getMemberIdentities } from '../../../../services/moderation/memberIdentityService.js';
import {
  computeLogActivity,
  listLogEntries,
  parseLogFilters,
  parseLogPeriod,
  parseLogSource,
  toLogEntry,
} from '../../../../services/logs/logsQueryService.js';
import {
  createView,
  deleteView,
  listViews,
  logSavedViewInputSchema,
  logSavedViewPatchSchema,
  readSharedView,
  updateView,
} from '../../../../services/logs/logsViewsService.js';

const SNOWFLAKE = /^\d{17,20}$/;
const ACTIVITY_CACHE_SECONDS = 30;

export function createLogsApiRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/logs';
  const gate = guildRoute(client);

  /** Lecture permise pour la source demandée (`staff` = fonctionnalité « activity »). */
  async function maySeeSource(c: Context, source: LogSource): Promise<boolean> {
    const access = c.var.effectiveAccess;
    if (access.canManageSettings) return true;
    const rights = await getCachedFeatureAccess(client, c.req.param('guildId')!, access, c.var.dashboardUser.userId);
    return rights[source === 'staff' ? 'activity' : 'logs']?.canView !== false;
  }

  /** Paramètres communs à `activity` et `entries`, ou une réponse d'erreur. */
  async function readQuery(c: Context) {
    const source = parseLogSource(c.req.query('source'));
    if (!source) return { error: send(c, { error: 'Source de journal inconnue' }, 400) };
    if (!(await maySeeSource(c, source))) {
      return { error: send(c, { error: 'Accès refusé. Votre rôle ne donne pas accès à cette section.' }, 403) };
    }
    return {
      source,
      filters: parseLogFilters((k) => c.req.queries(k), c.req.query('q')),
      period: parseLogPeriod(c.req.query('period'), c.req.query('from'), c.req.query('to')),
    };
  }

  router.get(`${base}/activity`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const q = await readQuery(c);
      if ('error' in q) return q.error;
      const timeZone = safeTimeZone(c.req.query('tz'));
      const key = `guild:${guildId}:logs-activity:${JSON.stringify([q.source, q.filters, q.period, timeZone])}`;
      // Les `custom` dont `to` vaut « maintenant » changent à chaque appel : on garde la clé telle quelle, le TTL court suffit.
      return send(c, await cache.wrap(key, ACTIVITY_CACHE_SECONDS, () => computeLogActivity({ guildId, ...q, timeZone })));
    } catch (err) {
      logger.error('LogsApi', 'Erreur activité des journaux :', err);
      return fail(c, err, "Erreur lors du calcul de l'activité des journaux", 'LogsApi');
    }
  });

  /** Liste du journal : période (`period`, `from`, `to`), filtres, curseur (`cursor`) et `limit` (1-100). */
  router.get(`${base}/entries`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const q = await readQuery(c);
      if ('error' in q) return q.error;
      const limit = Math.min(Math.max(parseInt(c.req.query('limit') ?? '', 10) || 50, 1), 100);
      return send(c, await listLogEntries({ guildId, ...q, cursor: c.req.query('cursor') || undefined, limit }));
    } catch (err) {
      logger.error('LogsApi', 'Erreur liste des journaux :', err);
      return fail(c, err, 'Erreur lors de la récupération des journaux', 'LogsApi');
    }
  });

  // ---- Vues enregistrées ---------------------------------------------------

  const actorOf = (c: Context) => ({
    userId: c.var.dashboardUser.userId,
    isAdmin: c.var.effectiveAccess.level === 'admin' || c.var.effectiveAccess.canManageSettings,
  });

  router.get(`${base}/views`, ...gate, async (c) => {
    try {
      return send(c, { views: await listViews(c.req.param('guildId')!, actorOf(c)) });
    } catch (err) {
      logger.error('LogsApi', 'Erreur liste des vues :', err);
      return fail(c, err, 'Erreur lors de la récupération des vues', 'LogsApi');
    }
  });

  router.get(`${base}/views/shared/:token`, ...gate, async (c) => {
    try {
      const view = await readSharedView(c.req.param('guildId')!, c.req.param('token')!);
      if (!view) return send(c, { error: 'Vue introuvable' }, 404);
      return send(c, { view });
    } catch (err) {
      logger.error('LogsApi', 'Erreur lecture vue partagée :', err);
      return fail(c, err, 'Erreur lors de la récupération de la vue', 'LogsApi');
    }
  });

  router.post(`${base}/views`, ...gate, async (c) => {
    try {
      const parsed = logSavedViewInputSchema.safeParse(await readBody(c));
      if (!parsed.success) return send(c, { error: 'Vue enregistrée invalide' }, 400);
      const view = await createView(c.req.param('guildId')!, { userId: c.var.dashboardUser.userId, name: auditUserOf(c) }, parsed.data);
      if (!view) return send(c, { error: '50 vues au plus par personne' }, 409);
      return send(c, { view }, 201);
    } catch (err) {
      logger.error('LogsApi', 'Erreur création de vue :', err);
      return fail(c, err, 'Erreur lors de la création de la vue', 'LogsApi');
    }
  });

  router.patch(`${base}/views/:id`, ...gate, async (c) => {
    try {
      const parsed = logSavedViewPatchSchema.safeParse(await readBody(c));
      if (!parsed.success) return send(c, { error: 'Vue enregistrée invalide' }, 400);
      const result = await updateView(c.req.param('guildId')!, c.req.param('id')!, actorOf(c), parsed.data);
      if ('error' in result) {
        return result.error === 'forbidden'
          ? send(c, { error: 'Seul le propriétaire ou un administrateur peut modifier cette vue' }, 403)
          : send(c, { error: 'Vue introuvable' }, 404);
      }
      return send(c, { view: result.view });
    } catch (err) {
      logger.error('LogsApi', 'Erreur modification de vue :', err);
      return fail(c, err, 'Erreur lors de la modification de la vue', 'LogsApi');
    }
  });

  router.delete(`${base}/views/:id`, ...gate, async (c) => {
    try {
      const result = await deleteView(c.req.param('guildId')!, c.req.param('id')!, actorOf(c));
      if (result === 'forbidden') return send(c, { error: 'Seul le propriétaire ou un administrateur peut modifier cette vue' }, 403);
      if (result === 'not_found') return send(c, { error: 'Vue introuvable' }, 404);
      return send(c, { ok: true });
    } catch (err) {
      logger.error('LogsApi', 'Erreur suppression de vue :', err);
      return fail(c, err, 'Erreur lors de la suppression de la vue', 'LogsApi');
    }
  });

  // ---- Fiche de rôle ------------------------------------------------------

  /** Fiche d'un rôle : droits lisibles, membres, 4 dernières entrées d'audit qui le citent. */
  router.get(`${base}/roles/:roleId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const roleId = c.req.param('roleId')!;
    try {
      if (!SNOWFLAKE.test(roleId)) return send(c, { error: 'Rôle introuvable' }, 404);
      if (!(await maySeeSource(c, 'discord')) && !(await maySeeSource(c, 'staff'))) {
        return send(c, { error: 'Accès refusé. Votre rôle ne donne pas accès à cette section.' }, 403);
      }
      const guild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
      const role = guild?.roles.cache.get(roleId);
      if (!guild || !role) return send(c, { error: 'Rôle introuvable' }, 404);

      const en = c.req.query('locale') === 'en';
      const recent = await prisma.dashboardAuditLog.findMany({
        where: { guildId, details: { contains: roleId } },
        orderBy: [{ dateIso: 'desc' }, { id: 'desc' }],
        take: 4,
      });
      const since = Date.now() - 7 * 86_400_000;
      const permissionText = recent
        .filter((row) => row.dateIso.getTime() >= since && isSensitiveLogAction(row))
        .map((row) => normalizeLogText(`${row.action} ${row.details}`))
        .join(' ');

      // shortcut: 1000 membres au plus (@everyone sur un gros serveur), paginer si la fiche doit aller au-delà.
      const memberIds = [...role.members.keys()].slice(0, 1000);
      const identities = memberIds.length ? await getMemberIdentities(client, guildId, memberIds) : new Map();
      const members: LogMemberIdentity[] = memberIds.map((id) => {
        const identity = identities.get(id);
        return {
          id,
          username: identity?.username ?? id,
          displayName: identity?.displayName ?? identity?.username ?? id,
          avatarUrl: identity?.avatarUrl ?? null,
          serverTag: identity?.serverTag ?? null,
          boostingSince: identity?.boostingSince ?? null,
        };
      });
      members.sort((a, b) => a.displayName.localeCompare(b.displayName));

      const card: LogRoleCard = {
        id: role.id,
        name: role.name,
        color: role.hexColor,
        position: role.position,
        positionCount: guild.roles.cache.size,
        memberCount: role.members.size,
        createdAt: role.createdAt.toISOString(),
        hoist: role.hoist,
        mentionable: role.mentionable,
        permissions: DANGEROUS_PERMISSIONS.map((p) => {
          const label = en ? p.labelEn : p.label;
          return {
            key: String(p.flag),
            label,
            granted: role.permissions.has(p.flag, false),
            recentlyChanged: permissionText.includes(normalizeLogText(p.label)) || permissionText.includes(normalizeLogText(p.labelEn)),
          };
        }),
        members,
        recentEntries: recent.map(toLogEntry),
      };
      return send(c, card);
    } catch (err) {
      logger.error('LogsApi', 'Erreur fiche de rôle :', err);
      return fail(c, err, 'Erreur lors de la récupération du rôle', 'LogsApi');
    }
  });

  return router;
}
