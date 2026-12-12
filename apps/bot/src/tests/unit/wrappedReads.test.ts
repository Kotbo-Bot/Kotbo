import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

// --- base en mémoire : aucune base réelle
type Row = Record<string, unknown> & { guildId: string; userId: string; year: number; kind: string; frozenAt: Date | null };
let rows: Row[] = [];
let settings: Record<string, { publicEnabled: boolean; lockOverride: boolean | null }> = {};
let economyOn = true;
let isMember = true;

const keyOf = (k: { guildId: string; userId: string; year: number; kind: string }) => `${k.guildId}|${k.userId}|${k.year}|${k.kind}`;
const find = (k: { guildId: string; userId: string; year: number; kind: string }) => rows.find((r) => keyOf(r) === keyOf(k)) ?? null;

const wrappedSnapshot = {
  findUnique: mock(async ({ where }: { where: Record<string, unknown> }) =>
    where.guildId_userId_year_kind ? find(where.guildId_userId_year_kind as never) : rows.find((r) => r.shareToken === where.shareToken) ?? null),
  upsert: mock(async ({ where, create, update }: { where: { guildId_userId_year_kind: never }; create: Row; update: Record<string, unknown> }) => {
    const row = find(where.guildId_userId_year_kind);
    if (row) { Object.assign(row, update); return row; }
    const created = { shareToken: null, sharedAt: null, revokedAt: null, ...create } as Row;
    rows.push(created);
    return created;
  }),
  update: mock(async ({ where, data }: { where: { guildId_userId_year_kind: never }; data: Record<string, unknown> }) => {
    const row = find(where.guildId_userId_year_kind)!;
    Object.assign(row, data);
    return row;
  }),
  updateMany: mock(async ({ where, data }: { where: { year: number; frozenAt: null }; data: { frozenAt: Date } }) => {
    const hit = rows.filter((r) => r.year === where.year && r.frozenAt === null);
    hit.forEach((r) => { r.frozenAt = data.frozenAt; });
    return { count: hit.length };
  }),
  findMany: mock(async () => []),
  deleteMany: mock(async ({ where }: { where: { guildId?: string; userId?: string } }) => {
    const before = rows.length;
    rows = rows.filter((r) => !(where.guildId !== undefined ? r.guildId === where.guildId : r.userId === where.userId));
    return { count: before - rows.length };
  }),
};
const mockDb = {
  wrappedSnapshot,
  wrappedSlideReaction: { deleteMany: mock(async () => ({ count: 0 })) },
  wrappedGuildSetting: {
    findUnique: mock(async ({ where }: { where: { guildId: string } }) => settings[where.guildId] ?? null),
    upsert: mock(async () => ({})),
  },
  guild: { findMany: mock(async () => [{ id: '111111111111111111' }]) },
  $executeRaw: mock(async () => 0),
};
for (const p of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, p), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

