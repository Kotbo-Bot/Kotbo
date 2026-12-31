// Trancher ou annuler un pari depuis l'onglet Paris du dashboard.
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';
import { DASHBOARD_ACCESS_MODERATOR } from '../../api/shared.js';
import { completeModuleMock } from '../helpers/moduleMock.js';
import { dashboardCall, mockDashboardGate } from '../helpers/honoDashboard.js';

const GUILD = '100000000000000001';
const USER = '200000000000000001';

const anyModel = new Proxy({}, { get: () => mock(async () => ({})) });
const findBets = mock(async (_query: unknown) => []);
const listModel = { findMany: findBets, count: mock(async () => 0) };
const debtModel = { findMany: mock(async () => []), count: mock(async () => 0) };
const mockDb = new Proxy({}, {
  get: (_target, model) => (model === 'clanBet' ? listModel : model === 'clanPointDebt' ? debtModel : anyModel),
});
const OPEN_STATUSES = ['PENDING', 'LOCKED', 'ACTIVE'];
const bet = {
  id: 'bet-1', subject: 'Finale', winningSideId: 's2',
  sides: [
    { id: 's1', position: 0, label: 'Rouge', participants: [] },
    { id: 's2', position: 1, label: 'Bleu', participants: [{ status: 'JOINED', escrow: 40, debt: 10 }] },
  ],
};
let outcome: unknown;
const settleBetBySide = mock(async (_params: unknown) => outcome);
const voidBetById = mock(async (_params: unknown) => outcome);
const service = path.resolve(import.meta.dir, '../../services/community/clanBetService.ts');
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
  mock.module(service.replace(/\.ts$/, `.${ext}`), () => completeModuleMock(service, { settleBetBySide, voidBetById, OPEN_STATUSES, getEngagedBetCredit: async () => new Map() }));
}

mockDashboardGate(DASHBOARD_ACCESS_MODERATOR, { userId: USER, username: 'Arbitre' });
const { createClansRouter } = await import('../../api/routes/dashboard/clans.js');
const router = createClansRouter({ guilds: { cache: new Map(), fetch: async () => null } } as unknown as Client);
const call = (action: string, body: object = {}) =>
  dashboardCall(router, 'POST', `/api/dashboard/guilds/${GUILD}/clans/bets/bet-1/${action}`, body);

describe('décision sur un pari depuis le dashboard', () => {
  beforeEach(() => {
    outcome = { ok: true, bet };
    settleBetBySide.mockClear();
    voidBetById.mockClear();
  });

  test('le verdict porte le camp choisi et le nom de la personne', async () => {
    expect((await call('resolve', { side: 1 })).status).toBe(200);
    expect(settleBetBySide.mock.calls[0]?.[0]).toMatchObject({ guildId: GUILD, betId: 'bet-1', side: 1, resolvedById: USER });
  });

  test('un camp absent ou mal formé est refusé sans toucher au pari', async () => {
    for (const body of [{}, { side: '1' }, { side: -1 }, { side: 0.5 }]) expect((await call('resolve', body)).status).toBe(400);
    expect(settleBetBySide).not.toHaveBeenCalled();
  });

  test('l\'annulation passe par le remboursement du bot', async () => {
    expect((await call('void')).status).toBe(200);
    expect(voidBetById.mock.calls[0]?.[0]).toMatchObject({ guildId: GUILD, betId: 'bet-1', resolvedById: USER });
  });

  test('un pari déjà traité ou inconnu est refusé avec le bon code', async () => {
    for (const [reason, status] of [['not-active', 409], ['busy', 409], ['not-found', 404], ['empty-side', 400]] as const) {
      outcome = { ok: false, reason, message: 'Refus' };
      expect((await call('resolve', { side: 0 })).status).toBe(status);
    }
  });
});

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
