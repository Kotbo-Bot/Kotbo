import { describe, expect, it } from 'bun:test';
import { matchKbArticles, parseKbArticleInput } from '../../services/features/ticketKbService.js';

const article = (over: Partial<Parameters<typeof matchKbArticles>[0][number]> = {}) => ({
  title: 'Comment obtenir un remboursement', keywords: ['remboursement', 'rembourser'], ticketTypeIds: [], enabled: true, position: 0, ...over,
});

describe('suggestion d\'articles', () => {
  it('un mot-clé suffit, sans tenir compte des accents ni de la casse', () => {
    expect(matchKbArticles([article()], 'Je voudrais un REMBOURSEMENT svp', null)).toHaveLength(1);
    expect(matchKbArticles([article({ keywords: ['réinitialiser'] })], 'je veux reinitialiser mon mot de passe', null)).toHaveLength(1);
  });

  it('trois mots du titre suffisent aussi, un seul non', () => {
    const noKeyword = article({ keywords: [] });
    expect(matchKbArticles([noKeyword], 'comment obtenir mon remboursement', null)).toHaveLength(1);
    expect(matchKbArticles([noKeyword], 'je cherche mon remboursement', null)).toHaveLength(0);
  });

  it('respecte le type de ticket et l\'activation', () => {
    const limited = article({ ticketTypeIds: ['achat'] });
    expect(matchKbArticles([limited], 'remboursement', 'achat')).toHaveLength(1);
    expect(matchKbArticles([limited], 'remboursement', 'autre')).toHaveLength(0);
    expect(matchKbArticles([limited], 'remboursement', null)).toHaveLength(0);
    expect(matchKbArticles([article({ enabled: false })], 'remboursement', null)).toHaveLength(0);
  });

  it('trie par pertinence, puis par position, et en garde trois', () => {
    const list = [
      article({ title: 'A', keywords: ['aide'], position: 2 }),
      article({ title: 'B', keywords: ['aide', 'urgent'], position: 5 }),
      article({ title: 'C', keywords: ['aide'], position: 1 }),
      article({ title: 'D', keywords: ['aide'], position: 3 }),
    ];
    expect(matchKbArticles(list, 'aide urgent', null).map((a) => a.title)).toEqual(['B', 'C', 'A']);
  });

  it('un texte vide ne propose rien', () => {
    expect(matchKbArticles([article()], '   ', null)).toEqual([]);
  });
});

describe('validation d\'un article', () => {
  it('exige un titre et un contenu', () => {
    expect('error' in parseKbArticleInput({ title: ' ', content: 'x' })).toBe(true);
    expect('error' in parseKbArticleInput({ title: 'T', content: '' })).toBe(true);
  });

  it('borne les listes et retire les doublons', () => {
    const parsed = parseKbArticleInput({ title: 'T', content: 'C', keywords: ['a', 'a', ' b ', 5, ''], position: -3 });
    expect('data' in parsed && parsed.data).toMatchObject({ keywords: ['a', 'b'], position: 0, enabled: true });
  });

  it('une modification partielle garde le reste de l\'article', () => {
    const base = { title: 'T', content: 'C', keywords: ['k'], category: 'Aide', ticketTypeIds: ['x'], enabled: false, position: 4 };
    const parsed = parseKbArticleInput({ enabled: true }, base);
    expect('data' in parsed && parsed.data).toEqual({ ...base, enabled: true });
  });
});
