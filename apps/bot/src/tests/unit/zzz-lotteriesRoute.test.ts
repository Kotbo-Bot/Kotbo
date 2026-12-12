/**
 * Routes dashboard des loteries.
 *
 * Préfixe `zzz-` : ce fichier remplace `lotteryService` et `panelMessage` pour tout le
 * process (`mock.module` est global). Il doit charger après les tests de ces modules.
 */
import { describe, expect, test, mock, beforeEach } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';
import { DASHBOARD_ACCESS_ADMIN, DASHBOARD_ACCESS_MODERATOR } from '../../api/shared.js';
import { LOTTERY_OVERVIEW_LOTTERIES } from '@kotbo/shared';
import { completeModuleMock } from '../helpers/moduleMock.js';
import { dashboardCall, mockDashboardGate, setDashboardAccess } from '../helpers/honoDashboard.js';

const GUILD = '999999999999999999';
const CHANNEL = '333333333333333333';
const URL = `/api/dashboard/guilds/${GUILD}/lotteries`;

let lotteryRow: Record<string, unknown> | null = null;
let purchaseRows: Array<Record<string, unknown>> = [];
let drawnRows: Array<Record<string, unknown>> = [];
let winnerRows: Array<Record<string, unknown>> = [];
let entryRow: Record<string, unknown> | null = null;

const mockDb = {
  dashboardAuditLog: { create: mock(async (_args?: unknown) => ({})) },
  lottery: {
    create: mock(async (args: { data: Record<string, unknown> }) => ({ id: 'lot-1', ...args.data })),
    findFirst: mock(async (_args?: unknown) => lotteryRow),
    update: mock(async (_args?: unknown) => lotteryRow),
    updateMany: mock(async (_args?: unknown) => ({ count: 1 })),
    deleteMany: mock(async (_args?: unknown) => ({ count: 0 })),
    findMany: mock(async (_args?: unknown) => drawnRows),
  },
  lotteryEntry: {
    groupBy: mock(async (_args?: unknown) => []),
    findUnique: mock(async (_args?: unknown) => entryRow),
  },
  lotteryPurchase: {
    groupBy: mock(async (_args?: unknown) => []),
    findMany: mock(async (_args?: unknown) => purchaseRows),
  },
  lotteryWinner: {
    updateMany: mock(async (_args?: unknown) => ({ count: 0 })),
    findMany: mock(async (_args?: unknown) => winnerRows),
  },
  rpgItem: { findMany: mock(async (_args?: unknown) => [{ id: 'sword' }]) },
  economyConfig: { findUnique: mock(async (_args?: unknown) => ({ rpgEnabled: true })) },
};
for (const dbPath of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(__dirname, dbPath), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

function mockModule(relative: string, implementation: Record<string, unknown>) {
  const source = path.resolve(__dirname, `${relative}.ts`);
  for (const suffix of ['.ts', '.js']) {
    mock.module(path.resolve(__dirname, `${relative}${suffix}`), () => completeModuleMock(source, implementation));
  }
}

const service = {
  publishLottery: mock(async (_client: unknown, _id: string): Promise<{ ok: boolean; reason?: string }> => ({ ok: true })),
  drawLottery: mock(async (_client: unknown, _id: string) => true),
  cancelLottery: mock(async (_client: unknown, _id: string) => ({ cancelled: true, refunded: 2, failed: 0 })),
  queueLotteryEventSync: mock((_client: unknown, _id: string) => {}),
  refreshLotteryMessage: mock(async (_client: unknown, _id: string) => {}),
  retryLotteryPrizes: mock(async (_client: unknown, _id: string) => 0),
  rerollLotteryWinner: mock(async (_client: unknown, _lotteryId: string, _winnerId: string): Promise<string> => 'rerolled'),
  decideLotteryRequest: mock(async (_client: unknown, _lotteryId: string, _requestId: string, _accept: boolean, _staffId: string): Promise<string> => 'accepted'),
};
mockModule('../../services/features/lotteryService', service);
mockModule('../../utils/panelMessage', { isGuildChannel: mock(async () => true) });

mockDashboardGate(DASHBOARD_ACCESS_ADMIN, { userId: 'user-1', username: 'Admin' });
const { createLotteriesRouter } = await import('../../api/routes/dashboard/lotteries.js');
const router = createLotteriesRouter({ guilds: { cache: new Map() } } as unknown as Client);

const inOneDay = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

function draftBody(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Loterie de Noel',
    description: '',
    channelId: CHANNEL,
    endsAt: inOneDay(),
    maxTicketsPerMember: 10,
    offers: [{ kind: 'COINS', coins: 100, tickets: 1 }],
    prizes: [{ kind: 'CUSTOM', label: 'Un dessin' }],
    ...overrides,
  };
}

