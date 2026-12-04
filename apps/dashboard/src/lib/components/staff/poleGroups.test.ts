import { describe, expect, test } from 'bun:test';
import { poleRows } from './poleGroups';

const poles = [{ id: 'mod' }, { id: 'nuit', parentHierarchyId: 'mod' }, { id: 'vide' }];
const members = [{ id: 'a', poles: ['mod'] }, { id: 'b', poles: ['nuit'] }, { id: 'c', poles: [] as string[] }];
const keys = (collapsed: string[]) => poleRows(poles, members, (m) => m.poles, new Set(collapsed)).map((row) => row.key);

describe('poleRows', () => {
  test('chaque pôle liste ses membres, les sous-pôles à la suite, les sans-pôle à la fin', () => {
    expect(keys([])).toEqual(['pole:mod', 'mod:a', 'pole:nuit', 'nuit:b', 'pole:none', 'none:c']);
  });

  test('replier un pôle replie aussi ses sous-pôles', () => {
    expect(keys(['mod'])).toEqual(['pole:mod', 'pole:none', 'none:c']);
  });

  test('un cycle de parents ne fait disparaître personne', () => {
    const loop = [{ id: 'x', parentHierarchyId: 'y' }, { id: 'y', parentHierarchyId: 'x' }];
    expect(poleRows(loop, [{ id: 'a' }], () => ['y'], new Set()).map((row) => row.key)).toContain('y:a');
  });
});
