/**
 * Auteur d'un log avancé : un pseudo seul, ou un pseudo et son identifiant.
 *
 * Le journal du dashboard ne rend un auteur cliquable que s'il trouve son
 * identifiant, écrit `pseudo (<@id>)`. Sans lui, « Rôle créé » ou « Salon
 * supprimé » affichaient un auteur qu'on ne pouvait pas ouvrir.
 *
 * `reason` est la raison saisie par l'auteur dans Discord (journal d'audit) :
 * `sendLogEmbed` l'ajoute au log quand l'embed n'en montre pas déjà une.
 */
export type LogExecutor = string | { tag: string; id: string; reason?: string | null } | null | undefined;

/** Pseudo seul, pour l'en-tête de l'embed. */
export function executorTag(executor: LogExecutor): string | null {
  if (!executor) return null;
  return typeof executor === 'string' ? executor : executor.tag;
}

/** Identifiant de l'auteur, quand il est connu. */
export function executorId(executor: LogExecutor): string | null {
  return executor && typeof executor === 'object' ? executor.id : null;
}

/** Raison donnée par l'auteur, quand il en a donné une. */
export function executorReason(executor: LogExecutor): string | null {
  const reason = executor && typeof executor === 'object' ? executor.reason?.trim() : null;
  return reason || null;
}

/** Auteur inscrit au journal d'audit, identifiant compris quand il est connu. */
export function executorAuditUser(executor: LogExecutor): string {
  if (!executor) return 'Système';
  return typeof executor === 'string' ? executor : `${executor.tag} (<@${executor.id}>)`;
}
