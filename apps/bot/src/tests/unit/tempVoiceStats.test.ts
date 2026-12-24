import { describe, expect, test } from 'bun:test';
import { aggregateTempVoiceStats } from '../../services/analytics/tempVoiceStats.js';

const now = new Date('2026-12-20T12:00:00Z');
const row = (ownerId: string, created: string, deleted: string | null, parentName: string | null = 'Vocaux') => ({
  ownerId,
  ownerName: `nom-${ownerId}`,
  parentName,
  createdAt: new Date(created),
  deletedAt: deleted ? new Date(deleted) : null,
});

describe('aggregateTempVoiceStats', () => {
  test('compte par jour, créateur et catégorie, durée sur les salons fermés', () => {
    const stats = aggregateTempVoiceStats(
      [
        row('a', '2026-12-20T10:00:00Z', '2026-12-20T10:30:00Z'),
        row('a', '2026-12-19T10:00:00Z', '2026-12-19T11:30:00Z'),
        row('b', '2026-12-19T23:59:00Z', null, null),
        row('c', '2026-12-13T10:00:00Z', null),
      ],
      7,
      now,
    );
    expect(stats.created).toBe(3);
    expect(stats.creators).toBe(2);
    expect(stats.avgMinutes).toBe(60);
    expect(stats.perDay).toHaveLength(7);
    expect(stats.perDay.at(-2)).toEqual({ date: '2026-12-19', count: 2 });
    expect(stats.topCreators[0]).toEqual({ id: 'a', name: 'nom-a', count: 2 });
    expect(stats.categories).toEqual([{ name: 'Vocaux', count: 2 }, { name: null, count: 1 }]);
  });

  test('aucune création : pas de durée moyenne', () => {
    expect(aggregateTempVoiceStats([], 7, now).avgMinutes).toBeNull();
  });
});
