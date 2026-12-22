import { describe, expect, test } from 'bun:test';
import { groupChannels, foldText, channelGlyph } from './channelGroups';
import { filterTypes, groupByCategory, matchesQuery, type TypeRow } from './typesFilter';

const labels = { uncategorized: 'Sans catégorie', voice: 'Vocaux' };

describe('groupChannels', () => {
  const categories = [{ id: 'c1', name: 'Staff' }, { id: 'c2', name: 'Vide' }];
  const channels = [
    { id: 'a', name: 'journal-staff', type: 'text', parentId: 'c1' },
    { id: 'b', name: 'général', type: 'text' },
    { id: 'v', name: 'Salon AFK', type: 'voice', parentId: 'c1' },
  ];

  test('catégories, puis sans catégorie, puis vocaux ; les groupes vides disparaissent', () => {
    const groups = groupChannels(channels, categories, '', labels);
    expect(groups.map((g) => g.title)).toEqual(['Staff', 'Sans catégorie', 'Vocaux']);
    expect(groups[2].items.map((c) => c.id)).toEqual(['v']);
  });

  test('recherche sans accent ni casse', () => {
    const groups = groupChannels(channels, categories, 'GENERAL', labels);
    expect(groups.flatMap((g) => g.items.map((c) => c.id))).toEqual(['b']);
  });

  test('sans catégorie connue, le groupe des salons libres n’a pas de titre', () => {
    expect(groupChannels(channels, [], '', labels)[0].title).toBe('');
  });

  test('exclut les salons déjà choisis', () => {
    const ids = groupChannels(channels, categories, '', labels, new Set(['a'])).flatMap((g) => g.items.map((c) => c.id));
    expect(ids).not.toContain('a');
  });

  test('pas de dièse pour un vocal', () => {
    expect(channelGlyph('voice')).toBe('');
    expect(channelGlyph('text')).toBe('#');
    expect(foldText('Sécurité')).toBe('securite');
  });
});

describe('types de journaux', () => {
  const rows: TypeRow[] = [
    { type: 'ban', category: 'moderation', text: 'Bannissement Modération' },
    { type: 'join', category: 'members', text: 'Membre arrivé Membres' },
    { type: 'leave', category: 'members', text: 'Membre parti Membres' },
  ];
  const cfg: Record<string, { enabled: boolean; channelId: string | null }> = {
    ban: { enabled: true, channelId: '1' },
    join: { enabled: true, channelId: null },
    leave: { enabled: false, channelId: null },
  };
  const configOf = (type: string) => cfg[type];

  test('filtre par état', () => {
    expect(filterTypes(rows, configOf, '', 'on').map((r) => r.type)).toEqual(['ban', 'join']);
    expect(filterTypes(rows, configOf, '', 'off').map((r) => r.type)).toEqual(['leave']);
    expect(filterTypes(rows, configOf, '', 'dedicated').map((r) => r.type)).toEqual(['ban']);
  });

  test('un type coupé n’est jamais « salon dédié », même avec un salon', () => {
    expect(filterTypes(rows, () => ({ enabled: false, channelId: '1' }), '', 'dedicated')).toEqual([]);
  });

  test('recherche : tous les mots, sans accent', () => {
    expect(matchesQuery('Membre arrivé Membres', 'arrive membre')).toBe(true);
    expect(matchesQuery('Membre arrivé Membres', 'arrive ban')).toBe(false);
    expect(filterTypes(rows, configOf, 'membre', 'all').map((r) => r.type)).toEqual(['join', 'leave']);
  });

  test('regroupement dans l’ordre des familles', () => {
    const groups = groupByCategory(rows, ['members', 'moderation', 'voice']);
    expect(groups.map((g) => g.category)).toEqual(['members', 'moderation']);
    expect(groups[0].rows).toHaveLength(2);
  });
});
