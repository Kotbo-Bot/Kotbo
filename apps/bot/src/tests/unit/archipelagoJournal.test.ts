import { describe, expect, test } from 'bun:test';
import { journalLines, type Journal } from '../../services/features/archipelago/archipelagoJournal.js';

const quiet: Journal = { townStage: null, krakenHits: [], raiders: [], islands: [] };
const read = (over: Partial<Journal>, locale: 'fr' | 'en' = 'fr') => journalLines({ ...quiet, ...over }, (id) => id.toUpperCase(), (stage) => `etape-${stage}`, locale);

describe('journal de bord', () => {
  test('rien ne s affiche quand rien ne s est passé', () => {
    expect(read({})).toEqual([]);
  });

  test('compte les faits et nomme leurs auteurs, les plus actifs d abord', () => {
    const lines = read({ islands: ['ana', 'lea', 'lea'] });
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('**3**');
    expect(lines[1]).toContain('(LEA, ANA)');
  });

  test('au-delà de trois auteurs, les autres sont comptés', () => {
    expect(read({ krakenHits: ['a', 'b', 'c', 'd', 'e'] })[1]).toContain('(A, B, C +2)');
  });

  test('trois lignes au plus, la ville qui grandit en tête', () => {
    const lines = read({ townStage: 2, krakenHits: ['a'], raiders: ['b'], islands: ['c'] });
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('etape-2');
    expect(lines.join()).not.toContain('Îles');
  });

  test('se lit dans les deux langues', () => {
    expect(read({ islands: ['a'] }, 'en')).not.toEqual(read({ islands: ['a'] }));
  });
});
