import { describe, expect, test, mock } from 'bun:test';
import path from 'node:path';

const mockDb = {};
const dbPath = path.resolve(import.meta.dir, '../../utils/db.ts');
const dbJsPath = path.resolve(import.meta.dir, '../../utils/db.js');
mock.module(dbPath, () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
mock.module(dbJsPath, () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));

const { commandLabel, getCommandAnalytics } = await import('../../services/analytics/commandStatsService');

describe('getCommandAnalytics', () => {
  test('recompose totaux et membres depuis les sommes de la base', async () => {
    Object.assign(mockDb, {
      commandUsageDailyStat: {
        groupBy: async ({ by, where }: { by: string[]; where: { dateKey: { gte: string } } }) => {
          if (where.dateKey.gte !== '2026-01-03') return [];
          return by.includes('dateKey')
            ? [{ dateKey: '2026-01-03', commandName: 'rank', _sum: { uses: 3, errors: 1, totalMs: 300 } }]
            : [
                { userId: 'a', commandName: 'rank', _sum: { uses: 2 } },
                { userId: 'b', commandName: 'rank', _sum: { uses: 1 } },
              ];
        },
      },
      memberProfile: { findMany: async () => [] },
    });
    const range = { start: '2026-01-03', end: '2026-01-04', prevStart: '2026-01-01', prevEnd: '2026-01-02' };
    const result = await getCommandAnalytics({ guilds: { cache: new Map() } } as never, 'g', range as never);
    expect(result.totals).toMatchObject({ uses: 3, users: 2, errorRate: 33.3, avgMs: 100 });
    expect(result.commands[0]).toMatchObject({ name: 'rank', users: 2 });
    expect(result.topUsers.map((u) => u.uses)).toEqual([2, 1]);
  });
});

describe('commandLabel', () => {
  test('commande, groupe et sous-commande, dans l’ordre', () => {
    expect(commandLabel('rank', null, null)).toBe('rank');
    expect(commandLabel('ticket', null, 'ouvrir')).toBe('ticket ouvrir');
    expect(commandLabel('config', 'logs', 'salon')).toBe('config logs salon');
  });
});
