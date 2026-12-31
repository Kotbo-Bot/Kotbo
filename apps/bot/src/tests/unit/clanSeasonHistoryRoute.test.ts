// Saisons terminées, lues depuis l'onglet Saison du dashboard.
import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';
import { DASHBOARD_ACCESS_MODERATOR } from '../../api/shared.js';
import { dashboardCall, mockDashboardGate } from '../helpers/honoDashboard.js';

const GUILD = '100000000000000001';

const readContributions = mock(async (_query: unknown) => [
  { clanId: 'a', userId: '1', xp: 40 },
  { clanId: 'b', userId: '2', xp: 90 },
]);
const mockDb = {
  guild: { findUnique: async () => ({ currentClanSeason: 3 }) },
  clan: { findMany: async () => [{ id: 'a', name: 'Phénix' }, { id: 'b', name: 'Kraken' }] },
  clanMemberContribution: { findMany: readContributions },
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

mockDashboardGate(DASHBOARD_ACCESS_MODERATOR, { userId: '200000000000000001', username: 'Staff' });
const { createClansRouter } = await import('../../api/routes/dashboard/clans.js');
const members = { cache: new Map([['2', { displayName: 'Lina' }]]), fetch: async () => { throw Object.assign(new Error('Unknown Member'), { code: 10007 }); } };
const router = createClansRouter({ guilds: { cache: new Map([[GUILD, { members }]]) } } as unknown as Client);
const read = (season: string) => dashboardCall(router, 'GET', `/api/dashboard/guilds/${GUILD}/clans/seasons/${season}`);

describe('historique des saisons de clans', () => {
  test('rend le classement, le vainqueur et le meilleur contributeur de chaque clan', async () => {
    const { status, body } = await read('2');
    expect(status).toBe(200);
    expect(body).toEqual({
      season: 2,
      ranking: [
        { id: 'b', name: 'Kraken', total: 90, won: true, best: { xp: 90, members: [{ userId: '2', displayName: 'Lina' }] } },
        { id: 'a', name: 'Phénix', total: 40, won: false, best: { xp: 40, members: [{ userId: '1', displayName: null }] } },
      ],
    });
  });

  test('la saison en cours et les saisons inconnues sont refusées', async () => {
    readContributions.mockClear();
    for (const season of ['0', '3', '9', '1.5', 'abc']) expect((await read(season)).status).toBe(404);
    expect(readContributions).not.toHaveBeenCalled();
  });
});
