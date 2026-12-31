import { ChannelType, PermissionFlagsBits, type Guild, type GuildMember, type Invite, type Role } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { LocalizedError } from '../../utils/userFacingError.js';
import * as m from '../../lib/paraglide/messages.js';
import { isPrivileged } from './rolePersistenceService.js';
import { getRaidProtectionConfig } from './raidProtectionService.js';

/** Plafond d'invitations par serveur imposé par Discord. */
export const DISCORD_INVITE_LIMIT = 1000;
/** Réglages proposés pour le plafond automatique. */
export const INVITE_AUTO_LIMITS = [999, 990, 950] as const;
export const MAX_INVITE_AGE_SEC = 7 * 24 * 3600;
export const MAX_INVITE_USES = 100;
export const MAX_ALLOWED_USERS = 1000;
const OVERVIEW_DAYS = 15;
const DAY_MS = 24 * 3600 * 1000;

// ── Logique pure (testée) ───────────────────────────────────────────────────

/** Identifiants Discord uniques lus dans un texte libre (mentions, CSV, une ligne par ID…). */
export function parseUserIdList(text: string): string[] {
  const ids = [...new Set(text.match(/\d{17,20}/g) ?? [])];
  // Une liste illisible ne doit pas ouvrir à tous une invitation voulue restreinte.
  if (ids.length === 0 && text.trim()) throw new LocalizedError((locale) => m.inv_err_no_ids({}, { locale }));
  return ids;
}

/**
 * Invitations à supprimer pour revenir sous `limit` : les moins utilisées
 * d'abord, puis les plus anciennes. `keepCode` (celle qui vient d'être créée)
 * n'est jamais choisie.
 */
export function pickInvitesToPrune<T extends { code: string; uses: number; createdAt: Date | null }>(
  invites: T[],
  limit: number,
  keepCode?: string,
): T[] {
  const excess = invites.length - limit;
  if (excess <= 0) return [];
  return invites
    .filter((invite) => invite.code !== keepCode)
    .sort((a, b) => a.uses - b.uses || (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0))
    .slice(0, excess);
}

/** Invitations créées par jour (UTC) sur `days` jours, supprimées comprises. */
export function buildDailyInviteSeries(
  rows: Array<{ createdAt: Date; isDeleted: boolean }>,
  days: number,
  now = new Date(),
): Array<{ date: string; created: number; deleted: number }> {
  const series = Array.from({ length: days }, (_, i) => ({
    date: new Date(now.getTime() - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10),
    created: 0,
    deleted: 0,
  }));
  const byDate = new Map(series.map((day) => [day.date, day]));
  for (const row of rows) {
    const day = byDate.get(row.createdAt.toISOString().slice(0, 10));
    if (!day) continue;
    day.created += 1;
    if (row.isDeleted) day.deleted += 1;
  }
  return series;
}

/** Histogramme en blocs Unicode d'une série par jour (un caractère par jour). */
export function renderSparkline(values: number[]): string {
  const bars = '▁▂▃▄▅▆▇█';
  const max = Math.max(...values, 0);
  if (max === 0) return bars[0]!.repeat(values.length);
  return values.map((v) => (v === 0 ? bars[0]! : bars[Math.min(bars.length - 1, Math.ceil((v / max) * bars.length) - 1)]!)).join('');
}

// ── Rôles donnés à l'arrivée ────────────────────────────────────────────────

/**
 * Rôles qu'une invitation peut donner. Refuse tout rôle à permissions sensibles,
 * géré par une intégration, au-dessus de Kotbo ou de la personne qui configure.
 */
export function validateJoinRoles(guild: Guild, roleIds: string[], actor: GuildMember | null): Role[] {
  const botTop = guild.members.me?.roles.highest.position ?? 0;
  const actorTop = actor && actor.id !== guild.ownerId ? actor.roles.highest.position : Infinity;
  return [...new Set(roleIds)].map((id) => {
    const role = guild.roles.cache.get(id);
    if (!role || role.id === guild.id || role.managed) {
      throw new LocalizedError((locale) => m.inv_err_role_invalid({ role: id }, { locale }));
    }
    if (isPrivileged(role)) {
      throw new LocalizedError((locale) => m.inv_err_role_sensitive({ role: role.name }, { locale }));
    }
    if (role.position >= botTop || role.position >= actorTop) {
      throw new LocalizedError((locale) => m.inv_err_role_above({ role: role.name }, { locale }));
    }
    return role;
  });
}

