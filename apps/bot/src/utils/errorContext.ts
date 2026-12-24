/** Qui et où, pour rattacher une erreur à un serveur sans passer l'information à chaque `logger.error`. */
import { AsyncLocalStorage } from 'node:async_hooks';

// shortcut: un minuteur créé pendant un événement hérite de son contexte ; à isoler si un traitement groupé se retrouve attribué à un seul serveur.
export const errorContext = new AsyncLocalStorage<{ guildId?: string | null; userId?: string | null }>();

type UserBearing = { user?: { id?: unknown } | null; author?: { id?: unknown } | null };

export function resolveEventUserId(args: unknown[]): string | null {
  for (const arg of args) {
    if (!arg || typeof arg !== 'object') continue;
    const bearing = arg as UserBearing;
    const id = bearing.user?.id ?? bearing.author?.id;
    if (typeof id === 'string') return id;
  }
  return null;
}
