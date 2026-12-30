/**
 * spam/threadWindow.ts - Seuil de l'anti-spam des fils et posts de forum.
 * Aucune dépendance à discord.js : testable.
 */

export const THREAD_SPAM_LIMITS: readonly number[] = [3, 5, 10, 20];
export const THREAD_SPAM_WINDOW_MS = 60_000;
/** Après une rafale, tout nouveau fil du membre est supprimé pendant ce délai. */
export const THREAD_SPAM_FOLLOWUP_MS = 5 * 60_000;
const MAX_TRACKED = 10_000;

type State<T> = { recent: { item: T; at: number }[]; blockedUntil: number };
const states = new Map<string, State<unknown>>();

export function isThreadBlocked(key: string, now: number): boolean {
  return (states.get(key)?.blockedUntil ?? 0) > now;
}

/**
 * Enregistre un fil. `items` = les fils à supprimer (vide tant que le seuil
 * n'est pas atteint), `burst` = ce fil vient de déclencher la rafale.
 */
export function trackThread<T>(key: string, item: T, limit: number, now: number): { burst: boolean; items: T[] } {
  if (isThreadBlocked(key, now)) return { burst: false, items: [item] };

  const state = (states.get(key) as State<T> | undefined) ?? { recent: [], blockedUntil: 0 };
  state.recent = state.recent.filter((entry) => entry.at > now - THREAD_SPAM_WINDOW_MS);
  state.recent.push({ item, at: now });
  states.delete(key); // réinsère en fin de Map : les plus anciennes sortent d'abord
  states.set(key, state);
  if (states.size > MAX_TRACKED) states.delete(states.keys().next().value as string);

  if (state.recent.length < limit) return { burst: false, items: [] };

  const items = state.recent.map((entry) => entry.item);
  state.recent = [];
  state.blockedUntil = now + THREAD_SPAM_FOLLOWUP_MS;
  return { burst: true, items };
}

export function resetThreadWindows(): void {
  states.clear();
}
