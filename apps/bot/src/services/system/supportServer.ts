/**
 * Serveur de support de Kotbo : réglages (console admin) et calcul des rôles
 * automatiques. Partie pure, sans Discord ni base.
 */
export const SUPPORT_SERVER_KEY = 'SUPPORT_SERVER';
export const SUPPORT_SERVER_STATE_KEY = 'SUPPORT_SERVER_STATE';
export const MAX_LISTED_USERS = 500;

export interface SupportServerSettings {
  guildId: string | null;
  statusChannelId: string | null;
  betaRoleId: string | null;
  betaUserIds: string[];
  premiumRoleId: string | null;
  /** Ajoutés à la main, en plus des propriétaires de serveurs payants. */
  premiumUserIds: string[];
}

export interface SupportServerState {
  guildId: string | null;
  statusChannelId: string | null;
  statusMessageId: string | null;
  /** Rôles posés par le bot : lui seul retire, et seulement ce qu'il a donné. */
  granted: Record<string, string[]>;
}

export const EMPTY_SUPPORT_SETTINGS: SupportServerSettings = {
  guildId: null,
  statusChannelId: null,
  betaRoleId: null,
  betaUserIds: [],
  premiumRoleId: null,
  premiumUserIds: [],
};

export const EMPTY_SUPPORT_STATE: SupportServerState = {
  guildId: null,
  statusChannelId: null,
  statusMessageId: null,
  granted: {},
};

const SNOWFLAKE = /^\d{17,20}$/;

export function parseSupportServerSettings(input: unknown): SupportServerSettings | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const id = (value: unknown) => (value === null || value === undefined || value === '' ? null : typeof value === 'string' && SNOWFLAKE.test(value) ? value : undefined);
  const ids = (value: unknown) =>
    Array.isArray(value) && value.length <= MAX_LISTED_USERS && value.every((v) => typeof v === 'string' && SNOWFLAKE.test(v))
      ? [...new Set(value as string[])]
      : undefined;

  const guildId = id(raw.guildId);
  const statusChannelId = id(raw.statusChannelId);
  const betaRoleId = id(raw.betaRoleId);
  const premiumRoleId = id(raw.premiumRoleId);
  const betaUserIds = ids(raw.betaUserIds);
  const premiumUserIds = ids(raw.premiumUserIds);
  if (guildId === undefined || statusChannelId === undefined || betaRoleId === undefined || premiumRoleId === undefined || !betaUserIds || !premiumUserIds) return null;

  // Sans serveur, les salons et rôles choisis ne désignent plus rien.
  if (!guildId) return { guildId: null, statusChannelId: null, betaRoleId: null, betaUserIds, premiumRoleId: null, premiumUserIds };
  return { guildId, statusChannelId, betaRoleId, betaUserIds, premiumRoleId, premiumUserIds };
}

/** Qui doit porter quoi. Un même rôle choisi deux fois réunit les deux listes. */
export function desiredRoles(settings: SupportServerSettings, premiumOwnerIds: Iterable<string>): Map<string, Set<string>> {
  const desired = new Map<string, Set<string>>();
  const want = (roleId: string | null, userIds: Iterable<string>) => {
    if (!roleId) return;
    const set = desired.get(roleId) ?? new Set<string>();
    for (const userId of userIds) set.add(userId);
    desired.set(roleId, set);
  };
  want(settings.betaRoleId, settings.betaUserIds);
  want(settings.premiumRoleId, [...settings.premiumUserIds, ...premiumOwnerIds]);
  return desired;
}

export interface RoleChange {
  roleId: string;
  userId: string;
}

/**
 * `members` : les membres présents et leurs rôles. `kept` est le registre des
 * rôles donnés avant d'appliquer les changements : un ajout n'y entre, et un
 * retrait n'en sort, qu'une fois Discord d'accord.
 */
export function planRoleChanges(
  desired: Map<string, Set<string>>,
  granted: Record<string, string[]>,
  members: Map<string, Set<string>>,
): { add: RoleChange[]; remove: RoleChange[]; kept: Record<string, string[]> } {
  const add: RoleChange[] = [];
  const remove: RoleChange[] = [];
  const kept: Record<string, string[]> = {};

  for (const roleId of new Set([...desired.keys(), ...Object.keys(granted)])) {
    const wanted = desired.get(roleId) ?? new Set<string>();
    for (const userId of wanted) {
      const roles = members.get(userId);
      if (roles && !roles.has(roleId)) add.push({ roleId, userId });
    }
    for (const userId of granted[roleId] ?? []) {
      const hasRole = members.get(userId)?.has(roleId);
      if (!wanted.has(userId) && hasRole) remove.push({ roleId, userId });
      // Parti du serveur et plus voulu : il n'y a plus rien à retirer.
      if (wanted.has(userId) || hasRole) (kept[roleId] ??= []).push(userId);
    }
  }
  return { add, remove, kept };
}
