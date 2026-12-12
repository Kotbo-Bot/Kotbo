/**
 * Contexte partagé des calculs du Wrapped : fenêtre de l'année, serveur Discord, fuseau, lacunes de collecte,
 * identités. Tout est borné à l'année (jamais de données de l'année suivante, même un calcul tardif).
 */
import type { Client, Guild } from 'discord.js';
import {
  WRAPPED_SCHEMA_VERSION,
  WRAPPED_YEAR,
  normalizeTimezone,
  type WrappedGuildInfo,
  type WrappedKind,
  type WrappedMeta,
  type WrappedPerson,
  type WrappedRoute,
} from '@kotbo/contracts';
import prisma, { prismaRead } from '../../utils/db.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { getMemberIdentities } from '../moderation/memberIdentityService.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { upperDateKey, yearStartKey } from './wrappedPolicy.js';

/** Erreur destinée à l'utilisateur, avec le statut HTTP que la route doit répondre. */
export class WrappedError extends UserFacingError {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface WrappedWindow {
  year: number;
  asOf: Date;
  /** Premier et dernier jour inclus (`YYYY-MM-DD`). */
  from: string;
  to: string;
}

export function windowFor(asOf: Date, year: number = WRAPPED_YEAR): WrappedWindow {
  return { year, asOf, from: yearStartKey(year), to: upperDateKey(asOf, year) };
}

export interface GuildContext {
  guild: Guild;
  info: WrappedGuildInfo;
  timezone: string;
  /** Premier jour couvert par les collectes récentes, null si le serveur les a depuis toujours. */
  collectSince: string | null;
  modules: { leveling: boolean; economy: boolean; giveaways: boolean; events: boolean; tickets: boolean; tutoring: boolean; absences: boolean };
}

export async function loadGuildContext(client: Client, guildId: string): Promise<GuildContext> {
  const settings = await prisma.guild.findUnique({ where: { id: guildId }, select: { timezone: true, analyticsEnabled: true } });
  if (!settings) throw new WrappedError(404, 'Serveur introuvable.');
  // Sans analytics, aucun agrégat n'existe : pas de Wrapped, jamais de bilan « à zéro ».
  if (!settings.analyticsEnabled) throw new WrappedError(403, "Le Wrapped n'est pas disponible : les statistiques sont désactivées sur ce serveur.");
  const guild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) throw new WrappedError(404, 'Serveur introuvable.');

  const baseline = await prismaRead.wrappedBaseline.findFirst({ where: { guildId }, orderBy: { takenAt: 'asc' }, select: { takenAt: true } });
  const [leveling, economy, giveaways, events, tickets, tutoring, absences] = await Promise.all(
    ['leveling', 'economy', 'giveaways', 'events', 'tickets', 'tutoring', 'absences'].map((key) => isModuleEnabled(guildId, key)),
  );
  return {
    guild,
    info: {
      id: guildId,
      name: guild.name,
      iconUrl: guild.iconURL({ size: 256, extension: 'png' }),
      bannerUrl: guild.bannerURL({ size: 1024, extension: 'png' }) ?? null,
    },
    timezone: normalizeTimezone(settings.timezone),
    collectSince: baseline ? baseline.takenAt.toISOString().slice(0, 10) : null,
    modules: { leveling: !!leveling, economy: !!economy, giveaways: !!giveaways, events: !!events, tickets: !!tickets, tutoring: !!tutoring, absences: !!absences },
  };
}

export function buildMeta(opts: {
  kind: WrappedKind;
  guildId: string | null;
  userId: string | null;
  window: WrappedWindow;
  timezone: string;
  route?: WrappedRoute;
  since?: Record<string, string>;
}): WrappedMeta {
  return {
    schemaVersion: WRAPPED_SCHEMA_VERSION,
    year: opts.window.year,
    kind: opts.kind,
    guildId: opts.guildId,
    userId: opts.userId,
    route: opts.route ?? 'full',
    computedAt: new Date().toISOString(),
    asOf: opts.window.asOf.toISOString(),
    frozen: false,
    frozenAt: null,
    timezone: opts.timezone,
    since: opts.since ?? {},
  };
}

/** `since` d'une donnée collectée depuis le déploiement : seulement si cela tronque réellement l'année. */
export function sinceFor(ctx: GuildContext, window: WrappedWindow): string | null {
  return ctx.collectSince && ctx.collectSince > window.from ? ctx.collectSince : null;
}

/**
 * Personnes nommées : un membre parti ou sans profil n'apparaît pas nommément (`displayName` null), et les
 * appelants l'écartent des classements.
 */
export async function resolvePeople(client: Client, guildId: string, userIds: string[]): Promise<Map<string, WrappedPerson>> {
  const unique = [...new Set(userIds)];
  const result = new Map<string, WrappedPerson>();
  if (!unique.length) return result;
  const [identities, profiles] = await Promise.all([
    getMemberIdentities(client, guildId, unique).catch(() => new Map()),
    prismaRead.memberProfile.findMany({
      where: { guildId, userId: { in: unique } },
      select: { userId: true, guildLeftAt: true, isBot: true },
    }),
  ]);
  const left = new Set(profiles.filter((p) => p.guildLeftAt !== null || p.isBot).map((p) => p.userId));
  for (const userId of unique) {
    const identity = identities.get(userId);
    const anonymous = !identity || left.has(userId);
    result.set(userId, {
      userId,
      displayName: anonymous ? null : identity.displayName,
      avatarUrl: anonymous ? null : identity.avatarUrl,
    });
  }
  return result;
}

/** Nom d'un salon texte ou vocal encore présent ; `null` si supprimé (la ligne est alors écartée). */
export function channelName(guild: Guild, channelId: string): string | null {
  return guild.channels.cache.get(channelId)?.name ?? null;
}

/** Nombre de salons texte du serveur : base de la règle « actif dans 60 % des salons ». */
export function textChannelCount(guild: Guild): number {
  return guild.channels.cache.filter((channel) => channel.isTextBased() && !channel.isThread() && !channel.isVoiceBased()).size;
}
