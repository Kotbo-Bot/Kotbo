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
const POWER_ROLE = '333333333333333333';
const PLAIN_ROLE = '444444444444444444';

const ticket = {
  id: 't1', guildId: GUILD_ID, status: 'OPEN', priority: 'NORMAL', tags: [], reason: 'Sujet', description: 'Détail',
  userId: '222222222222222222', username: 'alice', isAnonymous: true, webAccessToken: 'tkt_secret',
  requesterEmail: 'a@b.fr', createdAt: new Date('2026-12-01T10:00:00Z'), source: 'DISCORD',
};

let permissions = ['READ_TICKETS'];
let rules: Array<Record<string, unknown>> = [];
let lastWhere: unknown;
let lastMessagesQuery: Record<string, unknown> = {};
let saved: Record<string, unknown> | null = null;

const fauxPrisma = {
  ticket: {
    findMany: mock(async ({ where }: { where: unknown }) => { lastWhere = where; return [ticket]; }),
    findFirst: mock(async ({ where }: { where: { id: string; guildId: string } }) =>
      (where.id === ticket.id && where.guildId === GUILD_ID ? ticket : null)),
  },
  mcpKeyFeatureAccess: { findMany: mock(async () => rules) },
  guild: {
    findUnique: mock(async () => ({ ticketTypes: [{ id: 'aide', label: 'Aide' }] })),
    update: mock(async ({ data }: { data: Record<string, unknown> }) => { saved = data; return data; }),
  },
  outgoingWebhook: {
    findMany: mock(async () => [{ id: 'tickets', events: ['ticket.closed'] }, { id: 'tout', events: ['*'] }]),
    findFirst: mock(async ({ where }: { where: { id: string } }) => ({ id: where.id, events: where.id === 'tout' ? ['*'] : ['ticket.closed'] })),
  },
  ticketKbArticle: {
    findFirst: mock(async ({ where }: { where: { id: string } }) => (where.id === 'a1' ? { id: 'a1', title: 'Titre', content: 'Texte', keywords: ['k'], ticketTypeIds: [], category: null, enabled: true, position: 0 } : null)),
    update: mock(async ({ data }: { data: Record<string, unknown> }) => { saved = data; return { id: 'a1', ...data }; }),
  },
  ticketWebMessage: {
    findMany: mock(async (args: Record<string, unknown>) => {
      lastMessagesQuery = args;
      return [{ id: 'recent', createdAt: new Date(2) }, { id: 'ancien', createdAt: new Date(1) }];
    }),
  },
  ticketMacro: {
    findFirst: mock(async ({ where }: { where: { id: string } }) => ({ id: where.id, name: 'Macro', content: 'Texte', addRoleId: POWER_ROLE })),
    create: mock(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'm1', ...data })),
    update: mock(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'm1', ...data })),
  },
  wellbeingConfig: { findUnique: mock(async () => null) },
  dashboardAuditLog: { create: mock(async () => ({})) },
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