// ── Création avancée ────────────────────────────────────────────────────────

export type AdvancedInviteOptions = {
  channelId?: string | null;
  maxAgeSec: number;
  maxUses: number;
  temporary: boolean;
  roleIds: string[];
  allowedUserIds: string[];
  actor: GuildMember | null;
  reason: string;
};

function defaultInviteChannelId(guild: Guild): string | null {
  const candidates = [guild.rulesChannelId, guild.systemChannelId];
  const me = guild.members.me;
  const first = guild.channels.cache.find((channel) =>
    channel.type === ChannelType.GuildText && !!me && channel.permissionsFor(me).has(PermissionFlagsBits.CreateInstantInvite));
  return candidates.find((id) => id && guild.channels.cache.has(id)) ?? first?.id ?? null;
}

export async function createAdvancedInvite(guild: Guild, options: AdvancedInviteOptions) {
  const maxAge = Math.trunc(options.maxAgeSec);
  const maxUses = Math.trunc(options.maxUses);
  if (!(maxAge >= 0 && maxAge <= MAX_INVITE_AGE_SEC) || !(maxUses >= 0 && maxUses <= MAX_INVITE_USES)) {
    throw new LocalizedError((locale) => m.inv_err_bounds({}, { locale }));
  }
  // Discord rend permanent un membre temporaire dès qu'il reçoit un rôle.
  if (options.temporary && options.roleIds.length > 0) {
    throw new LocalizedError((locale) => m.inv_err_temporary_roles({}, { locale }));
  }
  const allowedUserIds = [...new Set(options.allowedUserIds)];
  if (allowedUserIds.length > MAX_ALLOWED_USERS) {
    throw new LocalizedError((locale) => m.inv_err_too_many_users({ max: MAX_ALLOWED_USERS }, { locale }));
  }
  const roles = validateJoinRoles(guild, options.roleIds, options.actor);

  const channelId = options.channelId || defaultInviteChannelId(guild);
  const channel = channelId ? guild.channels.cache.get(channelId) : null;
  if (!channel || !('createInvite' in channel)) {
    throw new LocalizedError((locale) => m.inv_err_channel({}, { locale }));
  }
  const invite = await channel.createInvite({
    maxAge,
    maxUses,
    temporary: options.temporary,
    unique: true,
    reason: options.reason,
  });

  const data = {
    joinRoleIds: roles.map((role) => role.id),
    allowedUserIds,
    uses: 0,
    maxUses,
    expiresAt: invite.expiresAt ?? null,
    isTemporary: options.temporary,
    inviterId: invite.inviter?.id ?? null,
    inviterTag: invite.inviter?.tag ?? null,
  };
  await prisma.guildInvite.upsert({
    where: { code: invite.code },
    update: data,
    create: { guildId: guild.id, code: invite.code, ...data },
  });
  return { code: invite.code, url: invite.url, expiresAt: invite.expiresAt ?? null, channelId: channel.id };
}

// ── Application à l'arrivée ─────────────────────────────────────────────────

/**
 * Applique les règles Kotbo d'une invitation au membre qui vient de l'utiliser.
 * Renvoie `kicked` si le membre n'était pas sur la liste autorisée.
 */
export async function applyInviteRulesOnJoin(member: GuildMember, code: string): Promise<'kicked' | 'ok'> {
  const rules = await prisma.guildInvite.findUnique({
    where: { code },
    select: { guildId: true, joinRoleIds: true, allowedUserIds: true },
  }).catch(() => null);
  if (!rules || rules.guildId !== member.guild.id) return 'ok';

  if (rules.allowedUserIds.length > 0 && !rules.allowedUserIds.includes(member.id)) {
    const kicked = await member.kick(`[Kotbo] Invitation ${code} réservée à d'autres comptes`).then(() => true, (err) => {
      logger.warn('Invites', `Expulsion impossible de ${member.id} (invitation réservée ${code}): ${String(err)}`);
      return false;
    });
    return kicked ? 'kicked' : 'ok';
  }

  // Revérifié ici : un rôle a pu gagner des permissions depuis la configuration.
  const roles = rules.joinRoleIds
    .map((id) => member.guild.roles.cache.get(id))
    .filter((role): role is Role => !!role && !role.managed && role.editable && !isPrivileged(role));
  if (roles.length > 0) {
    await member.roles.add(roles, `[Kotbo] Rôles de l'invitation ${code}`).catch((err) => {
      logger.warn('Invites', `Rôles de l'invitation ${code} non posés à ${member.id}: ${String(err)}`);
    });
  }
  return 'ok';
}

