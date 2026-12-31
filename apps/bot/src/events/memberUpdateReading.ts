/**
 * Ce qu'une mise à jour de membre Discord signifie pour les workflows, en
 * fonctions pures : le pont vers le bus les applique aux deux états du membre.
 */

/**
 * Échéance d'une exclusion temporaire qui vient d'être posée, ou `null`.
 *
 * Une prolongation ne compte pas : un workflow qui exclut de nouveau un membre
 * déjà exclu reviendrait par Discord, hors du compteur de cascade, et se
 * relancerait sans fin.
 */
export function newTimeoutUntil(oldUntil: number | null, newUntil: number | null, now: number): number | null {
  if (newUntil === null || newUntil <= now) return null;
  const wasActive = oldUntil !== null && oldUntil > now;
  return wasActive ? null : newUntil;
}

/** Le membre boostait et ne booste plus. */
export function stoppedBoosting(oldPremiumSince: Date | null, newPremiumSince: Date | null): boolean {
  return oldPremiumSince !== null && newPremiumSince === null;
}

/** Fin d'une exclusion encore en cours, `null` si elle est absente ou terminée. */
export function activeTimeout(until: number | null, now = Date.now()): number | null {
  return until && until > now ? until : null;
}
