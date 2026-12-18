/**
 * Filtres de la liste des membres lus dans l'adresse de la recherche : rôle
 * porté (ou aucun), arrivée récente, inactivité. Une valeur mal formée est
 * ignorée plutôt que refusée, comme les autres paramètres de la liste.
 */
import type { MemberSearchParams } from '@kotbo/database';

export type MemberSearchFilters = Pick<MemberSearchParams, 'role' | 'joinedAfter' | 'lastSeenBefore'>;

const DAY_MS = 86_400_000;
const MAX_DAYS = 3650;
const SNOWFLAKE = /^\d{17,20}$/;

function parseDays(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const days = Number(raw);
  return days >= 1 && days <= MAX_DAYS ? days : null;
}

export function parseMemberSearchFilters(
  query: { role?: string; joinedWithinDays?: string; inactiveDays?: string },
  now: Date,
): MemberSearchFilters {
  const filters: MemberSearchFilters = {};

  if (query.role === 'none') filters.role = { kind: 'none' };
  else if (query.role && SNOWFLAKE.test(query.role)) filters.role = { kind: 'has', roleId: query.role };

  const joinedDays = parseDays(query.joinedWithinDays);
  if (joinedDays) filters.joinedAfter = new Date(now.getTime() - joinedDays * DAY_MS);

  const inactiveDays = parseDays(query.inactiveDays);
  if (inactiveDays) filters.lastSeenBefore = new Date(now.getTime() - inactiveDays * DAY_MS);

  return filters;
}

export function hasMemberSearchFilters(filters: MemberSearchFilters): boolean {
  return Boolean(filters.role || filters.joinedAfter || filters.lastSeenBefore);
}
