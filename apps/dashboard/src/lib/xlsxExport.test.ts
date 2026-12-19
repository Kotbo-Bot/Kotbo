import { describe, expect, test } from 'bun:test';
import * as XLSX from 'xlsx';
import { splitLongCells } from './xlsxExport';

describe('splitLongCells', () => {
  test('répartit un texte trop long sans rien perdre, et le classeur s\'écrit', () => {
    const long = '😀'.repeat(40_000);
    const row = splitLongCells({ key: 'a', value: long });
    const parts = Object.keys(row).filter((k) => k.startsWith('value')).map((k) => row[k] as string);
    expect(parts.join('')).toBe(long);
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(32767);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet([row]), 's');
    expect(() => XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })).not.toThrow();
  });

  test('laisse les autres cellules intactes', () => {
    expect(splitLongCells({ a: 'x', b: 1, c: null })).toEqual({ a: 'x', b: 1, c: null });
  });
});
