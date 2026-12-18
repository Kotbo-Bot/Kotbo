/**
 * Changements de statut d'une absence du staff qui intéressent les workflows.
 *
 * « Validée » : l'absence quitte l'attente pour un statut accepté, ou naît
 * acceptée quand le serveur ne demande pas de validation. « Terminée » : une
 * absence acceptée est close ou annulée. Une absence jamais acceptée ne
 * termine rien, et un statut inchangé ne repart pas.
 */
export type AbsenceStatusName = 'PENDING' | 'ACKNOWLEDGED' | 'APPROVED' | 'REJECTED' | 'CANCELED' | 'ENDED';

const ACCEPTED: ReadonlySet<AbsenceStatusName> = new Set(['ACKNOWLEDGED', 'APPROVED']);
const CLOSED: ReadonlySet<AbsenceStatusName> = new Set(['ENDED', 'CANCELED']);

/** `previous` vaut `null` à la création de l'absence. */
export function absenceTransitionEvent(previous: AbsenceStatusName | null, next: AbsenceStatusName): 'approved' | 'ended' | null {
  if (ACCEPTED.has(next) && (previous === null || previous === 'PENDING')) return 'approved';
  if (CLOSED.has(next) && previous !== null && ACCEPTED.has(previous)) return 'ended';
  return null;
}
