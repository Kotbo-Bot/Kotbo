import { describe, expect, test } from 'bun:test';
import {
  GHOST_KEY,
  clashes,
  coveredDays,
  daySpan,
  isBanner,
  lanes,
  minutesAt,
  packBars,
  placeStart,
  selectionRange,
  slotAt,
  slotDate,
  visibleRange,
} from './grid';

const day = new Date(2026, 11, 3);
const at = (d: number, h: number, min = 0) => new Date(2026, 11, d, h, min);

describe('grilles du planning', () => {
  test('position du pointeur, créneaux et sélection', () => {
    expect(minutesAt(148, 100, 96, 0, 120)).toBe(60);
    expect(minutesAt(0, 100, 96, 480, 600)).toBe(480);
    expect(slotAt(599)).toBe(570);
    expect(slotAt(1440)).toBe(1410);
    expect(selectionRange(600, 540)).toEqual({ start: 540, end: 630 });
  });

  test('déplacement : pas de 15 min depuis l’horaire d’origine, borné à la fenêtre', () => {
    expect(placeStart(607, 60)).toBe(600);
    expect(placeStart(611, 60, 10)).toBe(610);
    expect(placeStart(1430, 60)).toBe(1380);
    expect(placeStart(100, 60, 0, 480, 1380)).toBe(480);
    expect(placeStart(-600, 2880)).toBe(-600);
  });

  test('portion d’un bloc dans la journée', () => {
    expect(daySpan({ start: at(2, 22), end: at(3, 1) }, day)).toEqual({ start: 0, end: 60 });
    expect(daySpan({ start: at(3, 23), end: at(4, 2) }, day)).toEqual({ start: 1380, end: 1440 });
    expect(daySpan({ start: at(3, 9), end: at(3, 9) }, day)).toEqual({ start: 540, end: 560 });
    expect(daySpan({ start: at(2, 22), end: at(3, 0) }, day)).toBeNull();
    expect(slotDate(day, 615)).toEqual(at(3, 10, 15));
  });

  test('le fantôme prend la voie libre, même plus long à début égal', () => {
    const items = [{ key: 'a', start: 600, end: 660 }];
    const layout = lanes(items, { start: 600, end: 720 });
    expect(layout.get('a')).toEqual({ col: 0, cols: 2 });
    expect(layout.get(GHOST_KEY)).toEqual({ col: 1, cols: 2 });
    expect(lanes(items, { start: 660, end: 720 }).get(GHOST_KEY)).toEqual({ col: 0, cols: 1 });
  });

  test('titres en conflit : les bords qui se touchent ne comptent pas', () => {
    const items = [
      { title: 'Tri', start: 540, end: 600 },
      { title: 'Appel', start: 630, end: 700 },
    ];
    expect(clashes(items, { start: 600, end: 660 })).toEqual(['Appel']);
  });

  test('jours couverts par une absence en attente', () => {
    const days = [1, 2, 3, 4, 5].map((d) => at(d, 0));
    expect(coveredDays({ start: at(2, 14), end: at(3, 0) }, days).map((d) => d.getDate())).toEqual([2, 3]);
    expect(coveredDays({ start: at(4, 0), end: null }, days).map((d) => d.getDate())).toEqual([4, 5]);
  });

  test('bande : journées entières et blocs à cheval sur deux jours', () => {
    expect(isBanner({ start: at(3, 9), end: at(3, 10), allDay: false })).toBe(false);
    expect(isBanner({ start: at(3, 23), end: at(4, 0), allDay: false })).toBe(false);
    expect(isBanner({ start: at(3, 22), end: at(4, 1), allDay: false })).toBe(true);
    expect(isBanner({ start: at(3, 0), end: at(3, 0), allDay: true })).toBe(true);
  });

  test('bande : tri par début puis longueur, coupe aux jours visibles, lignes réutilisées', () => {
    const days = [2, 3, 4, 5].map((d) => at(d, 0));
    const bar = (id: string, from: number, to: number) => ({ id, start: at(from, 0), end: at(to, 23, 59) });
    const bars = packBars([bar('court', 2, 2), bar('long', 2, 3), bar('suite', 4, 9), bar('avant', 1, 2), bar('hors', 8, 9)], days);
    expect(bars.map((b) => [b.item.id, b.from, b.to, b.row, b.before, b.after])).toEqual([
      ['avant', 0, 0, 0, true, false],
      ['long', 0, 1, 1, false, false],
      ['court', 0, 0, 2, false, false],
      ['suite', 2, 3, 0, false, true],
    ]);
  });

  test('plage de la frise', () => {
    expect(visibleRange([])).toEqual({ start: 480, end: 1380 });
    expect(visibleRange([{ start: 390, end: 1425 }])).toEqual({ start: 360, end: 1440 });
  });
});
