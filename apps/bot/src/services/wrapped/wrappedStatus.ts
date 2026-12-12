/**
 * Statut léger du Wrapped, pour le bandeau et le menu du dashboard : de simples lectures indexées, jamais de
 * calcul (contrairement à `readMemberWrapped`, qui génère le snapshot à la première ouverture).
 */
import type { Client } from 'discord.js';
import {
  WRAPPED_YEAR,
  type WrappedGlobalStatusResponse,
  type WrappedStatusResponse,
} from '@kotbo/contracts';
import prisma from '../../utils/db.js';
import { WrappedError } from './wrappedContext.js';
import { assertGuildId, isGuildMember } from './wrappedReads.js';
import { rowKey } from './wrappedService.js';
import { publicationState } from './wrappedPolicy.js';

/** Plafond de serveurs listés par le statut global. */
const GLOBAL_MAX_GUILDS = 100;

export async function readGuildStatus(
  client: Client,
  opts: { viewerId: string; guildId: string; isBotAdmin: boolean; now?: Date },
): Promise<WrappedStatusResponse> {
  assertGuildId(opts.guildId);
  if (!opts.isBotAdmin && !(await isGuildMember(client, opts.guildId, opts.viewerId))) throw new WrappedError(404, 'Serveur introuvable.');
  const { guildId, viewerId } = opts;
  const [guild, setting, server, member, announcement] = await Promise.all([
    prisma.guild.findUnique({ where: { id: guildId }, select: { analyticsEnabled: true } }),
    prisma.wrappedGuildSetting.findUnique({ where: { guildId }, select: { lockOverride: true } }),
    prisma.wrappedSnapshot.findUnique({ where: { guildId_userId_year_kind: rowKey('server', guildId, null) }, select: { route: true } }),
    prisma.wrappedSnapshot.findUnique({ where: { guildId_userId_year_kind: rowKey('member', guildId, viewerId) }, select: { userId: true } }),
    prisma.wrappedAnnouncement.findUnique({ where: { guildId }, select: { enabled: true, channelId: true } }),
  ]);
  const publication = publicationState({ now: opts.now ?? new Date(), isBotAdmin: opts.isBotAdmin, lockOverride: setting?.lockOverride ?? null });
  // Sans snapshot serveur on ne sait pas encore (il se calcule à l'ouverture) : `full` par défaut.
  const route = !guild?.analyticsEnabled ? 'none' : server?.route === 'small' ? 'small' : 'full';
  return {
    available: route !== 'none' && publication.open,
    open: publication.open,
    publicFrom: publication.publicFrom,
    route,
    hasMemberSnapshot: member !== null,
    announce: { enabled: announcement?.enabled ?? true, channelId: announcement?.channelId ?? null },
  };
}

export async function readGlobalStatus(
  opts: { viewerId: string; isBotAdmin: boolean; now?: Date },
): Promise<WrappedGlobalStatusResponse> {
  const now = opts.now ?? new Date();
  const { viewerId } = opts;
  const active = await prisma.memberDailyStat.findMany({
    where: { userId: viewerId, dateKey: { gte: `${WRAPPED_YEAR}-01-01`, lte: `${WRAPPED_YEAR}-12-31` } },
    distinct: ['guildId'], select: { guildId: true }, take: GLOBAL_MAX_GUILDS,
  });
  const ids = active.map((row) => row.guildId);
  const [guilds, settings, snapshots] = ids.length === 0 ? [[], [], []] : await Promise.all([
    prisma.guild.findMany({ where: { id: { in: ids }, analyticsEnabled: true }, select: { id: true } }),
    prisma.wrappedGuildSetting.findMany({ where: { guildId: { in: ids } }, select: { guildId: true, lockOverride: true } }),
    prisma.wrappedSnapshot.findMany({ where: { userId: viewerId, year: WRAPPED_YEAR, kind: 'member', guildId: { in: ids } }, select: { guildId: true } }),
  ]);
  const overrides = new Map(settings.map((s) => [s.guildId, s.lockOverride]));
  const withMember = new Set(snapshots.map((s) => s.guildId));
  const entries = guilds.map(({ id }) => ({
    guildId: id,
    open: publicationState({ now, isBotAdmin: opts.isBotAdmin, lockOverride: overrides.get(id) ?? null }).open,
    hasMemberSnapshot: withMember.has(id),
  }));
  const base = publicationState({ now, isBotAdmin: opts.isBotAdmin });
  return { publicFrom: base.publicFrom, open: base.open, guilds: entries };
}
