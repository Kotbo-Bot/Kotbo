import { RESTJSONErrorCodes } from 'discord.js';

const GONE = new Set<unknown>([
  RESTJSONErrorCodes.UnknownMember,
  RESTJSONErrorCodes.UnknownUser,
  RESTJSONErrorCodes.UnknownRole,
]);

/**
 * `null` si Discord dit que le membre ou le rôle n'existe plus. Toute autre
 * erreur (panne, réseau) est relancée : elle ne prouve pas une disparition.
 */
export async function fetchOrGone<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (err) {
    if (GONE.has((err as { code?: unknown } | null)?.code)) return null;
    throw err;
  }
}
