import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

const writes: unknown[][] = [];
const mockDb = {
  guild: { findUnique: mock(async () => ({ id: 'g1', analyticsEnabled: true })) },
  $executeRawUnsafe: mock(async (sql: string, ...params: unknown[]) => {
    if (sql.includes('voice_co_presence_daily_stats')) writes.push(params);
    return 0;
  }),
};
for (const dbPath of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, dbPath), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}
const moduleGate = path.resolve(import.meta.dir, '../../services/core/moduleGate');
for (const file of [`${moduleGate}.ts`, `${moduleGate}.js`]) {
  mock.module(file, () => ({ isModuleEnabled: async () => true }));
}

const { trackVoiceTogether, flushAllAnalyticsStats } = await import('../../services/analytics/analyticsService.js');
const { sampleVoiceCoPresence, MAX_PAIRED_MEMBERS } = await import('../../services/analytics/voiceCoPresenceService.js');

const channel = (id: string, members: Array<[string, boolean?]>) => [id, {
  id,
  isVoiceBased: () => true,
  members: new Map(members.map(([userId, bot]) => [userId, { id: userId, user: { bot: Boolean(bot) } }])),
}] as const;

describe('vocal partagé', () => {
  test('paires ordonnées, sans bots, salon AFK ni foule', async () => {
    const crowd = Array.from({ length: MAX_PAIRED_MEMBERS + 1 }, (_, i) => [`c${i}`] as [string]);
    const guild = {
      id: 'g1',
      afkChannelId: 'afk',
      channels: { cache: new Map([
        channel('salon', [['30'], ['10'], ['20'], ['99', true]]),
        channel('afk', [['40'], ['50']]),
        channel('seul', [['60']]),
        channel('scene', crowd),
      ]) },
    };
    writes.length = 0;
    await sampleVoiceCoPresence({ guilds: { cache: new Map([['g1', guild]]) } } as never);
    await flushAllAnalyticsStats();

    expect(writes).toHaveLength(1);
    const params = writes[0]!;
    const rows = Array.from({ length: params.length / 5 }, (_, i) => params.slice(i * 5, i * 5 + 5));
    expect(rows.map((row) => [row[1], row[2], row[4]])).toEqual([['10', '20', 1], ['10', '30', 1], ['20', '30', 1]]);
  });

  test('de part et d’autre de minuit UTC, chaque minute va à son jour, une seule fois', async () => {
    writes.length = 0;
    await trackVoiceTogether('g1', ['1', '2'], new Date('2026-12-31T23:59:30Z'));
    await trackVoiceTogether('g1', ['2', '1'], new Date('2027-01-01T00:00:30Z'));
    await flushAllAnalyticsStats();
    await flushAllAnalyticsStats();

    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual(['g1', '1', '2', '2026-12-31', 1, 'g1', '1', '2', '2027-01-01', 1]);
  });
});
