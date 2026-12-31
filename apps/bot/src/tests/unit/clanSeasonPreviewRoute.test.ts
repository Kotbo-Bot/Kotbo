// Aperçu de la clôture d'une saison de clans, montré avant de la confirmer.
import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';
import { DASHBOARD_ACCESS_MODERATOR } from '../../api/shared.js';
import { dashboardCall, mockDashboardGate } from '../helpers/honoDashboard.js';

const GUILD = '100000000000000001';

const stakes = mock(async (_query: { where: { bet: { season: number } } }) => [{ clanId: 'a', userKey: '1', escrow: 60 }]);
const mockDb = {
  guild: {
    findUnique: async () => ({ currentClanSeason: 3, clanRewardGiveaway: false, clanRewardXpBoost: true, clanRewardXpBoostRate: 1.2, clanRewardLeaderRole: true }),
  },
  clan: { findMany: async () => [{ id: 'a', name: 'Phénix', roleId: 'ra' }, { id: 'b', name: 'Kraken', roleId: 'rb' }] },
  clanMemberContribution: { findMany: async () => [{ clanId: 'a', userId: '1', xp: 40 }, { clanId: 'b', userId: '2', xp: 90 }] },
  clanBet: { count: async () => 2 },
  clanBetParticipant: { findMany: stakes },
  rpgRaid: { findFirst: async () => ({ teamMode: 'CLAN' }) },
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

mockDashboardGate(DASHBOARD_ACCESS_MODERATOR, { userId: '200000000000000001', username: 'Staff' });
const { createClansRouter } = await import('../../api/routes/dashboard/clans.js');
const member = (displayName: string, roleId: string) => ({ displayName, roles: { cache: new Set([roleId]) } });
const guild = {
  id: GUILD,
  roles: { cache: new Set(['ra', 'rb']) },
  members: { cache: new Map([['1', member('Lina', 'ra')], ['2', member('Zenox', 'rb')]]) },
};
const router = createClansRouter({ guilds: { cache: new Map([[GUILD, guild]]) } } as unknown as Client);

describe('aperçu de la clôture', () => {
  test('compte les mises rendues, qui changent ici le vainqueur', async () => {
    const { status, body } = await dashboardCall(router, 'GET', `/api/dashboard/guilds/${GUILD}/clans/season-preview`);
    expect(status).toBe(200);
    expect(body).toEqual({
      season: 3,
      winners: ['Phénix'],
      bestTotal: 100,
      leaders: [{ clan: 'Phénix', members: ['Lina'] }, { clan: 'Kraken', members: ['Zenox'] }],
      openBets: 2,
      raidOpen: true,
      rewards: { giveaway: false, xpBoostPercent: 20, leaderRole: true },
    });
    expect(stakes.mock.calls[0][0].where.bet.season).toBe(3);
  });
});
