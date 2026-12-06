/**
 * Console admin du Wrapped (`/api/admin/wrapped/*`) : tests sur la beta. L'accès administrateur bot est vérifié
 * en amont par `handleAdminRoutes` ; chaque écriture est journalisée comme les autres actions admin.
 *
 *   GET    /api/admin/wrapped/status?guildId=      verrou, gel, dernières générations
 *   GET    /api/admin/wrapped/snapshot?kind=&guildId=&userId=   snapshot brut, sans le recalculer
 *   POST   /api/admin/wrapped/generate             génère maintenant, même figé, avec `asOf` optionnel
 *   PUT    /api/admin/wrapped/lock/:guildId        ouvre ou ferme le verrou d'un serveur de test
 *   DELETE /api/admin/wrapped/guilds/:guildId      purge les snapshots d'un serveur
 */
import type { Client } from 'discord.js';
import type { Context } from 'hono';
import type {
  WrappedAdminLockBody, WrappedAdminPurgeResponse, WrappedAdminSnapshotResponse, WrappedAdminStatusResponse,
  WrappedGenerateBody, WrappedKind,
} from '@kotbo/contracts';
import { WRAPPED_YEAR } from '@kotbo/contracts';
import type { AuthClaims } from '../../shared.js';
import { fail, readBody, requestIp, send } from '../../hono/dashboard/kit.js';
import prisma from '../../../utils/db.js';
import { recordAdminAudit } from '../../../services/system/adminAuditService.js';
import { WrappedError } from '../../../services/wrapped/wrappedContext.js';
import {
  generationState, getGuildSetting, getOrComputeRow, purgeGuildWrapped, rowKey, setLockOverride,
} from '../../../services/wrapped/wrappedService.js';
import { freezeAfter, publicationState } from '../../../services/wrapped/wrappedPolicy.js';

const DISCORD_ID = /^\d{17,20}$/;
const KINDS: readonly WrappedKind[] = ['member', 'server', 'global', 'staff'];

const isKind = (value: unknown): value is WrappedKind => typeof value === 'string' && (KINDS as readonly string[]).includes(value);

function failure(c: Context, err: unknown, fallback: string): Response {
  return err instanceof WrappedError ? send(c, { error: err.message }, err.status) : fail(c, err, fallback, 'AdminAPI');
}

/** Valide la cible d'un snapshot : les identifiants requis par son type, et rien d'autre. */
function target(kind: unknown, guildId: unknown, userId: unknown) {
  if (!isKind(kind)) throw new WrappedError(400, 'Type de Wrapped invalide.');
  const g = typeof guildId === 'string' ? guildId : '';
  const u = typeof userId === 'string' ? userId : '';
  if (kind !== 'global' && !DISCORD_ID.test(g)) throw new WrappedError(400, 'Identifiant de serveur invalide.');
  if ((kind === 'member' || kind === 'global') && !DISCORD_ID.test(u)) throw new WrappedError(400, 'Identifiant de membre invalide.');
  return { kind, guildId: kind === 'global' ? null : g, userId: kind === 'member' || kind === 'global' ? u : null };
}

