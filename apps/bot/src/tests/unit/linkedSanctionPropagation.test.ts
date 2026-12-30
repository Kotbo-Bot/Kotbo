/**
 * Sanctions de groupe sur les comptes liés : propagation sans boucle,
 * idempotente, réglable par type, et levée d'un seul coup.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { DiscordAPIError, type Client } from 'discord.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

const GUILD = '100000000000000001';
const LEAD_USER = '200000000000000001';
const ALT_1 = '200000000000000002';
const ALT_2 = '200000000000000003';

type Row = {
  id: string; guildId: string; targetUserId: string; type: string; status: string;
  groupId: string | null; archivedAt: Date | null; reason: string; weight: number;
  moderatorUserId: string; moderatorTag: string | null; expiresAt: Date | null;
};

let rows: Row[] = [];
let metadata: unknown = null;
let linkedIds: string[] = [LEAD_USER, ALT_1, ALT_2];
let idCounter = 0;
const banCalls: string[] = [];
const unbanCalls: string[] = [];
const registerBan = mock(async (p: { target: { id: string }; groupId?: string; isSync?: boolean }) => {
  const row = makeRow({ targetUserId: p.target.id, type: 'BAN', groupId: p.groupId ?? null });
  rows.push(row);
  return row;
});

function makeRow(over: Partial<Row>): Row {
  idCounter += 1;
  return {
    id: `s${idCounter}`, guildId: GUILD, targetUserId: LEAD_USER, type: 'BAN', status: 'ACTIVE', groupId: null,
    archivedAt: null, reason: 'raison', weight: 2, moderatorUserId: 'mod', moderatorTag: 'mod#0', expiresAt: null, ...over,
  };
}

const matches = (row: Row, where: Record<string, unknown>) =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && 'in' in (v as object)) return ((v as { in: unknown[] }).in).includes((row as Record<string, unknown>)[k]);
    if (v && typeof v === 'object') return true; // filtres non modélisés (not, archivedAt...) : ignorés
    return (row as Record<string, unknown>)[k] === v;
  });

const mockDb = {
  sanction: {
    findFirst: mock(async ({ where }: { where: Record<string, unknown> }) => rows.find((r) => matches(r, where)) ?? null),
    findMany: mock(async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r, where))),
    update: mock(async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
      const row = rows.find((r) => r.id === where.id)!;
      Object.assign(row, data);
      return row;
    }),
    updateMany: mock(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    }),
  },
  dashboardFeatureConfig: { findUnique: mock(async () => ({ metadata })) },
  linkedAccount: { findMany: mock(async () => []) },
  linkedAccountPrimary: { findMany: mock(async () => []), deleteMany: mock(async () => ({})), create: mock(async () => ({})) },
  $transaction: mock(async () => []),
};

function mockModule(relative: string, overrides: Record<string, unknown>): void {
  const source = path.resolve(import.meta.dir, `${relative}.ts`);
  for (const ext of ['ts', 'js']) {
    mock.module(path.resolve(import.meta.dir, `${relative}.${ext}`), () => completeModuleMock(source, overrides));
  }
}

for (const dbPath of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, dbPath), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}
mockModule('../../utils/cache', {
  cache: { wrap: async (_k: string, _t: number, fn: () => unknown) => fn(), delete: async () => undefined },
});
mockModule('../../utils/logDispatch', { resolveEventLogChannel: async () => null });
mockModule('../../api/shared/sharding', { broadcastDashboardStateChange: () => undefined });
mockModule('../../services/moderation/altAccountService', {
  getAllLinkedUserIds: async (_g: string, id: string) => (linkedIds.includes(id) ? linkedIds : [id]),
});
mockModule('../../services/moderation/sanctionService', {
  registerBanSanction: registerBan,
  notifyStaffOfSyncedSanction: async () => undefined,
});
mockModule('../../services/moderation/jailService', {
  getActiveJail: async () => null,
  isJailConfigured: async () => true,
  releaseJail: async () => true,
});

const service = await import('../../services/moderation/linkedSanctionService.js');

const erreurDiscord = (code: number, status: number) => new DiscordAPIError(
  { code, message: 'refus' }, code, status, 'GET', '/guilds/1/bans/2', { body: undefined, files: undefined },
);
const members = new Map<string, unknown>();
let unbanFailure: { id: string; error: Error } | null = null;
let banLookupFailure: Error | null = null;
const bannedIds = new Set<string>();
const guild = {
  id: GUILD,
  ownerId: 'owner',
  members: {
    fetch: async (id: string) => members.get(id) ?? null,
    ban: async (id: string) => { banCalls.push(id); bannedIds.add(id); },
    unban: async (id: string) => { if (unbanFailure?.id === id) throw unbanFailure.error; unbanCalls.push(id); bannedIds.delete(id); },
  },
  bans: { fetch: async (id: string) => { if (banLookupFailure) throw banLookupFailure; if (!bannedIds.has(id)) throw erreurDiscord(10026, 404); return {}; } },
};
const client = {
  guilds: { cache: new Map([[GUILD, guild]]), fetch: async () => guild },
  users: { fetch: async (id: string) => ({ tag: `${id}#0` }) },
} as unknown as Client;

beforeEach(() => {
  rows = [];
  metadata = null;
  unbanFailure = null;
  banLookupFailure = null;
  linkedIds = [LEAD_USER, ALT_1, ALT_2];
  banCalls.length = 0;
  unbanCalls.length = 0;
  bannedIds.clear();
  registerBan.mockClear();
  for (const id of linkedIds) members.set(id, { id, user: { tag: `${id}#0` }, permissions: { has: () => false } });
});

describe('propagation aux comptes liés', () => {
  test('une sanction se recopie une fois sur chaque autre compte, avec la même clé de groupe', async () => {
    const lead = makeRow({});
    rows.push(lead);
    await service.propagateToLinkedAccounts({ client, sanction: lead as never });

    expect(banCalls.sort()).toEqual([ALT_1, ALT_2]);
    const copies = rows.filter((r) => r.id !== lead.id);
    expect(copies).toHaveLength(2);
    expect(copies.every((c) => c.groupId === lead.id)).toBe(true);
    expect(rows.find((r) => r.id === lead.id)!.groupId).toBe(lead.id);
    for (const call of registerBan.mock.calls) expect(call[0].isSync).toBe(true);
  });

  test('relancée, elle ne crée rien de plus (idempotente)', async () => {
    const lead = makeRow({});
    rows.push(lead);
    await service.propagateToLinkedAccounts({ client, sanction: lead as never });
    await service.propagateToLinkedAccounts({ client, sanction: rows.find((r) => r.id === lead.id) as never });

    expect(rows).toHaveLength(3);
    expect(registerBan).toHaveBeenCalledTimes(2);
  });

  test('une copie ne se repropage jamais (pas de boucle)', async () => {
    const lead = makeRow({});
    rows.push(lead);
    await service.propagateToLinkedAccounts({ client, sanction: lead as never });
    registerBan.mockClear();
    banCalls.length = 0;

    const copy = rows.find((r) => r.targetUserId === ALT_1)!;
    await service.propagateToLinkedAccounts({ client, sanction: copy as never });

    expect(registerBan).not.toHaveBeenCalled();
    expect(banCalls).toEqual([]);
  });

  test('un type désactivé dans les réglages ne se propage pas', async () => {
    metadata = { linkedSanctions: { propagate: { BAN: false } } };
    const lead = makeRow({});
    rows.push(lead);
    await service.propagateToLinkedAccounts({ client, sanction: lead as never });

    expect(registerBan).not.toHaveBeenCalled();
    expect(rows).toHaveLength(1);
  });

  test('un compte absent du serveur est banni par son id', async () => {
    members.delete(ALT_2);
    const lead = makeRow({});
    rows.push(lead);
    await service.propagateToLinkedAccounts({ client, sanction: lead as never });

    expect(banCalls).toContain(ALT_2);
  });
});

describe('rattrapage à la liaison', () => {
  test('un bannissement définitif en cours s\'applique aux comptes liés, même absents, sans mode Piège', async () => {
    const lead = makeRow({ status: 'RESOLVED' });
    rows.push(lead);
    bannedIds.add(LEAD_USER);
    members.delete(ALT_2);

    await service.onAccountsLinked(client, GUILD, [LEAD_USER, ALT_1]);
    await service.onAccountsLinked(client, GUILD, [LEAD_USER, ALT_1]);

    expect(banCalls.sort()).toEqual([ALT_1, ALT_2]);
  });

  test('un type désactivé ou un bannissement déjà levé ne s\'applique pas', async () => {
    rows.push(makeRow({ status: 'RESOLVED' }));
    await service.onAccountsLinked(client, GUILD, [LEAD_USER, ALT_1]);
    metadata = { linkedSanctions: { propagate: { BAN: false } } };
    bannedIds.add(LEAD_USER);
    await service.onAccountsLinked(client, GUILD, [LEAD_USER, ALT_1]);

    expect(banCalls).toEqual([]);
  });
});

describe('levée d\'un groupe', () => {
  test('lève tous les bannissements du groupe et clôt les sanctions actives', async () => {
    const lead = makeRow({});
    rows.push(lead);
    await service.propagateToLinkedAccounts({ client, sanction: lead as never });

    const lifted = await service.liftSanctionGroup(client, GUILD, lead.id, 'levée');

    expect(unbanCalls.sort()).toEqual([ALT_1, ALT_2]);
    expect(lifted).toBe(2);
    expect(rows.every((r) => r.status === 'RESOLVED')).toBe(true);
  });

  test('relancée, elle ne débannit plus personne', async () => {
    const lead = makeRow({});
    rows.push(lead);
    await service.propagateToLinkedAccounts({ client, sanction: lead as never });
    await service.liftSanctionGroup(client, GUILD, lead.id, 'levée');
    unbanCalls.length = 0;

    expect(await service.liftSanctionGroup(client, GUILD, lead.id, 'levée')).toBe(0);
    expect(unbanCalls).toEqual([]);
  });

  test('un compte que Discord refuse de débannir garde sa sanction active, et se reprend', async () => {
    const lead = makeRow({});
    rows.push(lead);
    await service.propagateToLinkedAccounts({ client, sanction: lead as never });
    unbanFailure = { id: ALT_1, error: erreurDiscord(50013, 403) };

    expect(await service.liftSanctionGroup(client, GUILD, lead.id, 'levée')).toBe(1);
    expect(rows.find((r) => r.targetUserId === ALT_1)!.status).toBe('ACTIVE');
    expect(rows.find((r) => r.targetUserId === ALT_2)!.status).toBe('RESOLVED');

    unbanFailure = null;
    expect(await service.liftSanctionGroup(client, GUILD, lead.id, 'levée')).toBe(1);
    expect(rows.every((r) => r.status === 'RESOLVED')).toBe(true);
  });

  test('une panne pendant la lecture des bannissements ne clôt rien', async () => {
    const lead = makeRow({ type: 'TEMP_BAN' });
    rows.push(lead);
    await service.propagateToLinkedAccounts({ client, sanction: lead as never });
    banLookupFailure = erreurDiscord(0, 503);

    expect(await service.liftSanctionGroup(client, GUILD, lead.id, 'levée')).toBe(0);
    expect(rows.every((r) => r.status === 'ACTIVE')).toBe(true);
  });

  test('un timeout se clôt si le membre est parti, pas si Discord refuse', async () => {
    const parti = makeRow({ type: 'TIMEOUT', targetUserId: ALT_1, groupId: 'g' });
    const refuse = makeRow({ type: 'TIMEOUT', targetUserId: ALT_2, groupId: 'g' });
    rows.push(parti, refuse);
    members.delete(ALT_1);
    members.set(ALT_2, { isCommunicationDisabled: () => true, timeout: async () => { throw erreurDiscord(50013, 403); } });

    await service.liftSanctionGroup(client, GUILD, 'g', 'levée');

    expect(parti.status).toBe('RESOLVED');
    expect(refuse.status).toBe('ACTIVE');
  });

  test('deux levées simultanées du même groupe : la seconde ne fait rien (verrou)', async () => {
    const lead = makeRow({});
    rows.push(lead);
    await service.propagateToLinkedAccounts({ client, sanction: lead as never });

    const [a, b] = await Promise.all([
      service.liftSanctionGroup(client, GUILD, lead.id, 'levée'),
      service.liftSanctionGroup(client, GUILD, lead.id, 'levée'),
    ]);

    expect([a, b].sort()).toEqual([0, 2]);
    expect(unbanCalls).toHaveLength(2);
  });
});

describe('sanction de groupe en une seule ligne', () => {
  test('expandSanctionGroups ajoute les sanctions du même groupe', async () => {
    const lead = makeRow({});
    rows.push(lead);
    await service.propagateToLinkedAccounts({ client, sanction: lead as never });
    const copy = rows.find((r) => r.targetUserId === ALT_1)!;

    const expanded = await service.expandSanctionGroups(GUILD, [copy.id]);

    expect(expanded.sort()).toEqual(rows.map((r) => r.id).sort());
  });

  test('une sanction sans groupe reste seule', async () => {
    const solo = makeRow({});
    rows.push(solo);
    expect(await service.expandSanctionGroups(GUILD, [solo.id])).toEqual([solo.id]);
  });
});
