import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

const writes: Array<[string, ...unknown[]]> = [];
const mockDb = {
  guild: { findUnique: mock(async () => ({ id: 'g1', analyticsEnabled: true })) },
  $executeRawUnsafe: mock(async (sql: string, ...params: unknown[]) => {
    writes.push([sql, ...params]);
    return 0;
  }),
};
for (const dbPath of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, dbPath), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { trackReceivedReaction, trackRoleGains, flushAllAnalyticsStats } = await import('../../services/analytics/analyticsService.js');

const rows = (table: string) => writes.filter(([sql]) => sql.includes(table)).map(([, ...params]) => params);

describe('compteurs membres du Wrapped', () => {
  test('réactions reçues : ni les siennes, ni les bots, ni les auteurs inconnus, retraits déduits', async () => {
    const reaction = { guildId: 'g1', userId: 'lecteur', messageAuthorId: 'auteur' };
    await trackReceivedReaction(reaction, 1);
    await trackReceivedReaction(reaction, 1);
    await trackReceivedReaction(reaction, 1);
    await trackReceivedReaction(reaction, -1);
    await trackReceivedReaction({ ...reaction, userId: 'auteur' }, 1);
    await trackReceivedReaction({ ...reaction, messageAuthorIsBot: true }, 1);
    await trackReceivedReaction({ guildId: 'g1', userId: 'lecteur' }, 1);
    await trackRoleGains('g1', 'auteur', ['r1', 'r2']);
    await flushAllAnalyticsStats();

    const gains = rows('member_gain_daily_stats');
    expect(gains).toHaveLength(1);
    // guildId, userId, dateKey, xpGained, coinsGained, itemsCrafted, reactionsReceived
    expect(gains[0]!.filter((_, i) => i !== 2)).toEqual(['g1', 'auteur', 0, 0, 0, 2]);
    expect(rows('member_role_gains')[0]!.filter((value) => value === 'r1' || value === 'r2')).toEqual(['r1', 'r2']);
  });
});
