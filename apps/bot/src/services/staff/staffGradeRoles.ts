/** Calcul des rôles Discord d'un membre du staff, sans accès à Discord ni à la base. */

export interface StaffRolePlanInput {
  gradeName: string;
  hierarchyId?: string | null;
  /** Tous les grades tenus par le membre : en cumul, chacun garde son rôle. */
  memberGrades: { hierarchyId: string; grade: string }[];
  staffRoles: { name: string; hierarchyId: string | null; discordRoleId: string | null }[];
  hierarchies: { id: string; enabled: boolean; poleRoleId: string | null; isStaff: boolean }[];
  baseStaffRoleId?: string | null;
  testStaffRoleId?: string | null;
  formerStaffRoleId?: string | null;
}

const isTestGradeName = (name: string) => /test|helper/i.test(name);

export function planStaffRoles(input: StaffRolePlanInput): { add: string[]; remove: string[] } {
  const { gradeName, hierarchyId, memberGrades, staffRoles, hierarchies } = input;

  const sameName = staffRoles.filter(r => r.name.toLowerCase() === gradeName.toLowerCase());
  // Homonymes entre hiérarchies : on prend celui de la hiérarchie demandée, jamais le premier venu.
  const target = sameName.find(r => hierarchyId && r.hierarchyId === hierarchyId)
    ?? (sameName.length === 1 ? sameName[0] : undefined);

  // Grades tenus dans d'autres hiérarchies. Celui de la hiérarchie visée est remplacé par `target`.
  const parallel = memberGrades.filter(g => g.hierarchyId !== target?.hierarchyId);
  const parallelRoleIds = parallel
    .map(g => staffRoles.find(r => r.hierarchyId === g.hierarchyId && r.name === g.grade)?.discordRoleId)
    .filter((id): id is string => !!id);

  const memberHierarchyIds = new Set(memberGrades.map(g => g.hierarchyId));
  if (hierarchyId) memberHierarchyIds.add(hierarchyId);
  const poleRoleIds = hierarchies
    .filter(h => h.enabled && h.poleRoleId && memberHierarchyIds.has(h.id))
    .map(h => h.poleRoleId!);

  // Un pôle hors staff (bénévoles) ne donne ni rôle staff ni rôle d'essai.
  const offStaff = new Set(hierarchies.filter(h => !h.isStaff).map(h => h.id));
  const isStaffPerson = !offStaff.has(target?.hierarchyId ?? '')
    || memberGrades.some(g => !offStaff.has(g.hierarchyId));
  const onTrial = isStaffPerson && [gradeName, ...parallel.map(g => g.grade)].some(isTestGradeName);

  const add = [...parallelRoleIds];
  if (target?.discordRoleId) add.push(target.discordRoleId);
  if (isStaffPerson && input.baseStaffRoleId) add.push(input.baseStaffRoleId);
  add.push(...poleRoleIds);
  if (onTrial && input.testStaffRoleId) add.push(input.testStaffRoleId);

  const kept = new Set(add);
  const remove = [
    ...staffRoles.map(r => r.discordRoleId),
    ...hierarchies.map(h => h.poleRoleId),
  ].filter((id): id is string => !!id && !kept.has(id));

  if (!onTrial && input.testStaffRoleId) remove.push(input.testStaffRoleId);
  if (!isStaffPerson && input.baseStaffRoleId) remove.push(input.baseStaffRoleId);
  // De retour dans le staff : il n'est plus « ancien staff »
  if (isStaffPerson && input.formerStaffRoleId) remove.push(input.formerStaffRoleId);

  return { add: [...new Set(add)], remove: [...new Set(remove)] };
}

/**
 * Tous les rôles que ces grades peuvent faire donner, y compris quand le nom est
 * ambigu ou absent : sert à demander un accord avant, jamais à attribuer.
 * `grade` nul vaut « n'importe quel grade », `hierarchyId` nul « toute hiérarchie ».
 */
export function reachableStaffRoleIds(
  input: Pick<StaffRolePlanInput, 'staffRoles' | 'hierarchies' | 'baseStaffRoleId' | 'testStaffRoleId'> & {
    grades: { hierarchyId: string | null; grade: string | null }[];
  },
): string[] {
  const { grades, staffRoles, hierarchies } = input;
  const normalize = (name: string) => name.trim().toLowerCase();
  const matching = staffRoles.filter((role) => grades.some((wanted) =>
    (wanted.grade === null || normalize(role.name) === normalize(wanted.grade))
    && (wanted.hierarchyId === null || role.hierarchyId === wanted.hierarchyId)));

  const hierarchyIds = new Set([...matching, ...grades].map((entry) => entry.hierarchyId));
  const ids = [
    ...matching.map((role) => role.discordRoleId),
    ...hierarchies.filter((h) => h.enabled && hierarchyIds.has(h.id)).map((h) => h.poleRoleId),
    input.baseStaffRoleId,
    input.testStaffRoleId,
  ];
  return [...new Set(ids.filter((id): id is string => !!id))];
}
