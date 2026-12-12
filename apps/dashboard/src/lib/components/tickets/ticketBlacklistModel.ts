/** Logique pure de l'onglet Liste noire : durées restantes, filtres, compteurs. */

export type TicketBlacklistEntry = {
  id: string;
  userId: string;
  username: string | null;
  avatarUrl: string | null;
  reason: string | null;
  addedByTag: string | null;
  expiresAt: string | null;
  allowReopen: boolean;
  createdAt: string;
};

export type BlacklistFilter = 'all' | 'permanent' | 'temporary' | 'reopen';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Type plat : sans mode strict, TypeScript ne resserre pas une union sur un booléen. */
export type EntryTiming = { permanent: boolean; days: number; hours: number; progress: number };

/** Temps restant d'une interdiction et part déjà écoulée (0 à 1) de sa durée. */
export function entryTiming(entry: TicketBlacklistEntry, now = Date.now()): EntryTiming {
  if (!entry.expiresAt) return { permanent: true, days: 0, hours: 0, progress: 0 };
  const end = new Date(entry.expiresAt).getTime();
  const start = new Date(entry.createdAt).getTime();
  const left = Math.max(0, end - now);
  const total = Math.max(1, end - start);
  return {
    permanent: false,
    days: Math.ceil(left / DAY),
    hours: Math.max(1, Math.ceil(left / HOUR)),
    progress: Math.min(1, Math.max(0, 1 - left / total)),
  };
}

/** Interdiction temporaire qui prend fin dans la semaine. */
export function expiresSoon(entry: TicketBlacklistEntry, now = Date.now()): boolean {
  if (!entry.expiresAt) return false;
  const left = new Date(entry.expiresAt).getTime() - now;
  return left > 0 && left <= 7 * DAY;
}

export function matchesFilter(entry: TicketBlacklistEntry, filter: BlacklistFilter): boolean {
  if (filter === 'permanent') return !entry.expiresAt;
  if (filter === 'temporary') return !!entry.expiresAt;
  if (filter === 'reopen') return entry.allowReopen;
  return true;
}

/** Recherche sur le pseudo, l'identifiant, la raison et l'auteur de l'ajout. */
export function matchesQuery(entry: TicketBlacklistEntry, query: string): boolean {
  const q = query.trim().toLowerCase().replace(/^@/, '');
  if (!q) return true;
  return [entry.username, entry.userId, entry.reason, entry.addedByTag].some((field) =>
    field?.toLowerCase().includes(q),
  );
}

export function filterCounts(entries: TicketBlacklistEntry[], query: string): Record<BlacklistFilter, number> {
  const matching = entries.filter((entry) => matchesQuery(entry, query));
  return {
    all: matching.length,
    permanent: matching.filter((e) => matchesFilter(e, 'permanent')).length,
    temporary: matching.filter((e) => matchesFilter(e, 'temporary')).length,
    reopen: matching.filter((e) => matchesFilter(e, 'reopen')).length,
  };
}

export const DISCORD_ID = /^\d{15,25}$/;

/** Durée choisie dans la modale d'ajout, en jours ; `null` = définitive, `undefined` = saisie invalide. */
export function durationDays(choice: 'day' | 'week' | 'month' | 'forever' | 'custom', custom: string): number | null | undefined {
  if (choice === 'day') return 1;
  if (choice === 'week') return 7;
  if (choice === 'month') return 30;
  if (choice === 'forever') return null;
  const n = Number(custom.trim());
  return Number.isInteger(n) && n >= 1 && n <= 3650 ? n : undefined;
}
