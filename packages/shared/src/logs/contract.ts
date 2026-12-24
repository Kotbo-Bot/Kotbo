/**
 * Contrat de la refonte « Journaux » : types échangés entre l'API du bot et le
 * dashboard. Pur TypeScript, sans dépendance, pour être embarqué des deux côtés.
 */

export type LogSource = 'staff' | 'discord';
export type LogGranularity = 'day' | 'week' | 'month';

/** Période demandée : un préréglage en jours, ou des bornes ISO (`custom`). */
export type LogPeriod = {
  preset: '7' | '30' | '90' | 'custom';
  from?: string;
  to?: string;
};

export type LogFilters = {
  who: string[];
  module: string[];
  channel: string[];
  q: string;
};

export type LogActivityBucket = {
  key: string;
  label: string;
  from: string;
  to: string;
  count: number;
  topModule: string | null;
};

export type LogActivityResponse = {
  buckets: LogActivityBucket[];
  granularity: LogGranularity;
  total: number;
  /** Total d'une période de même durée, juste avant celle demandée. */
  previousTotal: number;
  /** Auteurs distincts sur la période. */
  people: number;
  peakBucketKey: string | null;
  /** Heure (0-23, fuseau demandé) la plus chargée. */
  peakHour: number | null;
  averagePerDay: number;
};

export type LogSavedViewVisibility = 'private' | 'team' | 'link';

export type LogSavedView = {
  id: string;
  name: string;
  visibility: LogSavedViewVisibility;
  ownerId: string;
  ownerName: string;
  shareToken: string | null;
  source: LogSource;
  preset: string;
  filters: LogFilters;
  period: LogPeriod;
  day: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Corps de création / modification d'une vue (validé strictement côté bot). */
export type LogSavedViewInput = Pick<LogSavedView, 'name' | 'visibility' | 'source' | 'preset' | 'filters' | 'period' | 'day'>;

/** Même forme que `MemberIdentity` du bot, avec l'identifiant. */
export type LogMemberIdentity = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  serverTag: { guildId: string; tag: string; badgeUrl: string | null } | null;
  boostingSince: string | null;
};

/** Entrée d'audit telle que renvoyée par l'API des journaux. */
export type LogAuditEntry = {
  id: string;
  user: string;
  action: string;
  context: string;
  module: string;
  eventType: string;
  source: 'dashboard' | 'discord';
  details: string;
  dateIso: string;
  channelId: string | null;
  /** Action à fort impact (voir `isSensitiveLogAction`). */
  sensitive: boolean;
  /** Rôles Discord liés à une entrée de grade. */
  roleIds?: string[];
};

export type LogEntriesResponse = {
  entries: LogAuditEntry[];
  /** `null` quand il n'y a plus de page. */
  nextCursor: string | null;
};

export type LogRolePermission = { key: string; label: string; granted: boolean; recentlyChanged: boolean };

export type LogRoleCard = {
  id: string;
  name: string;
  color: string;
  position: number;
  positionCount: number;
  memberCount: number;
  createdAt: string;
  hoist: boolean;
  mentionable: boolean;
  permissions: LogRolePermission[];
  /** Les 4 premiers membres du rôle. */
  members: LogMemberIdentity[];
  /** Les 4 entrées d'audit les plus récentes touchant ce rôle. */
  recentEntries: LogAuditEntry[];
};
