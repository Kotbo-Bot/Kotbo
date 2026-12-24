/**
 * Stockage, cache, gel et partage des snapshots du Wrapped.
 *
 * - Un snapshot membre est calculé à la première ouverture puis servi depuis la base ; le cron nocturne ne
 *   recalcule que ceux qui existent déjà (les plus anciens d'abord, par lots : une nuit interrompue reprend
 *   la suivante là où elle s'est arrêtée).
 * - Après `WRAPPED_FREEZE_AFTER` plus rien n'est recalculé automatiquement. Seule une génération admin
 *   explicite réécrit un snapshot, qui garde alors son gel.
 */
import { randomBytes } from 'node:crypto';
import type { Client } from 'discord.js';
import pLimit from 'p-limit';
import {
  WRAPPED_SCHEMA_VERSION,
  WRAPPED_YEAR,
  type WrappedGenerationState,
  type WrappedGlobalSnapshot,
  type WrappedKind,
  type WrappedMemberSnapshot,
  type WrappedServerSnapshot,
  type WrappedShareState,
  type WrappedStaffSnapshot,
} from '@kotbo/contracts';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { WrappedError } from './wrappedContext.js';
import { computeMemberSnapshot } from './computeMember.js';
import { computeServerSnapshot } from './computeServer.js';
import { computeStaffSnapshot } from './computeStaff.js';
import { computeGlobalSnapshot } from './computeGlobal.js';
import { isFrozenAt } from './wrappedPolicy.js';

export type AnySnapshot = WrappedMemberSnapshot | WrappedServerSnapshot | WrappedGlobalSnapshot | WrappedStaffSnapshot;

/** Lignes recalculées par serveur et par nuit pour les snapshots membres déjà ouverts. */
export const MEMBER_REFRESH_PER_GUILD = 200;
/** Snapshots globaux recalculés par nuit. */
export const GLOBAL_REFRESH_PER_RUN = 500;

/** Clé de ligne : '' pour la partie qui ne s'applique pas au type. */
export function rowKey(kind: WrappedKind, guildId: string | null, userId: string | null) {
  return {
    guildId: kind === 'global' ? '' : guildId ?? '',
    userId: kind === 'server' || kind === 'staff' ? '' : userId ?? '',
    year: WRAPPED_YEAR,
    kind,
  };
}

type Row = {
  data: unknown;
  frozenAt: Date | null;
  computedAt: Date;
  schemaVersion: number;
  route: string;
  sizeBytes: number;
  durationMs: number | null;
  shareToken: string | null;
  sharedAt: Date | null;
  revokedAt: Date | null;
  guildId: string;
  userId: string;
  kind: string;
};

const db = () => prisma.wrappedSnapshot;

async function readRow(kind: WrappedKind, guildId: string | null, userId: string | null): Promise<Row | null> {
  return db().findUnique({
    where: { guildId_userId_year_kind: rowKey(kind, guildId, userId) },
  });
}

/** Le snapshot tel que stocké, avec l'état de gel de la ligne. */
export function snapshotOf<S extends AnySnapshot>(row: Row): S {
  const snapshot = row.data as S;
  return { ...snapshot, meta: { ...snapshot.meta, frozen: row.frozenAt !== null, frozenAt: row.frozenAt?.toISOString() ?? null } };
}

async function compute(client: Client, kind: WrappedKind, guildId: string | null, userId: string | null, asOf: Date): Promise<AnySnapshot> {
  switch (kind) {
    case 'member': return computeMemberSnapshot(client, guildId!, userId!, asOf);
    case 'server': return computeServerSnapshot(client, guildId!, asOf);
    case 'staff': return computeStaffSnapshot(client, guildId!, asOf);
    case 'global': return computeGlobalSnapshot(client, userId!, asOf);
  }
}

async function store(kind: WrappedKind, guildId: string | null, userId: string | null, snapshot: AnySnapshot, durationMs: number, now: Date, keepFrozen: Date | null): Promise<Row> {
  const json = JSON.stringify(snapshot);
  const frozenAt = keepFrozen ?? (isFrozenAt(now) ? now : null);
  const fields = {
    schemaVersion: WRAPPED_SCHEMA_VERSION,
    route: snapshot.meta.route,
    data: JSON.parse(json),
    sizeBytes: Buffer.byteLength(json),
    durationMs,
    computedAt: now,
    frozenAt,
  };
  // Le partage (jeton, dates) n'est jamais touché par un recalcul.
  return db().upsert({
    where: { guildId_userId_year_kind: rowKey(kind, guildId, userId) },
    create: { ...rowKey(kind, guildId, userId), ...fields },
    update: fields,
  });
}