/** Loterie ouverte enregistree, avec une offre en pieces et un lot. */
function openRow() {
  return {
    id: 'lot-1',
    guildId: GUILD,
    status: 'OPEN',
    title: 'Ancien titre',
    description: '',
    channelId: CHANNEL,
    endsAt: new Date(inOneDay()),
    maxTicketsPerMember: 10,
    requestChannelId: null,
    wheelAnimation: true,
    offers: [{ kind: 'COINS', coins: 100, tickets: 1 }],
    prizes: [{ kind: 'COINS', coins: 1000 }],
    appearance: {},
  };
}

beforeEach(() => {
  setDashboardAccess(DASHBOARD_ACCESS_ADMIN, { userId: 'user-1', username: 'Admin' });
  lotteryRow = null;
  purchaseRows = [];
  drawnRows = [];
  winnerRows = [];
  entryRow = null;
  for (const table of Object.values(mockDb)) for (const fn of Object.values(table)) fn.mockClear();
  for (const fn of Object.values(service)) fn.mockClear();
});

describe('routes des loteries', () => {
  test('les ecritures sont reservees aux administrateurs', async () => {
    setDashboardAccess(DASHBOARD_ACCESS_MODERATOR);
    const { status, body } = await dashboardCall(router, 'POST', URL, draftBody());
    expect(status).toBe(403);
    expect(body.code).toBe('lot_forbidden');
    expect(mockDb.lottery.create).not.toHaveBeenCalled();
  });

  test('cree un brouillon et note son auteur', async () => {
    const { status, body } = await dashboardCall(router, 'POST', URL, draftBody());
    expect(status).toBe(201);
    expect(body.id).toBe('lot-1');
    const data = mockDb.lottery.create.mock.calls[0][0].data;
    expect(data.createdBy).toBe('user-1');
    expect(data.offers).toEqual([{ kind: 'COINS', coins: 100, tickets: 1 }]);
    expect(data.requiredRoleIds).toEqual([]);
  });

  test('garde les roles requis et les offres gratuite et libre', async () => {
    const offers = [{ kind: 'FREE', tickets: 1 }, { kind: 'CUSTOM', label: '5 diamants Minecraft', tickets: 2 }];
    const { status } = await dashboardCall(router, 'POST', URL, draftBody({ requiredRoleIds: ['role-1'], offers }));
    expect(status).toBe(201);
    const data = mockDb.lottery.create.mock.calls[0][0].data;
    expect(data.requiredRoleIds).toEqual(['role-1']);
    expect(data.offers).toEqual(offers);
  });

  test('garde le plafond de la loterie et le salon des demandes', async () => {
    const { status } = await dashboardCall(router, 'POST', URL, draftBody({ maxTickets: 200, requestChannelId: CHANNEL }));
    expect(status).toBe(201);
    const data = mockDb.lottery.create.mock.calls[0][0].data;
    expect(data.maxTickets).toBe(200);
    expect(data.requestChannelId).toBe(CHANNEL);
  });

  test('roue animee par defaut, retiree sur demande', async () => {
    await dashboardCall(router, 'POST', URL, draftBody());
    await dashboardCall(router, 'POST', URL, draftBody({ wheelAnimation: false }));
    expect(mockDb.lottery.create.mock.calls[0][0].data.wheelAnimation).toBe(true);
    expect(mockDb.lottery.create.mock.calls[1][0].data.wheelAnimation).toBe(false);
  });

  test('une loterie ouverte coupe encore la roue', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'OPEN', title: 'T', description: '', endsAt: new Date(inOneDay()), requestChannelId: null, wheelAnimation: true };
    const { status } = await dashboardCall(router, 'PUT', `${URL}/lot-1`, { wheelAnimation: false });
    expect(status).toBe(200);
    const { data } = mockDb.lottery.updateMany.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(data.wheelAnimation).toBe(false);
  });

  test('une loterie ouverte change encore de salon des demandes', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'OPEN', title: 'T', description: '', endsAt: new Date(inOneDay()), requestChannelId: null };
    const { status } = await dashboardCall(router, 'PUT', `${URL}/lot-1`, { requestChannelId: CHANNEL });
    expect(status).toBe(200);
    const { data } = mockDb.lottery.updateMany.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(data.requestChannelId).toBe(CHANNEL);
  });

  test('un billet accepte au-dela du plafond de la loterie est refuse avec son code', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'OPEN', title: 'T' };
    service.decideLotteryRequest.mockImplementationOnce(async () => 'sold_out');
    const { status, body } = await dashboardCall(router, 'POST', `${URL}/lot-1/requests/req-1/accept`);
    expect(status).toBe(409);
    expect(body.code).toBe('lot_request_sold_out');
  });

  test('refuse une offre invalide avec un code que la page traduit', async () => {
    const { status, body } = await dashboardCall(router, 'POST', URL, draftBody({ offers: [{ kind: 'COINS', coins: 0, tickets: 1 }] }));
    expect(status).toBe(400);
    expect(body.code).toBe('lot_bad_offer_coins');
  });

  test('refuse un objet qui n existe pas sur le serveur', async () => {
    mockDb.rpgItem.findMany.mockImplementationOnce(async () => []);
    const { status, body } = await dashboardCall(router, 'POST', URL, draftBody({ prizes: [{ kind: 'ITEM', itemId: 'ghost', quantity: 1 }] }));
    expect(status).toBe(400);
    expect(body.code).toBe('lot_unknown_item');
  });

  test('une loterie ouverte ne change que de texte et d echeance', async () => {
    lotteryRow = {
      id: 'lot-1',
      guildId: GUILD,
      status: 'OPEN',
      title: 'Ancien titre',
      description: '',
      channelId: CHANNEL,
      endsAt: new Date(inOneDay()),
      maxTicketsPerMember: 10,
      offers: [{ kind: 'COINS', coins: 100, tickets: 1 }],
      prizes: [{ kind: 'COINS', coins: 1000 }],
    };
    const { status } = await dashboardCall(router, 'PUT', `${URL}/lot-1`, { title: 'Nouveau titre' });
    expect(status).toBe(200);
    const { data } = mockDb.lottery.updateMany.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(data.title).toBe('Nouveau titre');
    expect(data).not.toHaveProperty('offers');
    expect(service.refreshLotteryMessage).toHaveBeenCalled();
    expect(service.queueLotteryEventSync).toHaveBeenCalled();
  });

  test('une loterie ouverte refuse de changer les conditions de ses offres', async () => {
    lotteryRow = { ...openRow() };
    const { status, body } = await dashboardCall(router, 'PUT', `${URL}/lot-1`, { offers: [{ kind: 'COINS', coins: 1, tickets: 100 }] });
    expect(status).toBe(409);
    expect(body.code).toBe('lot_offers_locked');
    expect(mockDb.lottery.updateMany).not.toHaveBeenCalled();
  });

  test('une loterie ouverte change encore l apparence de ses boutons et de son annonce', async () => {
    lotteryRow = { ...openRow() };
    const offers = [{ kind: 'COINS', coins: 100, tickets: 1, button: { label: 'Je tente', style: 'success' } }];
    const appearance = { embedColor: '#F1C40F', imageUrl: 'https://exemple.fr/lot.png', mineButton: { label: 'Mes billets' } };
    const { status } = await dashboardCall(router, 'PUT', `${URL}/lot-1`, { offers, appearance });
    expect(status).toBe(200);
    const { data } = mockDb.lottery.updateMany.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(data.offers).toEqual(offers);
    expect(data.appearance).toEqual(appearance);
    expect(service.refreshLotteryMessage).toHaveBeenCalled();
  });

  test('garde l apparence d un brouillon et refuse un reglage invalide avec son code', async () => {
    const appearance = { embedColor: '#F1C40F', mineButton: { emoji: '<:ticket:123456789012345678>', style: 'primary' } };
    const created = await dashboardCall(router, 'POST', URL, draftBody({ appearance }));
    expect(created.status).toBe(201);
    expect(mockDb.lottery.create.mock.calls[0][0].data.appearance).toEqual(appearance);

    const refused = await dashboardCall(router, 'POST', URL, draftBody({ appearance: { imageUrl: 'http://exemple.fr/lot.png' } }));
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('lot_bad_image_url');
  });

  test('le titre d une loterie au tirage imminent se corrige sans toucher a l echeance', async () => {
    const endsAt = new Date(Date.now() + 2 * 60 * 1000);
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'OPEN', title: 'Ancien', description: '', endsAt, maxTicketsPerMember: 10, requestChannelId: null, wheelAnimation: true };
    const { status } = await dashboardCall(router, 'PUT', `${URL}/lot-1`, { title: 'Corrige' });
    expect(status).toBe(200);
    const { data } = mockDb.lottery.updateMany.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(data).toEqual({ title: 'Corrige', description: '', endsAt, requestChannelId: null, wheelAnimation: true });
  });

  test('une loterie tiree ne se modifie plus', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'DRAWN', title: 'T' };
    const { status, body } = await dashboardCall(router, 'PUT', `${URL}/lot-1`, { title: 'X' });
    expect(status).toBe(409);
    expect(body.code).toBe('lot_not_editable');
  });

  test('seul un brouillon se supprime', async () => {
    const { status, body } = await dashboardCall(router, 'DELETE', `${URL}/lot-1`);
    expect(status).toBe(409);
    expect(body.code).toBe('lot_not_deletable');
    expect(mockDb.lottery.deleteMany.mock.calls[0][0]).toEqual({ where: { id: 'lot-1', guildId: GUILD, status: 'DRAFT' } });
  });

  test('un refus de publication remonte avec son code', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'DRAFT', title: 'T', prizes: [] };
    service.publishLottery.mockImplementationOnce(async () => ({ ok: false, reason: 'NO_PRIZE' }));
    const { status, body } = await dashboardCall(router, 'POST', `${URL}/lot-1/publish`);
    expect(status).toBe(409);
    expect(body.code).toBe('lot_no_prize');
  });

  test('l annulation rend le bilan des remboursements', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'OPEN', title: 'T' };
    const { status, body } = await dashboardCall(router, 'POST', `${URL}/lot-1/cancel`);
    expect(status).toBe(200);
    expect(body).toEqual({ refunded: 2, failed: 0 });
  });

  test('seul un lot libre en attente se marque remis', async () => {
    const { status, body } = await dashboardCall(router, 'POST', `${URL}/lot-1/winners/win-1/delivered`);
    expect(status).toBe(409);
    expect(body.code).toBe('lot_not_custom');
    expect(mockDb.lotteryWinner.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'win-1', lotteryId: 'lot-1', guildId: GUILD, prizeKind: 'CUSTOM', paidAt: null },
      data: { paidAt: expect.any(Date) },
    });
  });

  test('nouveau tirage d un rang : le service ne tire que ce gagnant', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'DRAWN', title: 'T' };
    const { status } = await dashboardCall(router, 'POST', `${URL}/lot-1/winners/win-1/reroll`);
    expect(status).toBe(200);
    expect(service.rerollLotteryWinner.mock.calls[0].slice(1)).toEqual(['lot-1', 'win-1']);
    expect(mockDb.dashboardAuditLog.create).toHaveBeenCalled();
  });

  test('nouveau tirage refuse pour un lot deja remis', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'DRAWN', title: 'T' };
    service.rerollLotteryWinner.mockImplementationOnce(async () => 'not_pending');
    const { status, body } = await dashboardCall(router, 'POST', `${URL}/lot-1/winners/win-1/reroll`);
    expect(status).toBe(409);
    expect(body.code).toBe('lot_winner_not_pending');
  });

  test('nouveau tirage sans personne a tirer', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'DRAWN', title: 'T' };
    service.rerollLotteryWinner.mockImplementationOnce(async () => 'no_candidate');
    const { status, body } = await dashboardCall(router, 'POST', `${URL}/lot-1/winners/win-1/reroll`);
    expect(status).toBe(409);
    expect(body.code).toBe('lot_no_candidate');
  });

  test('nouveau tirage sur une loterie d un autre serveur : introuvable', async () => {
    const { status } = await dashboardCall(router, 'POST', `${URL}/lot-1/winners/win-1/reroll`);
    expect(status).toBe(404);
    expect(service.rerollLotteryWinner).not.toHaveBeenCalled();
  });

  test('accepter un billet libre passe par le service, avec le membre du staff', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'OPEN', title: 'T' };
    const { status } = await dashboardCall(router, 'POST', `${URL}/lot-1/requests/req-1/accept`);
    expect(status).toBe(200);
    expect(service.decideLotteryRequest.mock.calls[0].slice(1)).toEqual(['lot-1', 'req-1', true, 'user-1']);
  });

  test('un billet qui ferait depasser la limite est refuse avec son code', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'OPEN', title: 'T' };
    service.decideLotteryRequest.mockImplementationOnce(async () => 'limit');
    const { status, body } = await dashboardCall(router, 'POST', `${URL}/lot-1/requests/req-1/accept`);
    expect(status).toBe(409);
    expect(body.code).toBe('lot_request_limit');
  });

  test('une demande deja traitee ne se refuse pas deux fois', async () => {
    lotteryRow = { id: 'lot-1', guildId: GUILD, status: 'OPEN', title: 'T' };
    service.decideLotteryRequest.mockImplementationOnce(async () => 'not_pending');
    const { status, body } = await dashboardCall(router, 'POST', `${URL}/lot-1/requests/req-1/reject`);
    expect(status).toBe(409);
    expect(body.code).toBe('lot_request_not_pending');
    expect(service.decideLotteryRequest.mock.calls[0][3]).toBe(false);
  });

  test('les statistiques d une loterie inconnue sont introuvables', async () => {
    const { status, body } = await dashboardCall(router, 'GET', `${URL}/lot-1/stats`);
    expect(status).toBe(404);
    expect(body.code).toBe('lot_not_found');
  });

  test('les statistiques sont reservees aux administrateurs : elles montrent ce que chacun a achete', async () => {
    setDashboardAccess(DASHBOARD_ACCESS_MODERATOR);
    lotteryRow = openRow();
    const { status, body } = await dashboardCall(router, 'GET', `${URL}/lot-1/stats`);
    expect(status).toBe(403);
    expect(body.code).toBe('lot_forbidden');
    expect(mockDb.lotteryPurchase.findMany).not.toHaveBeenCalled();
  });

  test('les statistiques ne comptent que les achats payes', async () => {
    lotteryRow = openRow();
    purchaseRows = [
      { userId: 'a', tickets: 1, offer: { kind: 'COINS', coins: 100, tickets: 1 }, createdAt: new Date('2026-12-01T10:05:00Z') },
      { userId: 'a', tickets: 1, offer: { kind: 'COINS', coins: 100, tickets: 1 }, createdAt: new Date('2026-12-01T10:30:00Z') },
      { userId: 'b', tickets: 2, offer: 'illisible', createdAt: new Date('2026-12-01T12:00:00Z') },
    ];
    const { status, body } = await dashboardCall(router, 'GET', `${URL}/lot-1/stats`);
    expect(status).toBe(200);
    expect(mockDb.lotteryPurchase.findMany.mock.calls[0][0]).toMatchObject({ where: { lotteryId: 'lot-1', status: 'PAID' } });
    expect(body.tickets).toBe(4);
    expect(body.participants).toBe(2);
    expect(body.revenue).toEqual({ coins: 200, items: [] });
    expect(body.timeline).toEqual([
      { hour: '2026-12-01T10:00:00.000Z', tickets: 2, purchases: 2 },
      { hour: '2026-12-01T12:00:00.000Z', tickets: 2, purchases: 1 },
    ]);
    expect(body.topBuyers).toEqual([
      { userId: 'a', tickets: 2, name: null, avatarUrl: null },
      { userId: 'b', tickets: 2, name: null, avatarUrl: null },
    ]);
  });

  test('le bilan est reserve aux administrateurs', async () => {
    setDashboardAccess(DASHBOARD_ACCESS_MODERATOR);
    const { status, body } = await dashboardCall(router, 'GET', `${URL}/overview`);
    expect(status).toBe(403);
    expect(body.code).toBe('lot_forbidden');
    expect(mockDb.lottery.findMany).not.toHaveBeenCalled();
  });

  test('le bilan porte sur les dernieres loteries tirees, achats payes et gagnants', async () => {
    drawnRows = [
      { id: 'l2', title: 'Deuxieme', drawnAt: new Date('2026-12-08T20:00:00Z') },
      { id: 'l1', title: 'Premiere', drawnAt: new Date('2026-12-01T20:00:00Z') },
    ];
    purchaseRows = [
      { lotteryId: 'l1', userId: 'a', tickets: 1, offer: { kind: 'COINS', coins: 100, tickets: 1 } },
      { lotteryId: 'l2', userId: 'a', tickets: 1, offer: { kind: 'COINS', coins: 100, tickets: 1 } },
      { lotteryId: 'l2', userId: 'b', tickets: 2, offer: 'illisible' },
    ];
    winnerRows = [{ lotteryId: 'l2', userId: 'b', prize: { kind: 'COINS', coins: 500 }, paidAt: new Date('2026-12-08T20:01:00Z') }];

    const { status, body } = await dashboardCall(router, 'GET', `${URL}/overview`);
    expect(status).toBe(200);
    expect(mockDb.lottery.findMany.mock.calls[0][0]).toMatchObject({
      where: { guildId: GUILD, status: 'DRAWN' },
      orderBy: { drawnAt: 'desc' },
      take: LOTTERY_OVERVIEW_LOTTERIES,
    });
    expect(mockDb.lotteryPurchase.findMany.mock.calls[0][0]).toMatchObject({ where: { lotteryId: { in: ['l2', 'l1'] }, status: 'PAID' } });
    expect(body.lotteries).toBe(2);
    expect(body.tickets).toBe(4);
    expect(body.coins).toEqual({ spent: 200, awarded: 500 });
    expect(body.trend.map((row: { lotteryId: string }) => row.lotteryId)).toEqual(['l1', 'l2']);
    expect(body.regulars).toEqual([
      { userId: 'a', lotteries: 2, tickets: 2, wins: 0, name: null, avatarUrl: null },
      { userId: 'b', lotteries: 1, tickets: 2, wins: 1, name: null, avatarUrl: null },
    ]);
  });

  test('la fiche d un participant est reservee aux administrateurs', async () => {
    setDashboardAccess(DASHBOARD_ACCESS_MODERATOR);
    lotteryRow = openRow();
    const { status, body } = await dashboardCall(router, 'GET', `${URL}/lot-1/members/111111111111111111`);
    expect(status).toBe(403);
    expect(body.code).toBe('lot_forbidden');
  });

  test('la fiche d un participant d une loterie inconnue est introuvable', async () => {
    const { status, body } = await dashboardCall(router, 'GET', `${URL}/lot-1/members/111111111111111111`);
    expect(status).toBe(404);
    expect(body.code).toBe('lot_not_found');
  });

  test('la fiche d un participant donne ses tickets et tous ses achats, demandes comprises', async () => {
    lotteryRow = openRow();
    entryRow = { tickets: 3 };
    purchaseRows = [
      { id: 'p2', tickets: 2, offer: { kind: 'CUSTOM', label: '5 diamants', tickets: 2 }, status: 'PENDING', createdAt: new Date('2026-12-02T10:00:00Z'), refundedAt: null },
      { id: 'p1', tickets: 3, offer: 'illisible', status: 'PAID', createdAt: new Date('2026-12-01T10:00:00Z'), refundedAt: null },
    ];
    const { status, body } = await dashboardCall(router, 'GET', `${URL}/lot-1/members/111111111111111111`);
    expect(status).toBe(200);
    expect(mockDb.lotteryPurchase.findMany.mock.calls[0][0]).toMatchObject({
      where: { lotteryId: 'lot-1', userId: '111111111111111111' },
      orderBy: { createdAt: 'desc' },
    });
    expect(body.tickets).toBe(3);
    expect(body.purchases).toEqual([
      { id: 'p2', tickets: 2, offer: { kind: 'CUSTOM', label: '5 diamants', tickets: 2 }, status: 'PENDING', createdAt: '2026-12-02T10:00:00.000Z', refunded: false },
      { id: 'p1', tickets: 3, offer: null, status: 'PAID', createdAt: '2026-12-01T10:00:00.000Z', refunded: false },
    ]);
  });

  test('un membre sans ticket ni achat a une fiche vide', async () => {
    lotteryRow = openRow();
    const { status, body } = await dashboardCall(router, 'GET', `${URL}/lot-1/members/111111111111111111`);
    expect(status).toBe(200);
    expect(body).toEqual({ tickets: 0, purchases: [] });
  });
});
