/** Annuaire groupé : l'arbre des pôles mis à plat en lignes, les sections repliées omises. */
export interface DirectoryPole {
  id: string;
  parentHierarchyId?: string | null;
}

export type DirectoryRow<P, M> =
  | { kind: 'pole'; key: string; pole: P | null; poleId: string; depth: number; count: number; collapsed: boolean }
  | { kind: 'member'; key: string; member: M; depth: number };

/** Identifiant de la section des membres rattachés à aucun pôle. */
export const NO_POLE = 'none';

/** Le seul pôle où montrer quelqu'un : celui de son grade principal, sinon le premier dans l'ordre. */
export function onePole(poles: readonly DirectoryPole[], ids: readonly string[], primary: string | null | undefined): string[] {
  const pick = poles.find((pole) => pole.id === primary && ids.includes(pole.id)) ?? poles.find((pole) => ids.includes(pole.id));
  return pick ? [pick.id] : [];
}

export function poleRows<P extends DirectoryPole, M extends { id: string }>(
  poles: readonly P[],
  members: readonly M[],
  polesOf: (member: M) => readonly string[],
  collapsed: ReadonlySet<string>,
): DirectoryRow<P, M>[] {
  const known = new Set(poles.map((pole) => pole.id));
  const direct = new Map<string, M[]>();
  for (const member of members) {
    const ids = [...new Set(polesOf(member))].filter((id) => known.has(id));
    for (const id of ids.length ? ids : [NO_POLE]) {
      const list = direct.get(id);
      if (list) list.push(member);
      else direct.set(id, [member]);
    }
  }

  const children = (id: string) => poles.filter((pole) => pole.parentHierarchyId === id);
  /** Personnes d'un pôle et de ses sous-pôles, comptées une fois. */
  const people = (id: string, seen = new Set<string>()): Set<M> => {
    if (seen.has(id)) return new Set();
    seen.add(id);
    return new Set([...(direct.get(id) ?? []), ...children(id).flatMap((child) => [...people(child.id, seen)])]);
  };

  const rows: DirectoryRow<P, M>[] = [];
  const visited = new Set<string>();
  const walk = (pole: P | null, poleId: string, depth: number, hidden: boolean) => {
    if (visited.has(poleId)) return;
    visited.add(poleId);
    const count = pole ? people(poleId).size : (direct.get(poleId)?.length ?? 0);
    const closed = collapsed.has(poleId);
    if (!hidden && count > 0) {
      rows.push({ kind: 'pole', key: `pole:${poleId}`, pole, poleId, depth, count, collapsed: closed });
      if (!closed) {
        for (const member of direct.get(poleId) ?? []) rows.push({ kind: 'member', key: `${poleId}:${member.id}`, member, depth });
      }
    }
    for (const child of children(poleId)) walk(child, child.id, depth + 1, hidden || closed);
  };

  for (const pole of poles) {
    if (!pole.parentHierarchyId || !known.has(pole.parentHierarchyId)) walk(pole, pole.id, 0, false);
  }
  // Des pôles qui se désignent mutuellement comme parents n'ont pas de racine : ils restent visibles.
  for (const pole of poles) walk(pole, pole.id, 0, false);
  walk(null, NO_POLE, 0, false);
  return rows;
}
