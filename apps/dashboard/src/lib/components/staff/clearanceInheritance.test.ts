import { describe, expect, test } from 'bun:test';
import { inheritedClearances } from './clearanceInheritance';

const levels = [
  { id: 'n1', name: 'N1', rank: 1 },
  { id: 'n3', name: 'N3', rank: 3 },
  { id: 'n5', name: 'N5', rank: 5 },
];

const roles = [
  { name: 'Ailes de Feu', hierarchyId: 'direction', clearanceLevelId: 'n5' },
  { name: 'Modérateur', hierarchyId: 'mos', clearanceLevelId: 'n3' },
  { name: 'Helper', hierarchyId: 'mos', clearanceLevelId: 'n1' },
  { name: 'Graphiste', hierarchyId: 'com', clearanceLevelId: null },
  { name: 'Staff', hierarchyId: null, clearanceLevelId: 'n1' },
];

describe('inheritedClearances', () => {
  test('chaque pôle prend le niveau du grade porté, le général le plus élevé', () => {
    const result = inheritedClearances(
      { grade: 'Modérateur', hierarchyGrades: [{ hierarchyId: 'direction', grade: 'Ailes de Feu' }] },
      roles,
      levels,
    );

    expect(result.poles).toEqual({
      mos: { level: levels[1], roleName: 'Modérateur' },
      direction: { level: levels[2], roleName: 'Ailes de Feu' },
    });
    expect(result.general).toEqual({ level: levels[2], roleName: 'Ailes de Feu' });
  });

  test('dans un même pôle, le grade au niveau le plus haut l\'emporte', () => {
    const result = inheritedClearances(
      { grade: 'Helper', hierarchyGrades: [{ hierarchyId: 'mos', grade: 'modérateur' }] },
      roles,
      levels,
    );

    expect(result.poles.mos).toEqual({ level: levels[1], roleName: 'Modérateur' });
  });

  test('un grade sans pôle ne compte que pour le général', () => {
    const result = inheritedClearances({ grade: 'Staff', hierarchyGrades: [] }, roles, levels);

    expect(result.poles).toEqual({});
    expect(result.general).toEqual({ level: levels[0], roleName: 'Staff' });
  });

  test('sans grade doté d\'un niveau, rien n\'est hérité', () => {
    const result = inheritedClearances({ grade: 'Graphiste', hierarchyGrades: [] }, roles, levels);

    expect(result).toEqual({ general: null, poles: {} });
  });

  test('un niveau supprimé du catalogue est ignoré', () => {
    const result = inheritedClearances(
      { grade: 'Modérateur', hierarchyGrades: [] },
      [{ name: 'Modérateur', hierarchyId: 'mos', clearanceLevelId: 'disparu' }],
      levels,
    );

    expect(result).toEqual({ general: null, poles: {} });
  });
});
