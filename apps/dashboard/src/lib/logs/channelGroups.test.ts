import { describe, expect, test } from 'bun:test';
import { resolveChannelOptions } from './channelGroups';

const server = {
  channels: [{ id: '1', name: 'général', type: 'text', parentId: 'c', mention: '<#1>' }],
  voice: [{ id: '2', name: 'Salon', mention: '<#2>' }],
  categories: [{ id: 'c', name: 'Accueil' }],
};

describe('resolveChannelOptions', () => {
  test('rend type et catégorie aux salons, vocaux, catégories et mentions', () => {
    const out = resolveChannelOptions([{ id: '<#1>' }, { id: '2' }, { id: 'c' }], server);
    expect(out?.map((c) => [c.id, c.type, c.parentId])).toEqual([
      ['<#1>', 'text', 'c'],
      ['2', 'voice', undefined],
      ['c', 'category', undefined],
    ]);
  });

  test("laisse le composant générique dès qu'une option n'est pas un salon", () => {
    expect(resolveChannelOptions([{ id: '1' }, { id: 'role' }], server)).toBeNull();
    expect(resolveChannelOptions([], server)).toBeNull();
  });
});
