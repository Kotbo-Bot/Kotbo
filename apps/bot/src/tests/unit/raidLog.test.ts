import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

type Log = { id: string; guildId: string; endedAt: Date | null; shieldLevel: number; reason: string; refusedCount: number };
const logs: Log[] = [];
let analyticsEnabled = true;
const openLog = (guildId: string) => logs.find((l) => l.guildId === guildId && !l.endedAt) ?? null;

const mockDb = {
  guild: { findUnique: mock(async () => ({ id: 'g', analyticsEnabled })) },
  shieldRaidLog: {
    findFirst: async ({ where }: { where: { guildId: string } }) => openLog(where.guildId),
    create: async ({ data }: { data: Omit<Log, 'id' | 'endedAt' | 'refusedCount'> }) => {
      logs.push({ ...data, id: String(logs.length), endedAt: null, refusedCount: 0 });
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Log> }) => {
      Object.assign(logs[Number(where.id)]!, data);
    },
    updateMany: async ({ where }: { where: { guildId: string } }) => {
      const log = openLog(where.guildId);
      if (log) log.refusedCount += 1;
    },
  },
};
for (const dbPath of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, dbPath), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { cache } = await import('../../utils/cache.js');
const { syncRaidLog, recordRaidRefusal } = await import('../../services/moderation/raidLogService.js');

const config = (raidModeActive: boolean, shieldLevel = 5) =>
  ({ guildId: 'g', raidModeActive, raidModeManual: false, shieldLevel, antiRaidAction: 'KICK' }) as never;

beforeEach(async () => {
  logs.length = 0;
  analyticsEnabled = true;
  await cache.invalidateGuild('g');
});

describe('journal des raids', () => {
  test('un seul épisode, du mode raid à la dernière retombée', async () => {
    await recordRaidRefusal('g');
    await syncRaidLog(config(true));
    await recordRaidRefusal('g');
    await syncRaidLog(config(true, 1));
    // Mode raid coupé mais Shield encore au niveau 2 : l'épisode continue.
    await syncRaidLog(config(false, 2));
    await recordRaidRefusal('g');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ reason: 'AUTO', shieldLevel: 1, refusedCount: 2, endedAt: null });

    await syncRaidLog(config(false, 4));
    expect(logs[0]!.endedAt).toBeInstanceOf(Date);
  });

  test('Shield 2 seul ouvre un épisode, le niveau 3 non', async () => {
    await syncRaidLog(config(false, 3));
    expect(logs).toHaveLength(0);
    await syncRaidLog(config(false, 2));
    expect(logs[0]).toMatchObject({ reason: 'SHIELD' });
  });

  test('rien n’est ouvert quand la collecte est coupée', async () => {
    analyticsEnabled = false;
    await syncRaidLog(config(true));
    expect(logs).toHaveLength(0);
  });
});
