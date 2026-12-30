import { describe, it, expect } from 'bun:test';
import { topBlockedWords } from '../../services/moderation/censorship.js';

const event = (over: Partial<Parameters<typeof topBlockedWords>[0][number]>) => ({
  ruleName: 'R', keyword: null, matchedContent: null, content: null, ...over,
});

describe('topBlockedWords', () => {
  it('compte le mot écrit par le membre, pas le motif de la règle', () => {
    const rows = topBlockedWords([
      event({ keyword: '*pata*', matchedContent: 'pata', content: 'Des Patates, chaudes' }),
      event({ keyword: '*pata*', matchedContent: 'pata', content: 'patates' }),
      event({ keyword: 'zut', content: 'zut alors' }),
    ]);
    expect(rows).toEqual([
      { word: 'patates', ruleName: 'R', count: 2 },
      { word: 'zut', ruleName: 'R', count: 1 },
    ]);
  });

  it('ignore ce qui ne désigne aucun mot et respecte la limite', () => {
    expect(topBlockedWords([event({}), event({ keyword: '*abc*' })])).toEqual([]);
    expect(topBlockedWords([event({ keyword: 'a' }), event({ keyword: 'b' })], 1)).toHaveLength(1);
  });
});