// ── Plafond automatique ─────────────────────────────────────────────────────

/** Supprime les invitations en trop si le serveur a un plafond automatique. */
export async function enforceInviteAutoLimit(invite: Invite): Promise<number> {
  const guild = invite.guild;
  if (!guild || !('invites' in guild)) return 0;
  const limit = (await getRaidProtectionConfig(guild.id))?.inviteAutoLimit;
  if (!limit) return 0;

  const invites = await guild.invites.fetch().catch(() => null);
  if (!invites || invites.size <= limit) return 0;
  const toDelete = pickInvitesToPrune(
    [...invites.values()].map((i) => ({ code: i.code, uses: i.uses ?? 0, createdAt: i.createdAt })),
    limit,
    invite.code,
  );
  let deleted = 0;
  for (const { code } of toDelete) {
    const ok = await guild.invites.delete(code, `[Kotbo] Plafond automatique de ${limit} invitations`).then(() => true, () => false);
    if (ok) deleted += 1;
  }
  if (deleted > 0) logger.info('Invites', `${deleted} invitation(s) supprimée(s) sur ${guild.id} (plafond ${limit})`);
  return deleted;
}

// ── Vue d'ensemble ──────────────────────────────────────────────────────────

export type InviteOverview = Awaited<ReturnType<typeof getInviteOverview>>;

export async function getInviteOverview(guild: Guild) {
  const [invites, vanity, invitedRows, createdRows, config] = await Promise.all([
    guild.invites.fetch(),
    guild.vanityURLCode ? guild.fetchVanityData().catch(() => null) : Promise.resolve(null),
    prisma.memberInvite.groupBy({
      by: ['inviterId'],
      where: { guildId: guild.id, inviterId: { not: null } },
      _count: { _all: true },
    }),
    prisma.guildInvite.findMany({
      where: { guildId: guild.id, createdAt: { gte: new Date(Date.now() - OVERVIEW_DAYS * DAY_MS) } },
      select: { createdAt: true, isDeleted: true },
    }),
    getRaidProtectionConfig(guild.id),
  ]);

  const now = Date.now();
  const list = [...invites.values()];
  const inactive = list.filter((i) =>
    (i.expiresTimestamp !== null && i.expiresTimestamp <= now) || (!!i.maxUses && (i.uses ?? 0) >= i.maxUses)).length;

  // L'URL personnalisée compte dès qu'elle a servi.
  const topInvites = [
    ...list.map((i) => ({ code: i.code, uses: i.uses ?? 0, inviterId: i.inviterId, isVanity: false })),
    ...(vanity?.code && vanity.uses > 0 ? [{ code: vanity.code, uses: vanity.uses, inviterId: null, isVanity: true }] : []),
  ].sort((a, b) => b.uses - a.uses).slice(0, 3);

  const creators = new Map<string, { userId: string; invited: number; created: number }>();
  const creator = (userId: string) => creators.get(userId) ?? creators.set(userId, { userId, invited: 0, created: 0 }).get(userId)!;
  for (const i of list) if (i.inviterId) creator(i.inviterId).created += 1;
  for (const row of invitedRows) if (row.inviterId) creator(row.inviterId).invited = row._count._all;
  const all = [...creators.values()];

  return {
    count: list.length,
    limit: DISCORD_INVITE_LIMIT,
    autoLimit: config?.inviteAutoLimit ?? null,
    inactive,
    topInvites,
    topByInvited: [...all].sort((a, b) => b.invited - a.invited).filter((c) => c.invited > 0).slice(0, 3),
    topByCreated: [...all].sort((a, b) => b.created - a.created).filter((c) => c.created > 0).slice(0, 3),
    daily: buildDailyInviteSeries(createdRows, OVERVIEW_DAYS),
  };
}
