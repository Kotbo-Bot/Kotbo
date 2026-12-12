import { describe, expect, test } from 'bun:test';
import { anonymize, appendSheets, toCsv, toPrintHtml, type ExportSheet } from './exportSheets';

describe('appendSheets', () => {
  test('une feuille par liste, une pour les valeurs seules, rien pour une liste vide', () => {
    const sheets: ExportSheet[] = [];
    appendSheets(sheets, 'activite', { total: 3, series: [{ jour: 'lundi', n: 3 }], vide: [] });
    expect(sheets.map((s) => s.name)).toEqual(['activite_series', 'activite_resume']);
    expect(sheets[1]!.rows).toEqual([{ key: 'total', value: 3 }]);
  });
});

describe('toCsv', () => {
  test('échappe les séparateurs et neutralise les formules', () => {
    const csv = toCsv([{ name: 'a', rows: [{ nom: '=HYPERLINK("x")', note: 'a,b', solde: -4 }] }]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")","a,b",-4`);
  });
});

describe('toPrintHtml', () => {
  test('un pseudo ne peut rien injecter dans le document', () => {
    const html = toPrintHtml([{ name: 'top', rows: [{ nom: '<img src=x onerror=alert(1)>' }] }], 'Mon <serveur>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<serveur>');
    expect(html).toContain('&#60;img');
  });
});

describe('anonymize', () => {
  test('masque les personnes avec un numéro stable, laisse les salons', () => {
    const out = anonymize(
      {
        top: [{ id: '1', name: 'Nova', avatarUrl: 'u', value: 4 }],
        other: [{ userId: '1', displayName: 'Nova', username: 'nova' }, { userId: '2', username: 'yuki' }],
        channels: [{ id: '9', name: 'général', messages: 2 }],
      },
      'Membre',
    ) as Record<string, Array<Record<string, unknown>>>;
    expect(out.top![0]).toEqual({ id: null, name: 'Membre 1', avatarUrl: null, value: 4 });
    expect(out.other![0]).toEqual({ userId: null, displayName: 'Membre 1', username: 'Membre 1' });
    expect(out.other![1]!.username).toBe('Membre 2');
    expect(out.channels![0]!.name).toBe('général');
    expect(JSON.stringify(out)).not.toContain('Nova');
  });
});