const inFlight = new Map<string, Promise<Row>>();

/** Calculs membres et globaux menés de front ; les suivants attendent leur tour. */
export const PERSONAL_COMPUTE_CONCURRENCY = 5;
// shortcut: file en mémoire, par processus, sans retour de position ; si l'attente dépasse le délai HTTP, répondre « en préparation » et laisser le front réinterroger.
const personalQueue = pLimit(PERSONAL_COMPUTE_CONCURRENCY);

/**
 * Le snapshot d'un parcours : celui de la base s'il existe (et de la version courante, ou figé), sinon calculé
 * maintenant. `force` recalcule même un snapshot figé (action admin) et peut simuler une date (`asOf`).
 */
export async function getOrComputeRow(
  client: Client,
  kind: WrappedKind,
  guildId: string | null,
  userId: string | null,
  opts: { force?: boolean; asOf?: Date; now?: Date } = {},
): Promise<Row> {
  const now = opts.now ?? new Date();
  const existing = await readRow(kind, guildId, userId);
  const usable = existing && !opts.force && (existing.frozenAt !== null || existing.schemaVersion === WRAPPED_SCHEMA_VERSION);
  if (usable) return existing;

  const key = `${kind}:${guildId}:${userId}`;
  const pending = inFlight.get(key);
  if (pending && !opts.force) return pending;

  const run = async () => {
    const started = Date.now();
    const snapshot = await compute(client, kind, guildId, userId, opts.asOf ?? now);
    return store(kind, guildId, userId, snapshot, Date.now() - started, now, existing?.frozenAt ?? null);
  };
  const queued = kind === 'member' || kind === 'global';
  const promise = (queued ? personalQueue(run) : run()).finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

export function generationState(row: Row): WrappedGenerationState {
  const snapshot = row.data as AnySnapshot;
  return {
    kind: row.kind as WrappedKind,
    guildId: row.guildId || null,
    userId: row.userId || null,
    route: row.route === 'small' ? 'small' : 'full',
    computedAt: row.computedAt.toISOString(),
    frozenAt: row.frozenAt?.toISOString() ?? null,
    durationMs: row.durationMs,
    sizeBytes: row.sizeBytes,
    schemaVersion: row.schemaVersion,
    since: snapshot.meta?.since ?? {},
  };
}

// ---------------------------------------------------------------------------
// Partage d'un Wrapped membre
// ---------------------------------------------------------------------------

export const shareStateOf = (row: Pick<Row, 'shareToken' | 'sharedAt' | 'revokedAt'>): WrappedShareState => ({
  shared: !!row.shareToken && !!row.sharedAt && !row.revokedAt,
  token: row.shareToken && !row.revokedAt ? row.shareToken : null,
  sharedAt: row.sharedAt?.toISOString() ?? null,
});

/** Jeton non devinable : 192 bits aléatoires. */
const newToken = () => randomBytes(24).toString('base64url');

export async function shareMemberWrapped(guildId: string, userId: string): Promise<WrappedShareState> {
  const row = await readRow('member', guildId, userId);
  if (!row) throw new WrappedError(404, "Ouvre d'abord ton Wrapped avant de le partager.");
  if (row.route === 'small') throw new WrappedError(409, "Ce serveur n'a pas encore assez d'activité pour partager un Wrapped.");
  if (shareStateOf(row).shared) return shareStateOf(row);
  const updated = await db().update({
    where: { guildId_userId_year_kind: rowKey('member', guildId, userId) },
    data: { shareToken: newToken(), sharedAt: new Date(), revokedAt: null },
  });
  return shareStateOf(updated);
}

export async function revokeMemberShare(guildId: string, userId: string): Promise<WrappedShareState> {
  const row = await readRow('member', guildId, userId);
  if (!row) return { shared: false, token: null, sharedAt: null };
  const updated = await db().update({
    where: { guildId_userId_year_kind: rowKey('member', guildId, userId) },
    data: { shareToken: null, revokedAt: new Date() },
  });
  return shareStateOf(updated);
}

/** Wrapped membre partagé : `null` si le jeton est inconnu ou révoqué. */
export async function findSharedByToken(token: string): Promise<Row | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const row = await db().findUnique({ where: { shareToken: token } });
  return row && row.kind === 'member' && row.sharedAt && !row.revokedAt ? row : null;
}

// ---------------------------------------------------------------------------
// Réglages par serveur
// ---------------------------------------------------------------------------

export async function getGuildSetting(guildId: string): Promise<{ publicEnabled: boolean; lockOverride: boolean | null }> {
  const row = await prisma.wrappedGuildSetting.findUnique({ where: { guildId } });
  return { publicEnabled: row?.publicEnabled ?? false, lockOverride: row?.lockOverride ?? null };
}

