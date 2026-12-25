import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

const executed: Array<{ sql: string; cutoff: string }> = [];
let fullBatchesLeft = 0;
beforeEach(() => {
  executed.length = 0;
  fullBatchesLeft = 0;
});
const mockDb = {
  $executeRawUnsafe: mock(async (sql: string, cutoff: string) => {
    executed.push({ sql, cutoff });
    if (sql.includes('row_number()')) return 7;
    if (sql.includes('"guild_hourly_stats"') && fullBatchesLeft > 0) {
      fullBatchesLeft--;
      return 20_000;
    }
    return 3;
  }),
};
for (const dbPath of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, dbPath), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { pruneOldStats } = await import('../../services/analytics/statsRetentionService.js');

describe('pruneOldStats', () => {
  test('purge chaque table par lots, avec une date limite UTC', async () => {
    fullBatchesLeft = 1;
    const total = await pruneOldStats(800);
    const [trim, ...purges] = executed;

    expect(trim!.sql).toContain('row_number()');
    expect(purges).toHaveLength(16);
    expect(purges[0]!.sql).toContain('"guild_hourly_stats"');
    expect(purges[1]).toEqual(purges[0]);
    expect(new Set(purges.map((e) => e.cutoff)).size).toBe(1);
    expect(total).toBe(7 + 20_000 + 15 * 3);
    expect(executed.every((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.cutoff))).toBe(true);
    expect(purges.every((e) => e.sql.includes('"dateKey" < $1'))).toBe(true);
  });

  test('borne le traitement des gros volumes à 100 lots et passe aux autres tables', async () => {
    fullBatchesLeft = 101;
    const total = await pruneOldStats();
    expect(executed.filter((e) => e.sql.includes('"guild_hourly_stats"'))).toHaveLength(100);
    expect(total).toBe(7 + 100 * 20_000 + 14 * 3);
  });

  test('ne touche jamais aux tables de cumul historique', async () => {
    await pruneOldStats();
    const sql = executed.map((e) => e.sql).join('\n');
    expect(sql).not.toContain('member_daily_stats"');
    expect(sql).not.toContain('guild_daily_stats');
    expect(sql).not.toContain('channel_daily_stats"');
  });
});
