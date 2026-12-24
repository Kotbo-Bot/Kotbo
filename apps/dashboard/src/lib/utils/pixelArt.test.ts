import { describe, expect, test } from 'bun:test';
import { pixelRuns } from './pixelArt';

const palette = { R: '#f00', B: '#00f' };

describe('pixelRuns', () => {
  test('fusionne les pixels voisins de même couleur en une seule bande', () => {
    expect(pixelRuns([{ x: 0, y: 0, rows: ['RRB'] }], palette)).toEqual([
      { x: 0, y: 0, width: 2, fill: '#f00' },
      { x: 2, y: 0, width: 1, fill: '#00f' },
    ]);
  });

  test('ignore les points transparents et décale chaque calque', () => {
    expect(pixelRuns([{ x: 3, y: 2, rows: ['.R', 'B.'] }], palette)).toEqual([
      { x: 4, y: 2, width: 1, fill: '#f00' },
      { x: 3, y: 3, width: 1, fill: '#00f' },
    ]);
  });

  test('superpose les calques dans l’ordre donné', () => {
    expect(pixelRuns([{ x: 0, y: 0, rows: ['R'] }, { x: 1, y: 0, rows: ['B'] }], palette)).toEqual([
      { x: 0, y: 0, width: 1, fill: '#f00' },
      { x: 1, y: 0, width: 1, fill: '#00f' },
    ]);
  });
});
