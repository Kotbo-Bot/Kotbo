/**
 * Cloisonnement du staff : la personne désignée responsable d'un pôle ne gère
 * que les membres de ce pôle et de ses sous-pôles. Partagé par l'API, qui
 * refuse, et le dashboard, qui ne propose pas ce qui serait refusé.
 */
export interface PoleNode {
  id: string;
  parentHierarchyId?: string | null;
  responsableUserId?: string | null;
}

/** `null` : la personne ne dirige aucun pôle, rien ne la cloisonne. */
export function managedPoleIds(poles: readonly PoleNode[], userId: string | null | undefined): Set<string> | null {
  const scope = new Set(poles.filter((pole) => !!userId && pole.responsableUserId === userId).map((pole) => pole.id));
  if (scope.size === 0) return null;
  // Un Set se parcourt avec ses ajouts : les sous-pôles de tout niveau suivent, sans boucle sur un cycle.
  for (const id of scope) {
    for (const pole of poles) if (pole.parentHierarchyId === id) scope.add(pole.id);
  }
  return scope;
}

export function isInPoleScope(scope: Set<string> | null, poleIds: ReadonlyArray<string | null | undefined>): boolean {
  return scope === null || poleIds.some((id) => !!id && scope.has(id));
}