export async function setPublicEnabled(guildId: string, publicEnabled: boolean): Promise<void> {
  await prisma.wrappedGuildSetting.upsert({ where: { guildId }, create: { guildId, publicEnabled }, update: { publicEnabled } });
}

export async function setLockOverride(guildId: string, lockOverride: boolean | null): Promise<void> {
  await prisma.wrappedGuildSetting.upsert({ where: { guildId }, create: { guildId, lockOverride }, update: { lockOverride } });
}

// ---------------------------------------------------------------------------
// Purge
// ---------------------------------------------------------------------------

/** Tous les snapshots d'un serveur (les globaux des membres ne sont pas touchés). */
export async function purgeGuildWrapped(guildId: string): Promise<number> {
  const { count } = await db().deleteMany({ where: { guildId, year: WRAPPED_YEAR } });
  await prisma.wrappedSlideReaction.deleteMany({ where: { guildId } });
  return count;
}

/** Les snapshots et réactions d'un membre (suppression de ses données) : par serveur et global. */
export async function purgeUserWrapped(userId: string): Promise<number> {
  const { count } = await db().deleteMany({ where: { userId } });
  await prisma.wrappedSlideReaction.deleteMany({ where: { userId } });
  return count;
}

// ---------------------------------------------------------------------------
// Cron nocturne
// ---------------------------------------------------------------------------

/** Snapshots d'un serveur supprimé : pas de clé étrangère (guildId vaut '' pour le global), donc nettoyage ici. */
async function purgeOrphans(): Promise<void> {
  const removed = await prisma.$executeRaw`DELETE FROM wrapped_snapshots WHERE "guildId" <> '' AND "guildId" NOT IN (SELECT id FROM guilds)`;
  if (removed > 0) logger.info('Wrapped', `${removed} snapshots de serveurs supprimés purgés.`);
}

/** Fige tous les snapshots non figés. Idempotent. */
export async function freezeAll(now: Date): Promise<number> {
  const { count } = await db().updateMany({ where: { year: WRAPPED_YEAR, frozenAt: null }, data: { frozenAt: now } });
  return count;
}

/**
 * Recalcule les snapshots serveur et staff de chaque serveur, puis rafraîchit par lots ceux des membres et des
 * utilisateurs déjà ouverts. Après le gel : fige ce qui ne l'est pas encore, et c'est tout.
 */
export async function runWrappedNightly(client: Client, now: Date = new Date()): Promise<void> {
  await purgeOrphans().catch((err) => logger.warn('Wrapped', 'Purge des orphelins impossible :', err));
  if (isFrozenAt(now)) {
    const frozen = await freezeAll(now);
    if (frozen > 0) logger.info('Wrapped', `${frozen} snapshots figés.`);
    return;
  }
  const started = Date.now();
  const guilds = await prisma.guild.findMany({ where: { analyticsEnabled: true }, select: { id: true } });
  let refreshed = 0;
  for (const { id: guildId } of guilds) {
    if (!client.guilds.cache.has(guildId)) continue;
    try {
      await getOrComputeRow(client, 'server', guildId, null, { force: true, now });
      await getOrComputeRow(client, 'staff', guildId, null, { force: true, now });
      const stale = await db().findMany({
        where: { guildId, year: WRAPPED_YEAR, kind: 'member', frozenAt: null, computedAt: { lt: new Date(started) } },
        orderBy: { computedAt: 'asc' },
        take: MEMBER_REFRESH_PER_GUILD,
        select: { userId: true },
      });
      for (const { userId } of stale) {
        await getOrComputeRow(client, 'member', guildId, userId, { force: true, now }).catch((err) => logger.warn('Wrapped', `Membre ${userId} sur ${guildId} non recalculé:`, err));
        refreshed += 1;
      }
    } catch (err) {
      logger.warn('Wrapped', `Serveur ${guildId} non recalculé:`, err);
    }
  }
  const globals = await db().findMany({
    where: { year: WRAPPED_YEAR, kind: 'global', frozenAt: null, computedAt: { lt: new Date(started) } },
    orderBy: { computedAt: 'asc' },
    take: GLOBAL_REFRESH_PER_RUN,
    select: { userId: true },
  });
  for (const { userId } of globals) {
    await getOrComputeRow(client, 'global', null, userId, { force: true, now }).catch((err) => logger.warn('Wrapped', `Global ${userId} non recalculé:`, err));
  }
  logger.info('Wrapped', `${guilds.length} serveurs, ${refreshed} membres et ${globals.length} globaux recalculés en ${Date.now() - started}ms`);
}
