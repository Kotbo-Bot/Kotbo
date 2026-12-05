import { describe, expect, test } from 'bun:test';
import { flatTabs, groupTabs } from './groups';

const spec = [
  { id: 'a', label: 'A', tabs: ['resume'] },
  { id: 'b', label: 'B', tabs: ['notes', 'logs'] },
  { id: 'c', label: 'C', tabs: ['identite'] },
];
const tab = (id: string) => ({ id, label: id });

describe('groupes d’une fiche', () => {
  test('garde l’ordre choisi par la disposition à l’intérieur d’un groupe', () => {
    const groups = groupTabs(['resume', 'logs', 'notes', 'identite'].map(tab), spec);
    expect(groups.map((g) => g.id)).toEqual(['a', 'b', 'c']);
    expect(groups[1]!.tabs.map((t) => t.id)).toEqual(['logs', 'notes']);
  });

  test('retire un groupe dont tous les onglets sont masqués', () => {
    expect(groupTabs(['resume', 'identite'].map(tab), spec).map((g) => g.id)).toEqual(['a', 'c']);
  });

  test('un onglet inconnu du classement rejoint le dernier groupe, aucun ne se perd', () => {
    const groups = groupTabs(['resume', 'extra', 'identite'].map(tab), spec);
    expect(flatTabs(groups).map((t) => t.id)).toEqual(['resume', 'extra', 'identite']);
  });
});