const { OUTGOING_EVENTS, subscribesTo, normalizeSubscribedEvents } = await import('../../services/integrations/outgoingWebhookEvents.js');
const { createTicketsRestRouter, ticketListWhere } = await import('../../api/mcp/ticketsRestApi.js');
const roles = new Map([
  [POWER_ROLE, { id: POWER_ROLE, name: 'Gérant', permissions: { bitfield: 0x20n } }],
  [PLAIN_ROLE, { id: PLAIN_ROLE, name: 'Client', permissions: { bitfield: 0n } }],
]);
const router = createTicketsRestRouter({ guilds: { cache: new Map([[GUILD_ID, { roles: { cache: roles }, channels: { cache: new Map() } }]]) } } as never);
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

  test("un ticket web rend ses derniers messages, dans l'ordre, et `before` remonte plus haut", async () => {
    const res = await call('/tickets/t1/messages?limit=2');
    expect((await res.json() as { data: Array<{ id: string }> }).data.map((row) => row.id)).toEqual(['ancien', 'recent']);
    expect(lastMessagesQuery).toMatchObject({ take: 2, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    await call('/tickets/t1/messages?before=ancien');
    expect(lastMessagesQuery).toMatchObject({ cursor: { id: 'ancien' }, skip: 1 });
  });

  test('une macro ne peut pas donner un rôle puissant', async () => {
    permissions = ['WRITE_TICKETS'];
    const macro = (addRoleId: string) => JSON.stringify({ name: 'Macro', content: 'Texte', addRoleId });
    const headers = { 'content-type': 'application/json' };
    expect((await call('/ticket-macros', { method: 'POST', headers, body: macro(POWER_ROLE) })).status).toBe(403);
    expect((await call('/ticket-macros', { method: 'POST', headers, body: macro(PLAIN_ROLE) })).status).toBe(201);
    // Posé depuis le dashboard, il ne bloque pas le changement du texte.
    expect((await call('/ticket-macros/m1', { method: 'PATCH', headers, body: JSON.stringify({ content: 'Autre' }) })).status).toBe(200);
    permissions = ['READ_TICKETS'];
  });

  test('prendre en charge sans membre du staff identifié : refusé', async () => {
    permissions = ['WRITE_TICKETS'];
    const res = await call('/tickets/t1/claim', { method: 'POST' });
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe('invalid_staff');
    permissions = ['READ_TICKETS'];
  });

  test('les écritures lisent leur corps : refus net, jamais une panne', async () => {
    permissions = ['WRITE_TICKETS'];
    const post = (url: string, payload: unknown) => call(url, { method: 'POST', body: JSON.stringify(payload) });
    expect((await post('/tickets', { userId: 'x' })).status).toBe(400);
    expect((await post('/tickets/t1/messages', { content: '  ' })).status).toBe(400);
    expect((await post('/tickets/t1/pause', { duration: 'un siècle' })).status).toBe(409);
    permissions = ['READ_TICKETS'];
  });

  test('filtrer par auteur écarte les tickets anonymes', async () => {
    await call(`/tickets?userId=${ticket.userId}&status=OPEN&priority=HIGH`);
    expect(lastWhere).toEqual({ guildId: GUILD_ID, status: 'OPEN', priority: 'HIGH', userId: ticket.userId, isAnonymous: false });
  });

  test('un filtre invalide est ignoré, jamais transmis à la base', () => {
    expect(ticketListWhere(GUILD_ID, { status: 'constructor', createdAfter: 'hier' })).toEqual({ guildId: GUILD_ID });
  });

  test('configuration : lecture seule refusée en écriture, puis type complété sans perdre ses champs', async () => {
    const put = () => call('/ticket-types/aide', { method: 'PUT', body: JSON.stringify({ description: 'Nouvelle' }) });
    expect((await put()).status).toBe(403);
    permissions = ['WRITE_TICKETS'];
    expect((await put()).status).toBe(200);
    expect(saved?.ticketTypes).toMatchObject([{ id: 'aide', label: 'Aide', description: 'Nouvelle' }]);
    expect((await call('/ticket-types/a:b', { method: 'PUT' })).status).toBe(400);
    expect((await call('/ticket-panel', { method: 'PATCH', body: JSON.stringify({ channelId: '333333333333333333' }) })).status).toBe(400);
    permissions = ['READ_TICKETS'];
  });

  test('openapi.json se lit sans clé et liste exactement les routes montées', async () => {
    const res = await router.request('/api/v1/openapi.json');
    expect(res.status).toBe(200);
    const doc = await res.json() as { paths: Record<string, Record<string, unknown>> };
    const documented = Object.entries(doc.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${p}`));
    const mounted = router.routes
      .filter((r) => r.method !== 'ALL' && !r.path.endsWith('openapi.json'))
      .flatMap((r) => {
        const actions = r.path.match(/:action\{(.+)\}/);
        const paths = actions ? actions[1].split('|').map((a) => r.path.replace(actions[0], a)) : [r.path];
        return paths.map((p) => `${r.method} ${p.replace(/:(\w+)/g, '{$1}')}`);
      });
    expect([...new Set(mounted)].sort()).toEqual(documented.sort());
  });

  test('webhooks : écriture requise même pour lire, événements de tickets seuls', async () => {
    expect((await call('/ticket-webhooks')).status).toBe(403);
    permissions = ['WRITE_TICKETS'];
    const res = await call('/ticket-webhooks');
    expect(res.status).toBe(200);
    expect((await res.json() as { data: Array<{ id: string }> }).data.map((h) => h.id)).toEqual(['tickets']);
    for (const events of [['*'], ['ticket.closed', 'sanction.applied'], []]) {
      const refused = await call('/ticket-webhooks', { method: 'POST', body: JSON.stringify({ name: 'x', url: 'https://exemple.fr/h', events }) });
      expect(refused.status).toBe(400);
    }
    expect((await call('/ticket-webhooks/tout', { method: 'DELETE' })).status).toBe(404);
    permissions = ['READ_TICKETS'];
  });

  test('`*` n\'inclut pas les messages, qui se demandent nommément', () => {
    expect(subscribesTo(['*'], 'ticket.closed')).toBe(true);
    expect(subscribesTo(['*'], 'ticket.message_created')).toBe(false);
    expect(subscribesTo(['*', 'ticket.message_created'], 'ticket.message_created')).toBe(true);
    expect(normalizeSubscribedEvents(['*', 'ticket.message_created'])).toEqual(['*', 'ticket.message_created']);
  });

  test('un ticket anonyme ne sort pas son auteur dans un webhook', () => {
    const base = { ticketId: 't1', userId: 'auteur', userTag: 'alice', actorId: 'auteur', anonymous: true, claimedById: null, channelId: null, ticketTypeLabel: null, subject: 's' };
    for (const type of ['ticket.claimed', 'ticket.closed', 'ticket.created']) {
      const map = OUTGOING_EVENTS.find((e) => e.type === type)!.map as (p: unknown) => Record<string, unknown>;
      const data = JSON.stringify(map({ ...base, closedById: 'auteur', openedAt: 0, timestamp: 1 }));
      expect(data).not.toContain('auteur');
      expect(data).not.toContain('alice');
    }
  });

  test('articles : un PATCH partiel garde le reste, un titre vide est refusé', async () => {
    permissions = ['WRITE_TICKETS'];
    const patch = (id: string, body: unknown) => call(`/ticket-articles/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
    expect((await patch('a1', { enabled: false })).status).toBe(200);
    expect(saved).toMatchObject({ title: 'Titre', content: 'Texte', keywords: ['k'], enabled: false });
    expect((await patch('a1', { title: '  ' })).status).toBe(400);
    expect((await patch('inconnu', { enabled: false })).status).toBe(404);
    permissions = ['READ_TICKETS'];
  });
});
