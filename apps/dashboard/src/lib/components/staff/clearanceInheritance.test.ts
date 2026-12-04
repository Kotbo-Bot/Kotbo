import { describe, expect, test } from 'bun:test';
import { clearanceRows, inheritedClearances } from './clearanceInheritance';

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

describe('clearanceRows', () => {
  const hierarchies = [
    { id: 'direction', name: 'Direction' },
    { id: 'mos', name: 'Pôle MOS' },
    { id: 'com', name: 'Pôle COM' },
    { id: 'rh', name: 'Pôle RH' },
  ];
  const inheritedPoles = { mos: { level: levels[1], roleName: 'Modérateur' } };

  test('ne montre que les pôles hérités ou posés à la main, dans l\'ordre des hiérarchies', () => {
    const { rows } = clearanceRows(hierarchies, inheritedPoles, { com: 'n1', direction: 'n5' });

    expect(rows.map((row) => [row.hierarchy.id, row.source])).toEqual([
      ['direction', 'manual'],
      ['mos', 'inherited'],
      ['com', 'manual'],
    ]);
  });

  test('un niveau posé à la main sur un pôle hérité reste une seule ligne, à la main', () => {
    const { rows } = clearanceRows(hierarchies, inheritedPoles, { mos: 'n5' });

    expect(rows).toEqual([{ hierarchy: hierarchies[1], source: 'manual', inherited: inheritedPoles.mos }]);
  });

  test('une valeur vide ne compte pas comme posée à la main', () => {
    const { rows } = clearanceRows(hierarchies, {}, { rh: '' });

    expect(rows).toEqual([]);
  });

  test('on peut ajouter un accès aux pôles qui ne sont pas encore listés', () => {
    const { addable } = clearanceRows(hierarchies, inheritedPoles, { com: 'n1' });

    expect(addable.map((h) => h.id)).toEqual(['direction', 'rh']);
  });
});
