/**
 * Widget personnel de l'admin : clés de lecture et chiffres de la flotte.
 *
 * La clé ne donne accès qu'à `getWidgetSummary` (lecture seule, agrégats et
 * noms de serveurs payants). Elle n'ouvre ni `/api/admin/*` ni aucun serveur.
 */
import crypto from 'node:crypto';
import type { Client } from 'discord.js';
import { normalizePlanKey } from '@kotbo/contracts';
import prisma from '../../utils/db.js';
import { cache } from '../../utils/cache.js';
import { collectShardGuilds } from '../../api/shared/sharding.js';

export const hashWidgetKey = (key: string): string => crypto.createHash('sha256').update(key).digest('hex');

export function generateWidgetKey(): { fullKey: string; displayKey: string } {
  const fullKey = `kbw_${crypto.randomBytes(32).toString('hex')}`;
  return { fullKey, displayKey: `${fullKey.slice(0, 8)}...${fullKey.slice(-4)}` };
}

export async function createWidgetKey(name: string, createdBy: string) {
  const { fullKey, displayKey } = generateWidgetKey();
  const record = await prisma.adminWidgetKey.create({
    data: { name, keyHash: hashWidgetKey(fullKey), displayKey, createdBy },
  });
  return { id: record.id, name: record.name, displayKey, createdAt: record.createdAt, fullKey };
}

export const listWidgetKeys = () =>
  prisma.adminWidgetKey.findMany({
    where: { revokedAt: null },
    select: { id: true, name: true, displayKey: true, lastUsedAt: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });

/** Renvoie la clé révoquée, ou null si elle n'existe pas ou l'était déjà. */
export async function revokeWidgetKey(id: string) {
  const key = await prisma.adminWidgetKey.findFirst({ where: { id, revokedAt: null } });
  if (!key) return null;
  await prisma.adminWidgetKey.update({ where: { id }, data: { revokedAt: new Date() } });
  return key;
}

const TOUCH_EVERY_MS = 5 * 60_000;

/** Vrai si la clé existe et n'est pas révoquée. */
export async function verifyWidgetKey(rawKey: string): Promise<boolean> {
  const key = await prisma.adminWidgetKey.findUnique({ where: { keyHash: hashWidgetKey(rawKey) } });
  if (!key || key.revokedAt) return false;
  // Un widget qui se rafraîchit toutes les minutes ne doit pas écrire à chaque appel.
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
    await prisma.adminWidgetKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  }
  return true;
}

const PAID_LIST_LIMIT = 50;

/** « Payant » = toute offre autre que FREE (Plus aujourd'hui, Pro/Ultimate/Custom hérités). */
export function getWidgetSummary(client: Client) {
  return cache.wrap('admin-widget:summary', 60, async () => {
    const [guilds, paidRows, bots] = await Promise.all([
      collectShardGuilds(client),
      prisma.guild.findMany({ where: { plan: { not: 'FREE' } }, select: { id: true, plan: true } }),
      prisma.botInstanceStats.findMany({ select: { guildCount: true, userCount: true } }),
    ]);

    const byId = new Map(guilds.map((g) => [g.id, g]));
    // Un serveur payant que le bot a quitté n'est pas « couvert » : on ne le compte pas.
    const paid = paidRows
      .flatMap((row) => {
        const g = byId.get(row.id);
        return g ? [{ name: g.name, memberCount: g.memberCount, plan: normalizePlanKey(row.plan) }] : [];
      })
      .sort((a, b) => b.memberCount - a.memberCount);

    return {
      generatedAt: new Date().toISOString(),
      covered: {
        servers: guilds.length,
        members: guilds.reduce((sum, g) => sum + g.memberCount, 0),
      },
      // Mêmes totaux que la landing : bot principal + instances auto-hébergées.
      network: {
        servers: bots.reduce((sum, b) => sum + b.guildCount, 0),
        members: bots.reduce((sum, b) => sum + b.userCount, 0),
      },
      paid: {
        servers: paid.length,
        members: paid.reduce((sum, g) => sum + g.memberCount, 0),
        top: paid.slice(0, PAID_LIST_LIMIT),
      },
    };
  });
}
