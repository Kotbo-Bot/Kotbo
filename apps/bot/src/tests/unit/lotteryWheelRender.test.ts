import { describe, expect, test } from 'bun:test';
import { renderLotteryWheel } from '../../services/features/lotteryWheel.js';

const known = new Map([
  ['a', { name: 'Alice', avatarUrl: null }],
  ['b', { name: 'Bob', avatarUrl: 'https://evil.example/b.png' }],
]);
const people = async () => known;

describe('renderLotteryWheel', () => {
  test('produit un GIF anime quand il y a un gagnant', async () => {
    const gif = await renderLotteryWheel({
      entries: [{ userId: 'a', tickets: 3 }, { userId: 'b', tickets: 1 }],
      winnerId: 'b',
      people,
      othersLabel: (count) => `Autres (${count})`,
      random: () => 0.5,
    });
    expect(gif).not.toBeNull();
    expect(gif!.subarray(0, 6).toString('latin1')).toBe('GIF89a');
    expect(gif!.length).toBeLessThan(2_000_000);
  });

  test('rien a dessiner sans ticket ni gagnant connu', async () => {
    const base = { people, othersLabel: (count: number) => `${count}`, random: () => 0.5 };
    expect(await renderLotteryWheel({ ...base, entries: [], winnerId: 'a' })).toBeNull();
  });
});
