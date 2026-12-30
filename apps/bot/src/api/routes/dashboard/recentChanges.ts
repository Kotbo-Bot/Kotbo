import { Hono } from 'hono';
import { PermissionFlagsBits, type Client } from 'discord.js';
import prisma from '../../../utils/db.js';
import { previewRevert, readRecentChanges, resolveRequester, revertJob, startRevert } from '../../../services/system/recentChangesService.js';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';
import { pushAudit } from '../../shared.js';

const MAX_ENTRIES = 3000;

/** Annulation ciblée des changements récents, à côté des sauvegardes. */
export function createRecentChangesRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/backups/changes';
  const gate = guildRoute(client);
  const guildOf = (guildId: string) => client.guilds.cache.get(guildId);
  const denied = 'Réservé au propriétaire du serveur et aux administrateurs';

  /** Identifiants d'entrées d'audit envoyés par le client, seule donnée qu'on lui prend. */
  const entryIds = (body: { entryIds?: unknown } | null): string[] | null => {
    const ids = body?.entryIds;
    return Array.isArray(ids) && ids.length > 0 && ids.length <= MAX_ENTRIES && ids.every((id) => typeof id === 'string' && /^\d{17,20}$/.test(id))
      ? ids as string[]
      : null;
  };

  router.get(base, ...gate, async (c) => {
    try {
      const guild = guildOf(c.req.param('guildId'));
      if (!guild) return send(c, { error: 'Serveur non trouvé' }, 404);
      const who = await resolveRequester(guild, c.var.dashboardUser.userId);
      if (!who) return send(c, { error: denied }, 403);
      if (!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) {
        return send(c, { error: "Kotbo n'a pas la permission de voir le journal d'audit", code: 'audit_log_forbidden' }, 409);
      }
      const { entries, ...rest } = await readRecentChanges(guild);
      return send(c, {
        ...rest,
        changes: entries.map((e) => e.view),
        canExecute: who.canExecute,
        isOwner: who.isOwner,
        adminsAllowed: who.adminsAllowed,
        job: revertJob(guild.id),
      });
    } catch (error) {
      return fail(c, error, 'Impossible de lire les changements récents', 'RevertAPI');
    }
  });

  /** Suivi de l'annulation, sans relire le journal d'audit. */
  router.get(`${base}/job`, ...gate, async (c) => {
    const guild = guildOf(c.req.param('guildId'));
    if (!guild || !(await resolveRequester(guild, c.var.dashboardUser.userId))) return send(c, { error: denied }, 403);
    return send(c, { job: revertJob(guild.id) });
  });

  router.post(`${base}/preview`, ...gate, async (c) => {
    try {
      const guild = guildOf(c.req.param('guildId'));
      if (!guild) return send(c, { error: 'Serveur non trouvé' }, 404);
      const ids = entryIds(await readBody<{ entryIds?: unknown }>(c));
      if (!ids) return send(c, { error: 'Sélection invalide' }, 400);
      const preview = await previewRevert(guild, c.var.dashboardUser.userId, ids);
      return preview ? send(c, preview) : send(c, { error: denied }, 403);
    } catch (error) {
      return fail(c, error, "Impossible de calculer l'aperçu", 'RevertAPI');
    }
  });

  router.post(`${base}/revert`, ...gate, async (c) => {
    try {
      const guild = guildOf(c.req.param('guildId'));
      if (!guild) return send(c, { error: 'Serveur non trouvé' }, 404);
      const ids = entryIds(await readBody<{ entryIds?: unknown }>(c));
      if (!ids) return send(c, { error: 'Sélection invalide' }, 400);
      const result = await startRevert(guild, c.var.dashboardUser, ids);
      if (result === 'forbidden') return send(c, { error: 'Le propriétaire du serveur n\'a pas ouvert l\'annulation aux administrateurs' }, 403);
      if (result === 'busy') return send(c, { error: 'Une annulation ou une restauration est déjà en cours sur ce serveur' }, 409);
      if (result === 'empty') return send(c, { error: 'Rien à annuler dans cette sélection' }, 400);
      return send(c, { started: true }, 202);
    } catch (error) {
      return fail(c, error, "Impossible de lancer l'annulation", 'RevertAPI');
    }
  });

  router.put(`${base}/settings`, ...gate, async (c) => {
    try {
      const guildId = c.req.param('guildId');
      const user = c.var.dashboardUser;
      // Propriétaire seul : un administrateur compromis ne s'ouvre pas la porte.
      if (guildOf(guildId)?.ownerId !== user.userId) return send(c, { error: 'Réservé au propriétaire du serveur' }, 403);
      const body = await readBody<{ adminsAllowed?: unknown }>(c);
      if (typeof body?.adminsAllowed !== 'boolean') return send(c, { error: 'Valeur invalide' }, 400);
      await prisma.guild.update({ where: { id: guildId }, data: { revertAdminsAllowed: body.adminsAllowed } });
      await pushAudit(guildId, {
        channelId: null,
        user: user.username || `User${user.userId}`,
        action: 'Annulation ouverte aux administrateurs',
        context: body.adminsAllowed ? 'Oui' : 'Non',
        module: 'Sauvegardes',
        eventType: 'Settings',
        details: `Par ${user.userId}`,
      });
      return send(c, { adminsAllowed: body.adminsAllowed });
    } catch (error) {
      return fail(c, error, "Impossible d'enregistrer le réglage", 'RevertAPI');
    }
  });

  return router;
}
