/**
 * Console admin de l'annonce du Wrapped (`/api/admin/wrapped-announce/*`). L'accès administrateur bot est vérifié
 * en amont par `handleAdminRoutes` ; chaque action est journalisée comme les autres actions admin.
 *
 *   GET    /api/admin/wrapped-announce/status            date J, fenêtre, bilan par statut, derniers journaux
 *   POST   /api/admin/wrapped-announce/test              { guildId, channelId } envoie un message de test, sans journal
 *   POST   /api/admin/wrapped-announce/send              { guildId } annonce un serveur maintenant (idempotent)
 *   POST   /api/admin/wrapped-announce/run               passage du cron maintenant (respecte la fenêtre de la date J)
 *   DELETE /api/admin/wrapped-announce/guilds/:guildId   efface le journal d'un serveur pour pouvoir le réannoncer (beta)
 */
import type { Client } from 'discord.js';
import type { Context } from 'hono';
import type { AuthClaims } from '../../shared.js';
import { fail, readBody, requestIp, send } from '../../hono/dashboard/kit.js';
import prisma from '../../../utils/db.js';
import { recordAdminAudit } from '../../../services/system/adminAuditService.js';
import { WrappedError } from '../../../services/wrapped/wrappedContext.js';
import {
  ANNOUNCE_YEAR, announceAt, announceGuild, isAnnounceWindow, runWrappedAnnouncements, type AnnounceRecord,
} from '../../../services/wrapped/share/wrappedAnnounce.js';

const DISCORD_ID = /^\d{17,20}$/;

function failure(c: Context, err: unknown, fallback: string): Response {
  return err instanceof WrappedError ? send(c, { error: err.message }, err.status) : fail(c, err, fallback, 'AdminAPI');
}

const idOf = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !DISCORD_ID.test(value)) throw new WrappedError(400, `${label} invalide.`);
  return value;
};

export async function handleAdminWrappedAnnounceRoutes(
  c: Context,
  parts: string[],
  client: Client,
  user: AuthClaims,
): Promise<Response | null> {
  const method = c.req.method;
  const audit = (action: string, summary: string, targetId: string | null, metadata?: Record<string, string | number | null>) =>
    recordAdminAudit({ actorId: user.userId, actorName: user.username, action, targetType: 'guild', targetId, summary, metadata, ip: requestIp(c) });

  if (parts[3] === 'status' && parts.length === 4 && method === 'GET') {
    try {
      const rows = await prisma.wrappedSnapshot.findMany({
        where: { year: ANNOUNCE_YEAR, kind: 'announce' }, orderBy: { computedAt: 'desc' }, take: 100,
        select: { guildId: true, computedAt: true, data: true },
      });
      const entries = rows.map((r) => ({ guildId: r.guildId, ...(r.data as unknown as AnnounceRecord) }));
      const counts: Record<string, number> = {};
      for (const e of entries) counts[e.status] = (counts[e.status] ?? 0) + 1;
      return send(c, { announceAt: announceAt().toISOString(), windowOpen: isAnnounceWindow(new Date()), counts, entries });
    } catch (err) {
      return failure(c, err, "Impossible de lire l'état de l'annonce.");
    }
  }

  if (parts[3] === 'test' && parts.length === 4 && method === 'POST') {
    try {
      const body = await readBody<{ guildId?: unknown; channelId?: unknown }>(c);
      const guildId = idOf(body?.guildId, 'Identifiant de serveur');
      const channelId = idOf(body?.channelId, 'Identifiant de salon');
      const outcome = await announceGuild(client, guildId, { testChannelId: channelId });
      await audit('wrapped.announce.test', `Annonce du Wrapped (test) : ${outcome.status}`, guildId, { channelId, status: outcome.status, reason: outcome.reason ?? null });
      return send(c, { outcome });
    } catch (err) {
      return failure(c, err, "Impossible d'envoyer le message de test.");
    }
  }

  if (parts[3] === 'send' && parts.length === 4 && method === 'POST') {
    try {
      const body = await readBody<{ guildId?: unknown }>(c);
      const guildId = idOf(body?.guildId, 'Identifiant de serveur');
      const outcome = await announceGuild(client, guildId);
      await audit('wrapped.announce.send', `Annonce du Wrapped : ${outcome.status}`, guildId, { status: outcome.status, reason: outcome.reason ?? null });
      return send(c, { outcome });
    } catch (err) {
      return failure(c, err, "Impossible d'envoyer l'annonce.");
    }
  }

  if (parts[3] === 'run' && parts.length === 4 && method === 'POST') {
    try {
      const summary = await runWrappedAnnouncements(client);
      await audit('wrapped.announce.run', `Passage manuel de l'annonce du Wrapped : ${summary.sent} envoyées`, null, { processed: summary.processed, sent: summary.sent, failed: summary.failed, remaining: summary.remaining });
      return send(c, { summary });
    } catch (err) {
      return failure(c, err, "Impossible de lancer l'annonce.");
    }
  }

  if (parts[3] === 'guilds' && parts.length === 5 && method === 'DELETE') {
    try {
      const guildId = idOf(parts[4], 'Identifiant de serveur');
      const { count } = await prisma.wrappedSnapshot.deleteMany({ where: { guildId, year: ANNOUNCE_YEAR, kind: 'announce' } });
      await audit('wrapped.announce.reset', 'Journal de l\'annonce du Wrapped effacé', guildId, { deleted: count });
      return send(c, { deleted: count });
    } catch (err) {
      return failure(c, err, 'Impossible d\'effacer le journal.');
    }
  }

  return null;
}
