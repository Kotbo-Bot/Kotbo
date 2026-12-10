/** Cadenas posé devant le pseudo d'un membre en quarantaine. */
export const JAIL_NICK_PREFIX = '🔒 ';

/** Limite Discord d'un surnom de serveur. */
const MAX_NICK_LENGTH = 32;

/**
 * Pseudo avec le cadenas, ramené à 32 caractères sans couper un emoji en deux.
 * Compté en unités UTF-16, plus strict que Discord : le surnom passe toujours.
 */
export function lockedNickname(displayName: string): string {
  if (displayName.startsWith(JAIL_NICK_PREFIX) && displayName.length <= MAX_NICK_LENGTH) return displayName;
  const room = MAX_NICK_LENGTH - JAIL_NICK_PREFIX.length;
  let base = '';
  for (const char of displayName) {
    if (base.length + char.length > room) break;
    base += char;
  }
  return `${JAIL_NICK_PREFIX}${base.trimEnd()}`;
}

export function hasJailLock(nickname: string | null | undefined): boolean {
  return Boolean(nickname?.startsWith(JAIL_NICK_PREFIX));
}
