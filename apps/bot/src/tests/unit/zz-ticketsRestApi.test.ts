/**
 * API REST des tickets, à travers le vrai routeur : droits de la clé,
 * cloisonnement par serveur et champs qui ne doivent pas sortir.
 *
 * Préfixe `zz-` : ce fichier pose des `mock.module`, que `bun test --isolate`
 * n'isole pas.
 */
import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

const GUILD_ID = '111111111111111111';

const ticket = {
  id: 't1', guildId: GUILD_ID, status: 'OPEN', priority: 'NORMAL', tags: [], reason: 'Sujet', description: 'Détail',
  userId: '222222222222222222', username: 'alice', isAnonymous: true, webAccessToken: 'tkt_secret',
  requesterEmail: 'a@b.fr', createdAt: new Date('2026-12-01T10:00:00Z'), source: 'DISCORD',
};

let permissions = ['READ_TICKETS'];
let rules: Array<Record<string, unknown>> = [];
let lastWhere: unknown;

const fauxPrisma = {
  ticket: {
    findMany: mock(async ({ where }: { where: unknown }) => { lastWhere = where; return [ticket]; }),
    findFirst: mock(async ({ where }: { where: { id: string; guildId: string } }) =>
      (where.id === ticket.id && where.guildId === GUILD_ID ? ticket : null)),
  },
  mcpKeyFeatureAccess: { findMany: mock(async () => rules) },
};

function mockerModule(relatif: string, overrides: Record<string, unknown>): void {
  for (const suffixe of ['.ts', '.js']) {
    mock.module(path.resolve(import.meta.dir, `${relatif}${suffixe}`), () => overrides);
  }
}

mockerModule('../../utils/db', { default: fauxPrisma, prisma: fauxPrisma, prismaRead: fauxPrisma });
const realGate = await import('../../services/core/moduleGate.js');
mockerModule('../../services/core/moduleGate', { ...realGate, isModuleEnabled: mock(async () => true) });

const realRest = await import('../../api/mcp/restApi.js');
mockerModule('../../api/mcp/restApi', {
  ...realRest,
  authenticateApiKey: async (c: { req: { header: (n: string) => string | undefined }; json: (b: unknown, s: number) => Response }) =>
    (c.req.header('x-api-key') === 'mcp_ok'
      ? { key: { id: 'k1', name: 'clé', permissions, ownerId: null }, guildId: GUILD_ID }
      : c.json({ error: 'invalid_api_key' }, 401)),
});

const { createTicketsRestRouter, ticketListWhere } = await import('../../api/mcp/ticketsRestApi.js');
const router = createTicketsRestRouter({ guilds: { cache: new Map() } } as never);
const call = (url: string, init: RequestInit = {}) =>
  router.request(`/api/v1/${GUILD_ID}${url}`, { ...init, headers: { 'x-api-key': 'mcp_ok', ...init.headers } });

describe('API REST des tickets', () => {
  test('sans clé : refusé', async () => {
    expect((await router.request(`/api/v1/${GUILD_ID}/tickets`)).status).toBe(401);
  });

  test('la liste ne sort ni jeton web, ni e-mail, ni auteur d\'un ticket anonyme', async () => {
    const res = await call('/tickets');
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw).not.toContain('tkt_secret');
    expect(raw).not.toContain('a@b.fr');
    expect(raw).not.toContain('alice');
    expect(JSON.parse(raw).data[0].userId).toBeNull();
  });

  test('une clé en lecture ne peut pas écrire', async () => {
    expect((await call('/tickets/t1/close', { method: 'POST' })).status).toBe(403);
    expect((await call('/tickets', { method: 'POST' })).status).toBe(403);
  });

  test('les règles par module de la clé ferment les tickets', async () => {
    rules = [{ featureKey: 'leveling', canView: true }];
    expect((await call('/tickets')).status).toBe(403);
    rules = [];
  });

  test('un ticket d\'un autre serveur est introuvable', async () => {
    expect((await call('/tickets/autre')).status).toBe(404);
    expect((await call('/tickets/t1')).status).toBe(200);
  });

  test('prendre en charge sans membre du staff identifié : refusé', async () => {
    permissions = ['WRITE_TICKETS'];
    const res = await call('/tickets/t1/claim', { method: 'POST' });
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe('invalid_staff');
    permissions = ['READ_TICKETS'];
  });

  test('filtrer par auteur écarte les tickets anonymes', async () => {
    await call(`/tickets?userId=${ticket.userId}&status=OPEN&priority=HIGH`);
    expect(lastWhere).toEqual({ guildId: GUILD_ID, status: 'OPEN', priority: 'HIGH', userId: ticket.userId, isAnonymous: false });
  });

  test('un filtre invalide est ignoré, jamais transmis à la base', () => {
    expect(ticketListWhere(GUILD_ID, { status: 'constructor', createdAfter: 'hier' })).toEqual({ guildId: GUILD_ID });
  });
});
