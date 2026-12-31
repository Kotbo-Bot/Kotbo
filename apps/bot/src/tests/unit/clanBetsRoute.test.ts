// Paris et dettes lus par l'onglet Paris du dashboard.
import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';
import { DASHBOARD_ACCESS_MODERATOR } from '../../api/shared.js';
import { completeModuleMock } from '../helpers/moduleMock.js';
import { dashboardCall, mockDashboardGate } from '../helpers/honoDashboard.js';

const GUILD = '100000000000000001';

const anyModel = new Proxy({}, { get: () => mock(async () => ({})) });
const findBets = mock(async (_query: unknown) => []);
const listModel = { findMany: findBets, count: mock(async () => 0) };
const debtModel = { findMany: mock(async () => []), count: mock(async () => 0) };
const mockDb = new Proxy({}, {
  get: (_target, model) => (model === 'clanBet' ? listModel : model === 'clanPointDebt' ? debtModel : anyModel),
});
const OPEN_STATUSES = ['PENDING', 'LOCKED', 'ACTIVE'];
const service = path.resolve(import.meta.dir, '../../services/community/clanBetService.ts');
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
  mock.module(service.replace(/\.ts$/, `.${ext}`), () => completeModuleMock(service, { OPEN_STATUSES, getEngagedBetCredit: async () => new Map() }));
}

mockDashboardGate(DASHBOARD_ACCESS_MODERATOR, { userId: '200000000000000001', username: 'Arbitre' });
const { createClansRouter } = await import('../../api/routes/dashboard/clans.js');
const router = createClansRouter({ guilds: { cache: new Map(), fetch: async () => null } } as unknown as Client);

describe('liste des paris du dashboard', () => {
  test('les paris ouverts sont tous lus, seul l\'historique est limité', async () => {
    findBets.mockClear();
    const res = await dashboardCall(router, 'GET', `/api/dashboard/guilds/${GUILD}/clans/bets`);
    expect(res.status).toBe(200);
    const queries = findBets.mock.calls.map(([query]) => query as { where: object; take?: number });
    expect(queries.find((query) => query.take === undefined)?.where).toEqual({ guildId: GUILD, status: { in: OPEN_STATUSES } });
    expect(queries.find((query) => query.take === 50)?.where).toEqual({ guildId: GUILD, status: { notIn: OPEN_STATUSES } });
  });
});