export async function handleAdminWrappedRoutes(
  c: Context,
  parts: string[],
  client: Client,
  user: AuthClaims,
): Promise<Response | null> {
  const method = c.req.method;
  const url = new URL(c.req.url);
  const audit = (action: string, summary: string, targetId: string | null, metadata?: Record<string, string | number | null>) =>
    recordAdminAudit({ actorId: user.userId, actorName: user.username, action, targetType: 'guild', targetId, summary, metadata, ip: requestIp(c) });

  if (parts[3] === 'status' && parts.length === 4 && method === 'GET') {
    try {
      const guildId = url.searchParams.get('guildId');
      const setting = guildId && DISCORD_ID.test(guildId) ? await getGuildSetting(guildId) : null;
      const rows = await prisma.wrappedSnapshot.findMany({
        where: { year: WRAPPED_YEAR, ...(guildId && DISCORD_ID.test(guildId) ? { guildId } : {}) },
        orderBy: { computedAt: 'desc' },
        take: 50,
      });
      const publication = publicationState({ now: new Date(), isBotAdmin: false, lockOverride: setting?.lockOverride });
      return send(c, {
        publicFrom: publication.publicFrom,
        publicOpen: publication.open,
        freezeAfter: freezeAfter().toISOString(),
        guildOverride: setting?.lockOverride ?? null,
        generations: rows.map(generationState),
      } satisfies WrappedAdminStatusResponse);
    } catch (err) {
      return failure(c, err, "Impossible de lire l'état du Wrapped.");
    }
  }

  if (parts[3] === 'snapshot' && parts.length === 4 && method === 'GET') {
    try {
      const { kind, guildId, userId } = target(url.searchParams.get('kind'), url.searchParams.get('guildId'), url.searchParams.get('userId'));
      const row = await prisma.wrappedSnapshot.findUnique({ where: { guildId_userId_year_kind: rowKey(kind, guildId, userId) } });
      if (!row) throw new WrappedError(404, 'Aucun snapshot : génère-le d’abord.');
      return send(c, { state: generationState(row), snapshot: row.data } satisfies WrappedAdminSnapshotResponse);
    } catch (err) {
      return failure(c, err, 'Impossible de lire le snapshot.');
    }
  }

  if (parts[3] === 'generate' && parts.length === 4 && method === 'POST') {
    try {
      const body = await readBody<Partial<WrappedGenerateBody>>(c);
      const { kind, guildId, userId } = target(body?.kind, body?.guildId, body?.userId);
      let asOf: Date | undefined;
      if (body?.asOf !== undefined) {
        asOf = new Date(body.asOf);
        if (Number.isNaN(asOf.getTime())) throw new WrappedError(400, 'Date asOf invalide.');
      }
      const row = await getOrComputeRow(client, kind, guildId, userId, { force: true, asOf });
      await audit('wrapped.generate', `Wrapped ${kind} généré${asOf ? ` (asOf ${asOf.toISOString().slice(0, 10)})` : ''}`, guildId, { kind, userId, asOf: asOf?.toISOString() ?? null });
      return send(c, { state: generationState(row), snapshot: row.data } satisfies WrappedAdminSnapshotResponse);
    } catch (err) {
      return failure(c, err, 'Impossible de générer le Wrapped.');
    }
  }

  if (parts[3] === 'lock' && parts.length === 5 && method === 'PUT') {
    try {
      const guildId = parts[4] ?? '';
      if (!DISCORD_ID.test(guildId)) throw new WrappedError(400, 'Identifiant de serveur invalide.');
      const body = await readBody<Partial<WrappedAdminLockBody>>(c);
      if (body?.open !== null && typeof body?.open !== 'boolean') throw new WrappedError(400, 'Valeur invalide.');
      await setLockOverride(guildId, body.open);
      await audit('wrapped.lock', `Verrou du Wrapped : ${body.open === null ? 'retiré' : body.open ? 'ouvert' : 'fermé'}`, guildId);
      return send(c, { guildOverride: body.open });
    } catch (err) {
      return failure(c, err, 'Impossible de modifier le verrou.');
    }
  }

  if (parts[3] === 'guilds' && parts.length === 5 && method === 'DELETE') {
    try {
      const guildId = parts[4] ?? '';
      if (!DISCORD_ID.test(guildId)) throw new WrappedError(400, 'Identifiant de serveur invalide.');
      const deleted = await purgeGuildWrapped(guildId);
      await audit('wrapped.purge', `${deleted} snapshots du Wrapped supprimés`, guildId, { deleted });
      return send(c, { deleted } satisfies WrappedAdminPurgeResponse);
    } catch (err) {
      return failure(c, err, 'Impossible de purger le Wrapped.');
    }
  }

  return null;
}
