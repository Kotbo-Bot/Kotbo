import { describe, expect, test } from 'bun:test';
import {
  LOTTERY_WHEEL_MAX_SLICES,
  lotteryWheelEase,
  lotteryWheelSliceOf,
  lotteryWheelSlices,
  lotteryWheelStopTurns,
} from '@kotbo/shared';

const entry = (userId: string, tickets: number) => ({ userId, tickets });

describe('lotteryWheelSlices', () => {
  test('parts proportionnelles aux tickets, plus gros d\'abord, de 0 a 1', () => {
    const slices = lotteryWheelSlices([entry('a', 1), entry('b', 3)]);
    expect(slices.map((slice) => slice.userId)).toEqual(['b', 'a']);
    expect(slices[0]).toMatchObject({ start: 0, end: 0.75, tickets: 3, members: 1 });
    expect(slices[1]).toMatchObject({ start: 0.75, end: 1, tickets: 1, members: 1 });
  });

  test('ignore les entrees sans ticket et renvoie une roue vide sans ticket', () => {
    expect(lotteryWheelSlices([entry('a', 0)])).toEqual([]);
    expect(lotteryWheelSlices([entry('a', 0), entry('b', 2)]).map((slice) => slice.userId)).toEqual(['b']);
  });

  test('regroupe les petites parts en une part Autres, en dernier', () => {
    const slices = lotteryWheelSlices([entry('big', 90), entry('s1', 1), entry('s2', 1), entry('mid', 8)]);
    expect(slices.map((slice) => slice.userId)).toEqual(['big', 'mid', null]);
    expect(slices[2]).toMatchObject({ tickets: 2, members: 2, end: 1 });
  });

  test('une seule petite part reste nommee : pas de part Autres pour un membre', () => {
    const slices = lotteryWheelSlices([entry('big', 99), entry('s1', 1)]);
    expect(slices.map((slice) => slice.userId)).toEqual(['big', 's1']);
  });

  test('borne le nombre de parts nommees', () => {
    const entries = Array.from({ length: 30 }, (_, index) => entry(`u${index}`, 10));
    const slices = lotteryWheelSlices(entries);
    expect(slices).toHaveLength(LOTTERY_WHEEL_MAX_SLICES + 1);
    expect(slices.at(-1)).toMatchObject({ userId: null, members: 30 - LOTTERY_WHEEL_MAX_SLICES });
  });

  test('ordre stable a egalite de tickets', () => {
    const first = lotteryWheelSlices([entry('b', 2), entry('a', 2)]);
    const second = lotteryWheelSlices([entry('a', 2), entry('b', 2)]);
    expect(first.map((slice) => slice.userId)).toEqual(second.map((slice) => slice.userId));
  });
});

describe('lotteryWheelSliceOf', () => {
  const slices = lotteryWheelSlices([entry('big', 90), entry('s1', 1), entry('s2', 1), entry('mid', 8)]);

  test('trouve la part nommee du gagnant', () => {
    expect(lotteryWheelSliceOf(slices, 'mid')?.userId).toBe('mid');
  });

  test('un gagnant regroupe tombe sur la part Autres', () => {
    expect(lotteryWheelSliceOf(slices, 's2')?.userId).toBeNull();
  });

  test('aucune part pour une roue vide', () => {
    expect(lotteryWheelSliceOf([], 'a')).toBeNull();
  });
});

describe('lotteryWheelStopTurns', () => {
  const slices = lotteryWheelSlices([entry('a', 1), entry('b', 3)]);

  test('le pointeur (en haut) finit dans la part visee, loin des bords', () => {
    for (const random of [0, 0.5, 0.999]) {
      for (const slice of slices) {
        const turns = lotteryWheelStopTurns(slice, 4, () => random);
        const under = ((-turns % 1) + 1) % 1;
        const margin = (slice.end - slice.start) * 0.1;
        expect(under).toBeGreaterThan(slice.start + margin);
        expect(under).toBeLessThan(slice.end - margin);
        expect(turns).toBeGreaterThan(3);
      }
    }
  });
});

describe('lotteryWheelEase', () => {
  test('part de 0, finit a 1 et ralentit', () => {
    expect(lotteryWheelEase(0)).toBe(0);
    expect(lotteryWheelEase(1)).toBe(1);
    expect(lotteryWheelEase(0.9) - lotteryWheelEase(0.8)).toBeLessThan(lotteryWheelEase(0.2) - lotteryWheelEase(0.1));
  });
});
