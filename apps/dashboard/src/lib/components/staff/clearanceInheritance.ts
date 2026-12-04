/**
 * Habilitations qu'un membre tient de ses grades : chaque grade porte un
 * niveau, valable dans sa hiérarchie ; le niveau général est le plus élevé
 * de tous. Informatif, comme le reste des habilitations.
 */

type Level = { id: string; name: string; rank: number };
type Role = { name: string; hierarchyId?: string | null; clearanceLevelId?: string | null };
type Member = { grade: string; hierarchyGrades?: { hierarchyId: string; grade: string }[] | null };

export type InheritedClearance<L extends Level = Level> = { level: L; roleName: string };

const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

function higher<L extends Level>(current: InheritedClearance<L> | undefined, candidate: InheritedClearance<L>): InheritedClearance<L> {
  return current && current.level.rank >= candidate.level.rank ? current : candidate;
}

export function inheritedClearances<L extends Level>(
  member: Member,
  roles: Role[],
  levels: L[],
): { general: InheritedClearance<L> | null; poles: Record<string, InheritedClearance<L>> } {
  // Les noms de grade sont uniques sur un serveur : le nom suffit à retrouver le grade.
  const gradeNames = [member.grade, ...(member.hierarchyGrades ?? []).map((g) => g.grade)];
  const held = roles.filter((role) => gradeNames.some((name) => sameName(name, role.name)));

  let general: InheritedClearance<L> | undefined;
  const poles: Record<string, InheritedClearance<L>> = {};
  for (const role of held) {
    const level = levels.find((l) => l.id === role.clearanceLevelId);
    if (!level) continue;
    const entry = { level, roleName: role.name };
    general = higher(general, entry);
    if (role.hierarchyId) poles[role.hierarchyId] = higher(poles[role.hierarchyId], entry);
  }
  return { general: general ?? null, poles };
}

export type ClearanceRow<H, L extends Level = Level> = {
  hierarchy: H;
  /** `manual` : niveau posé sur la fiche ; `inherited` : venu d'un grade. */
  source: 'manual' | 'inherited';
  inherited?: InheritedClearance<L>;
};

/**
 * Lignes de la carte d'un membre : seulement les pôles où il a un niveau,
 * hérité ou posé à la main, dans l'ordre des hiérarchies. Les autres pôles
 * restent disponibles pour « Ajouter un accès ».
 */
export function clearanceRows<H extends { id: string }, L extends Level>(
  hierarchies: H[],
  inheritedPoles: Record<string, InheritedClearance<L>>,
  manual: Record<string, string>,
): { rows: ClearanceRow<H, L>[]; addable: H[] } {
  const rows: ClearanceRow<H, L>[] = [];
  const addable: H[] = [];
  for (const hierarchy of hierarchies) {
    const inherited = inheritedPoles[hierarchy.id];
    if (manual[hierarchy.id]) rows.push({ hierarchy, source: 'manual', inherited });
    else if (inherited) rows.push({ hierarchy, source: 'inherited', inherited });
    else addable.push(hierarchy);
  }
  return { rows, addable };
}
