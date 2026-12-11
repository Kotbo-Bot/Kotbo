import { describe, expect, test } from 'bun:test';
import { formatCsvCell } from './exportData';

describe('formatCsvCell', () => {
  test('échappe les guillemets et joint les listes', () => {
    expect(formatCsvCell('a "b"')).toBe('"a ""b"""');
    expect(formatCsvCell(['x', 'y'])).toBe('"x, y"');
    expect(formatCsvCell(null)).toBe('""');
  });

  test('neutralise les formules, pas les nombres', () => {
    expect(formatCsvCell('=1+1')).toBe(`"'=1+1"`);
    expect(formatCsvCell('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(formatCsvCell(-4)).toBe('"-4"');
    expect(formatCsvCell('+33612345678')).toBe('"+33612345678"');
  });
});