// --- calculs canned : on vérifie qui est calculé, pas comment
const snap = (kind: string, extra: Record<string, unknown> = {}) => ({
  meta: { schemaVersion: 1, year: 2026, kind, route: 'full', since: {}, frozen: false, frozenAt: null },
  slides: [{ id: 'intro' }, { id: 'rpg' }, { id: 'accomplices' }, { id: 'staff' }, { id: 'podium' }, { id: 'end' }],
  ...extra,
});
const computeMember = mock(async (_c: unknown, guildId: string, userId: string) => snap('member', { subject: { userId }, guild: { id: guildId } }));
const computeServer = mock(async () => snap('server'));
const computeStaff = mock(async () => snap('staff', {
  sheets: { u1: { person: { userId: 'u1' } }, u2: { person: { userId: 'u2' } } },
}));
const computeGlobal = mock(async () => snap('global'));
for (const [name, fn] of [['computeMember', computeMember], ['computeServer', computeServer], ['computeStaff', computeStaff], ['computeGlobal', computeGlobal]] as const) {
  for (const ext of ['ts', 'js']) {
    mock.module(path.resolve(import.meta.dir, `../../services/wrapped/${name}.${ext}`), () => ({
      [`compute${name.slice(7)}Snapshot`]: fn,
    }));
  }
}
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../services/core/moduleGate.${ext}`), () => ({ isModuleEnabled: async () => economyOn }));
  mock.module(path.resolve(import.meta.dir, `../../services/system/customDomain.${ext}`), () => ({ isOutOfDomainScope: () => false, isDomainOnlyElsewhere: () => false }));
}

const reads = await import('../../services/wrapped/wrappedReads');
const service = await import('../../services/wrapped/wrappedService');

const GUILD = '111111111111111111';
const ALICE = '222222222222222222';
const BOB = '333333333333333333';
const open = new Date('2026-12-26T10:00:00Z');
const locked = new Date('2026-12-10T10:00:00Z');

const client = {
  guilds: { cache: { get: () => ({ members: { fetch: async () => { if (!isMember) throw new Error('Unknown Member'); return {}; } } }), has: () => true } },
  rest: { get: async () => { throw new Error('inconnu'); } },
} as never;

beforeEach(() => {
  rows = [];
  settings = {};
  economyOn = true;
  isMember = true;
  for (const fn of [computeMember, computeServer, computeStaff, computeGlobal]) fn.mockClear();
});

describe('Wrapped membre : vie privée', () => {
  test('on ne lit que son propre Wrapped : la ligne est celle de la session', async () => {
    await reads.readMemberWrapped(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: open });
    expect(computeMember).toHaveBeenCalledTimes(1);
    expect(computeMember.mock.calls[0]![2]).toBe(ALICE);
    expect(rows.map((r) => r.userId)).toEqual([ALICE]);
    // Bob ouvre le sien : jamais celui d'Alice.
    const bob = await reads.readMemberWrapped(client, { viewerId: BOB, guildId: GUILD, isBotAdmin: false, now: open });
    expect((bob.snapshot as unknown as { subject: { userId: string } }).subject.userId).toBe(BOB);
  });

  test('avant le 25/12 seuls les admins Kotbo lisent, un serveur de test peut être ouvert', async () => {
    await expect(reads.readMemberWrapped(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: locked })).rejects.toMatchObject({ status: 403 });
    expect(computeMember).not.toHaveBeenCalled();
    await expect(reads.readMemberWrapped(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: true, now: locked })).resolves.toMatchObject({ viewer: 'owner' });
    settings[GUILD] = { publicEnabled: false, lockOverride: true };
    await expect(reads.readMemberWrapped(client, { viewerId: BOB, guildId: GUILD, isBotAdmin: false, now: locked })).resolves.toBeTruthy();
  });

  test('un non-membre n’obtient rien', async () => {
    isMember = false;
    await expect(reads.readMemberWrapped(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: open })).rejects.toMatchObject({ status: 404 });
    expect(computeMember).not.toHaveBeenCalled();
  });

  test('identifiant de serveur invalide : refusé avant tout calcul', async () => {
    await expect(reads.readMemberWrapped(client, { viewerId: ALICE, guildId: '../etc', isBotAdmin: false, now: open })).rejects.toMatchObject({ status: 404 });
  });

  test('module RPG éteint : la slide RPG est retirée à la lecture', async () => {
    economyOn = false;
    const result = await reads.readMemberWrapped(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: open });
    expect(result.snapshot.slides.map((s) => s.id)).not.toContain('rpg');
    economyOn = true;
    expect((await reads.readMemberWrapped(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: open })).snapshot.slides.map((s) => s.id)).toContain('rpg');
  });
});

describe('partage par jeton', () => {
  test('partager, lire sans compte (sans complices), révoquer', async () => {
    await reads.readMemberWrapped(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: open });
    const share = await service.shareMemberWrapped(GUILD, ALICE);
    expect(share.shared).toBe(true);
    expect(share.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    // Repartager ne change pas le jeton.
    expect((await service.shareMemberWrapped(GUILD, ALICE)).token).toBe(share.token);

    const publicRead = await reads.readPublicShared(share.token!, open);
    expect(publicRead.snapshot.slides.map((s) => s.id as string)).toEqual(['intro', 'rpg', 'podium', 'end']);

    await service.revokeMemberShare(GUILD, ALICE);
    await expect(reads.readPublicShared(share.token!, open)).rejects.toMatchObject({ status: 404 });
  });

  test('jeton inconnu ou mal formé : 404, sans fuite', async () => {
    await expect(reads.readPublicShared('x'.repeat(32), open)).rejects.toMatchObject({ status: 404 });
    await expect(reads.readPublicShared("'; DROP TABLE", open)).rejects.toMatchObject({ status: 404 });
  });

  test('un recalcul nocturne ne touche pas au partage', async () => {
    await reads.readMemberWrapped(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: open });
    const { token } = await service.shareMemberWrapped(GUILD, ALICE);
    await service.getOrComputeRow(client, 'member', GUILD, ALICE, { force: true, now: open });
    expect(rows.find((r) => r.userId === ALICE)!.shareToken).toBe(token);
  });

  test('serveur refermé par un admin Kotbo : le lien ne répond plus', async () => {
    await reads.readMemberWrapped(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: open });
    const { token } = await service.shareMemberWrapped(GUILD, ALICE);
    settings[GUILD] = { publicEnabled: false, lockOverride: false };
    await expect(reads.readPublicShared(token!, open)).rejects.toMatchObject({ status: 404 });
  });

  test('impossible de partager un Wrapped jamais ouvert', async () => {
    await expect(service.shareMemberWrapped(GUILD, ALICE)).rejects.toMatchObject({ status: 404 });
  });
});

describe('lectures publiques : aucune fuite', () => {
  test('le Wrapped membre partagé ne contient ni complices, ni staff, ni identifiant, et suit le filtre RPG', async () => {
    await reads.readMemberWrapped(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: open });
    const { token } = await service.shareMemberWrapped(GUILD, ALICE);
    economyOn = false;
    const body = JSON.stringify(await reads.readPublicShared(token!, open));
    const ids = JSON.parse(body).snapshot.slides.map((s: { id: string }) => s.id);
    expect(ids).not.toContain('accomplices');
    expect(ids).not.toContain('staff');
    expect(ids).not.toContain('rpg');
    expect(body).not.toContain(ALICE);
  });

  test('le Wrapped serveur public suit aussi le filtre RPG', async () => {
    settings[GUILD] = { publicEnabled: true, lockOverride: null };
    economyOn = false;
    const result = await reads.readPublicServer(client, GUILD, open);
    expect(result.snapshot.slides.map((s) => s.id as string)).not.toContain('rpg');
  });
});

describe('Wrapped serveur public', () => {
  test('refusé tant qu’un admin ne l’a pas activé, puis sans le podium nominatif', async () => {
    await expect(reads.readPublicServer(client, GUILD, open)).rejects.toMatchObject({ status: 404 });
    settings[GUILD] = { publicEnabled: true, lockOverride: null };
    const result = await reads.readPublicServer(client, GUILD, open);
    expect(result.snapshot.slides.map((s) => s.id)).not.toContain('podium');
    await expect(reads.readPublicServer(client, GUILD, locked)).rejects.toMatchObject({ status: 404 });
  });
});

describe('Wrapped staff : trois niveaux', () => {
  const read = (viewerId: string, access: { canViewDashboard: boolean; canManageSettings: boolean }) =>
    reads.readStaffWrapped(client, { viewerId, guildId: GUILD, isBotAdmin: false, access, now: open });

  test('un non-staff est refusé', async () => {
    await expect(read(ALICE, { canViewDashboard: false, canManageSettings: false })).rejects.toMatchObject({ status: 403 });
  });

  test('le staff voit le bilan d’équipe et sa seule fiche', async () => {
    const result = await read('u1', { canViewDashboard: true, canManageSettings: false });
    expect(Object.keys(result.snapshot.sheets)).toEqual(['u1']);
    expect(result.viewer).toBe('staff');
  });

  test('un staff sans fiche n’en reçoit aucune ; l’admin les voit toutes', async () => {
    expect(Object.keys((await read('u9', { canViewDashboard: true, canManageSettings: false })).snapshot.sheets)).toEqual([]);
    const admin = await read('u9', { canViewDashboard: true, canManageSettings: true });
    expect(Object.keys(admin.snapshot.sheets).sort()).toEqual(['u1', 'u2']);
    expect(admin.viewer).toBe('admin');
  });
});

describe('gel', () => {
  const afterFreeze = new Date('2027-01-02T10:00:00Z');

  test('un snapshot figé n’est jamais recalculé à l’ouverture', async () => {
    await service.getOrComputeRow(client, 'server', GUILD, null, { now: new Date('2026-12-20T10:00:00Z') });
    await service.freezeAll(afterFreeze);
    computeServer.mockClear();
    await service.getOrComputeRow(client, 'server', GUILD, null, { now: afterFreeze });
    expect(computeServer).not.toHaveBeenCalled();
  });

  test('un snapshot calculé après le gel naît figé', async () => {
    await service.getOrComputeRow(client, 'member', GUILD, ALICE, { now: afterFreeze });
    expect(rows[0]!.frozenAt).toEqual(afterFreeze);
  });

  test('le cron nocturne après le gel fige et ne calcule rien', async () => {
    await service.getOrComputeRow(client, 'server', GUILD, null, { now: new Date('2026-12-20T10:00:00Z') });
    computeServer.mockClear();
    await service.runWrappedNightly(client, afterFreeze);
    expect(computeServer).not.toHaveBeenCalled();
    expect(rows.every((r) => r.frozenAt !== null)).toBe(true);
  });

  test('le cron avant le gel recalcule serveur et staff', async () => {
    await service.runWrappedNightly(client, new Date('2026-12-20T03:30:00Z'));
    expect(computeServer).toHaveBeenCalledTimes(1);
    expect(computeStaff).toHaveBeenCalledTimes(1);
  });

  test('une génération admin forcée réécrit un snapshot figé sans le dégeler', async () => {
    await service.getOrComputeRow(client, 'server', GUILD, null, { now: afterFreeze });
    computeServer.mockClear();
    const row = await service.getOrComputeRow(client, 'server', GUILD, null, { force: true, now: afterFreeze, asOf: new Date('2026-06-01') });
    expect(computeServer).toHaveBeenCalledTimes(1);
    expect(row.frozenAt).not.toBeNull();
  });
});

describe('purge', () => {
  test('purger un serveur supprime ses snapshots et eux seuls', async () => {
    await service.getOrComputeRow(client, 'member', GUILD, ALICE, { now: open });
    await service.getOrComputeRow(client, 'global', null, ALICE, { now: open });
    expect(await service.purgeGuildWrapped(GUILD)).toBe(1);
    expect(rows.map((r) => r.kind)).toEqual(['global']);
  });
});
