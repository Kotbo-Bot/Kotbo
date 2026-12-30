import { describe, expect, test } from 'bun:test';
import { planStaffRoles, reachableStaffRoleIds } from '../../services/staff/staffGradeRoles';

const staffRoles = [
  { name: 'GAP RH', hierarchyId: 'rh', discordRoleId: 'r-gap' },
  { name: 'Recruteur', hierarchyId: 'rh', discordRoleId: 'r-recruteur' },
  { name: 'Chargé de com', hierarchyId: 'com', discordRoleId: 'r-com' },
  { name: 'Helper', hierarchyId: 'tech', discordRoleId: 'r-helper' },
];
const hierarchies = [
  { id: 'rh', enabled: true, poleRoleId: 'p-rh', isStaff: true },
  { id: 'com', enabled: true, poleRoleId: 'p-com', isStaff: true },
  { id: 'tech', enabled: true, poleRoleId: 'p-tech', isStaff: true },
];
const base = { staffRoles, hierarchies, baseStaffRoleId: 'staff', testStaffRoleId: 'essai', formerStaffRoleId: 'ancien' };

describe('planStaffRoles', () => {
  test('en cumul, chaque grade et chaque pôle gardent leur rôle', () => {
    const plan = planStaffRoles({
      ...base,
      gradeName: 'GAP RH',
      memberGrades: [{ hierarchyId: 'rh', grade: 'GAP RH' }, { hierarchyId: 'com', grade: 'Chargé de com' }],
    });
    expect(plan.add.sort()).toEqual(['p-com', 'p-rh', 'r-com', 'r-gap', 'staff']);
    expect(plan.remove).not.toContain('r-com');
    expect(plan.remove).toContain('r-recruteur');
    expect(plan.remove).toContain('p-tech');
  });

  test("changer de grade dans un pôle retire l'ancien grade de ce pôle seulement", () => {
    const plan = planStaffRoles({
      ...base,
      gradeName: 'Recruteur',
      // La ligne du pôle n'est pas encore à jour : le nouveau grade prime.
      memberGrades: [{ hierarchyId: 'rh', grade: 'GAP RH' }, { hierarchyId: 'com', grade: 'Chargé de com' }],
    });
    expect(plan.remove).toContain('r-gap');
    expect(plan.add).toContain('r-com');
  });

  test("un grade d'essai tenu en parallèle garde le rôle d'essai", () => {
    const plan = planStaffRoles({
      ...base,
      gradeName: 'GAP RH',
      memberGrades: [{ hierarchyId: 'rh', grade: 'GAP RH' }, { hierarchyId: 'tech', grade: 'Helper' }],
    });
    expect(plan.add).toContain('essai');
    expect(plan.remove).not.toContain('essai');
  });
});

describe('reachableStaffRoleIds', () => {
  const reach = (grades: { hierarchyId: string | null; grade: string | null }[]) =>
    reachableStaffRoleIds({ ...base, grades }).sort();

  test('un grade amène son rôle, celui de son pôle et les rôles communs du staff', () => {
    expect(reach([{ hierarchyId: null, grade: ' gap rh ' }])).toEqual(['essai', 'p-rh', 'r-gap', 'staff']);
  });

  test("sans grade précisé, tous ceux de la hiérarchie comptent", () => {
    expect(reach([{ hierarchyId: 'rh', grade: null }])).toEqual(['essai', 'p-rh', 'r-gap', 'r-recruteur', 'staff']);
  });

  test('un grade inconnu amène quand même le rôle du pôle', () => {
    expect(reach([{ hierarchyId: 'com', grade: 'Inconnu' }])).toEqual(['essai', 'p-com', 'staff']);
  });

  test('les grades déjà tenus sont rendus par la même synchronisation', () => {
    expect(reach([{ hierarchyId: 'rh', grade: 'Recruteur' }, { hierarchyId: 'com', grade: 'Chargé de com' }]))
      .toEqual(['essai', 'p-com', 'p-rh', 'r-com', 'r-recruteur', 'staff']);
  });

  test("couvre tout ce que la synchronisation donnerait", () => {
    const memberGrades = [{ hierarchyId: 'com', grade: 'Chargé de com' }];
    const planned = planStaffRoles({ ...base, gradeName: 'Helper', hierarchyId: 'tech', memberGrades }).add;
    const reachable = reach([{ hierarchyId: null, grade: 'Helper' }, ...memberGrades]);
    expect(planned.filter((id) => !reachable.includes(id))).toEqual([]);
  });
});
