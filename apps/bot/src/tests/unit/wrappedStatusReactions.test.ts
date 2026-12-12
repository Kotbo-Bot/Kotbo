import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

// --- base en mémoire : aucune base réelle
type Reaction = { guildId: string; slideId: string; emoji: string; userId: string };
let reactions: Reaction[] = [];
let guildRow: { analyticsEnabled: boolean } | null = { analyticsEnabled: true };
let setting: { lockOverride: boolean | null } | null = null;
let serverRoute: string | null = null;
let memberRow: { userId: string } | null = null;
let announcement: { enabled: boolean; channelId: string | null } | null = null;
let isMember = true;
const erased: Record<string, unknown[]> = {};

const sameKey = (a: Reaction, b: Partial<Reaction>) => Object.entries(b).every(([k, v]) => a[k as keyof Reaction] === v);
const eraser = (name: string) => mock(async (args: unknown) => { (erased[name] ??= []).push(args); return { count: 2 }; });

const mockDb = {
  guild: {
    findUnique: mock(async () => guildRow),
    findMany: mock(async ({ where }: { where: { id: { in: string[] } } }) => (guildRow?.analyticsEnabled ? where.id.in.map((id) => ({ id })) : [])),
  },
  wrappedGuildSetting: {
    findUnique: mock(async () => setting),
    findMany: mock(async () => []),
  },
  wrappedSnapshot: {
    findUnique: mock(async ({ where }: { where: { guildId_userId_year_kind: { kind: string } } }) =>
      where.guildId_userId_year_kind.kind === 'server' ? (serverRoute ? { route: serverRoute } : null) : memberRow),
    findMany: mock(async () => (memberRow ? [{ guildId: GUILD }] : [])),
    deleteMany: eraser('wrappedSnapshot'),
  },
  wrappedAnnouncement: { findUnique: mock(async () => announcement) },
  memberDailyStat: { findMany: mock(async () => [{ guildId: GUILD }]) },
  wrappedSlideReaction: {
    groupBy: mock(async ({ where }: { where: { guildId: string } }) => {
      const grouped = new Map<string, number>();
      for (const r of reactions.filter((x) => x.guildId === where.guildId)) grouped.set(`${r.slideId}|${r.emoji}`, (grouped.get(`${r.slideId}|${r.emoji}`) ?? 0) + 1);
      return [...grouped].map(([k, n]) => ({ slideId: k.split('|')[0], emoji: k.split('|')[1], _count: { _all: n } }));
    }),
    findMany: mock(async ({ where }: { where: Partial<Reaction> }) => reactions.filter((r) => sameKey(r, where))),
    createMany: mock(async ({ data, skipDuplicates }: { data: Reaction[]; skipDuplicates: boolean }) => {
      for (const row of data) {
        const dup = reactions.some((r) => sameKey(r, row));
        if (dup && !skipDuplicates) throw new Error('unique');
        if (!dup) reactions.push(row);
      }
      return { count: data.length };
    }),
    deleteMany: mock(async ({ where }: { where: Partial<Reaction> }) => {
      const before = reactions.length;
      reactions = reactions.filter((r) => !sameKey(r, where));
      (erased.wrappedSlideReaction ??= []).push(where);
      return { count: before - reactions.length };
    }),
  },
  memberHourlyStat: { deleteMany: eraser('memberHourlyStat') },
  memberGainDailyStat: { deleteMany: eraser('memberGainDailyStat') },
  wrappedBaseline: { deleteMany: eraser('wrappedBaseline') },
  memberRoleGain: { deleteMany: eraser('memberRoleGain') },
  voiceCoPresenceDailyStat: { deleteMany: eraser('voiceCoPresenceDailyStat') },
  staffGradeChange: { deleteMany: eraser('staffGradeChange') },
};
for (const p of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, p), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../services/core/moduleGate.${ext}`), () => ({ isModuleEnabled: async () => true }));
  mock.module(path.resolve(import.meta.dir, `../../services/system/customDomain.${ext}`), () => ({ isOutOfDomainScope: () => false, isDomainOnlyElsewhere: () => false }));
}

const status = await import('../../services/wrapped/wrappedStatus');
const react = await import('../../services/wrapped/wrappedReactions');
const { eraseMemberWrapped } = await import('../../services/wrapped/wrappedErasure');
const { WRAPPED_REACTION_EMOJIS } = await import('@kotbo/contracts');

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
  reactions = [];
  guildRow = { analyticsEnabled: true };
  setting = null;
  serverRoute = null;
  memberRow = null;
  announcement = null;
  isMember = true;
  for (const key of Object.keys(erased)) delete erased[key];
});

describe('statut léger', () => {
  test('verrou fermé : open false, rien à lire, aucun calcul', async () => {
    const res = await status.readGuildStatus(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: locked });
    expect(res).toMatchObject({ available: false, open: false, route: 'full', hasMemberSnapshot: false, announce: { enabled: true, channelId: null } });
    expect(res.publicFrom).toBe('2026-12-24T23:00:00.000Z');
  });

  test('verrou ouvert, snapshots existants, réglage d’annonce', async () => {
    serverRoute = 'small';
    memberRow = { userId: ALICE };
    announcement = { enabled: false, channelId: '444444444444444444' };
    const res = await status.readGuildStatus(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: open });
    expect(res).toMatchObject({ available: true, open: true, route: 'small', hasMemberSnapshot: true, announce: { enabled: false, channelId: '444444444444444444' } });
  });

  test('statistiques coupées : route none, indisponible', async () => {
    guildRow = { analyticsEnabled: false };
    const res = await status.readGuildStatus(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: open });
    expect(res).toMatchObject({ available: false, open: true, route: 'none' });
  });

  test('override du serveur et admin Kotbo ouvrent avant la date ; non-membre refusé', async () => {
    setting = { lockOverride: true };
    expect((await status.readGuildStatus(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: locked })).open).toBe(true);
    setting = null;
    expect((await status.readGuildStatus(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: true, now: locked })).open).toBe(true);
    isMember = false;
    await expect(status.readGuildStatus(client, { viewerId: BOB, guildId: GUILD, isBotAdmin: false, now: open })).rejects.toMatchObject({ status: 404 });
    expect((await status.readGuildStatus(client, { viewerId: BOB, guildId: GUILD, isBotAdmin: true, now: open })).open).toBe(true);
  });

  test('statut global : serveurs actifs, ouverture par serveur', async () => {
    memberRow = { userId: ALICE };
    const res = await status.readGlobalStatus({ viewerId: ALICE, isBotAdmin: false, now: open });
    expect(res.open).toBe(true);
    expect(res.guilds).toEqual([{ guildId: GUILD, open: true, hasMemberSnapshot: true }]);
    const closed = await status.readGlobalStatus({ viewerId: ALICE, isBotAdmin: false, now: locked });
    expect(closed.guilds).toEqual([{ guildId: GUILD, open: false, hasMemberSnapshot: true }]);
  });
});

describe('réactions emoji', () => {
  const put = (viewerId: string, body: unknown, over: Record<string, unknown> = {}) =>
    react.setReaction(client, { viewerId, guildId: GUILD, isBotAdmin: false, present: true, now: open, ...react.parseReactionBody(body), ...over });

  test('liste blanche : emoji et slide inconnus refusés', () => {
    expect(() => react.parseReactionBody({ slideId: 'activity', emoji: '💩' })).toThrow();
    expect(() => react.parseReactionBody({ slideId: 'nimporte', emoji: '🔥' })).toThrow();
    expect(() => react.parseReactionBody(null)).toThrow();
    expect(WRAPPED_REACTION_EMOJIS).toHaveLength(6);
    expect(react.parseReactionBody({ slideId: 'activity', emoji: '🔥' })).toEqual({ slideId: 'activity', emoji: '🔥' });
  });

  test('poser deux fois la même réaction est idempotent ; les compteurs agrègent sans nommer personne', async () => {
    await put(ALICE, { slideId: 'activity', emoji: '🔥' });
    await put(ALICE, { slideId: 'activity', emoji: '🔥' });
    const res = await put(BOB, { slideId: 'activity', emoji: '🔥' });
    expect(reactions).toHaveLength(2);
    expect(res.counts).toEqual({ activity: { '🔥': 2 } });
    expect(res.mine).toEqual({ activity: ['🔥'] });
    expect(JSON.stringify(res)).not.toContain(ALICE);
  });

  test('retirer est idempotent et ne touche que ses propres réactions', async () => {
    await put(ALICE, { slideId: 'activity', emoji: '🔥' });
    await put(BOB, { slideId: 'activity', emoji: '🔥' });
    const del = (viewerId: string) => put(viewerId, { slideId: 'activity', emoji: '🔥' }, { present: false });
    expect((await del(ALICE)).counts).toEqual({ activity: { '🔥': 1 } });
    expect((await del(ALICE)).counts).toEqual({ activity: { '🔥': 1 } });
    expect(reactions.map((r) => r.userId)).toEqual([BOB]);
  });

  test('un membre peut poser plusieurs emojis sur plusieurs slides', async () => {
    await put(ALICE, { slideId: 'activity', emoji: '🔥' });
    await put(ALICE, { slideId: 'activity', emoji: '💜' });
    const res = await put(ALICE, { slideId: 'recordDay', emoji: '😮' });
    expect([...(res.mine.activity ?? [])].map(String).sort()).toEqual((['💜', '🔥'] as string[]).sort());
    expect(res.mine.recordDay).toEqual(['😮']);
  });

  test('verrou fermé : refusé même en lecture, sauf admin Kotbo', async () => {
    await expect(put(ALICE, { slideId: 'activity', emoji: '🔥' }, { now: locked })).rejects.toMatchObject({ status: 403 });
    await expect(react.readReactions(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: false, now: locked })).rejects.toMatchObject({ status: 403 });
    await expect(react.readReactions(client, { viewerId: ALICE, guildId: GUILD, isBotAdmin: true, now: locked })).resolves.toBeTruthy();
    expect(reactions).toHaveLength(0);
  });

  test('non-membre : ni écriture ni lecture ; l’admin Kotbo lit mais n’écrit pas', async () => {
    isMember = false;
    await expect(put(BOB, { slideId: 'activity', emoji: '🔥' })).rejects.toMatchObject({ status: 404 });
    await expect(react.readReactions(client, { viewerId: BOB, guildId: GUILD, isBotAdmin: false, now: open })).rejects.toMatchObject({ status: 404 });
    await expect(react.readReactions(client, { viewerId: BOB, guildId: GUILD, isBotAdmin: true, now: open })).resolves.toBeTruthy();
    await expect(put(BOB, { slideId: 'activity', emoji: '🔥' }, { isBotAdmin: true })).rejects.toMatchObject({ status: 404 });
  });

  test('statistiques coupées : refusé', async () => {
    guildRow = { analyticsEnabled: false };
    await expect(put(ALICE, { slideId: 'activity', emoji: '🔥' })).rejects.toMatchObject({ status: 403 });
  });
});

describe('effacement manuel d’un membre', () => {
  test('couvre snapshots, réactions, collectes, vocal partagé et grades', async () => {
    const report = await eraseMemberWrapped(ALICE);
    expect(Object.keys(report).sort()).toEqual([
      'memberGainDailyStat', 'memberHourlyStat', 'memberRoleGain', 'staffGradeChange',
      'voiceCoPresenceDailyStat', 'wrappedBaseline', 'wrappedSlideReaction', 'wrappedSnapshot',
    ].sort());
    expect(erased.wrappedSnapshot).toEqual([{ where: { userId: ALICE } }]);
    expect(erased.voiceCoPresenceDailyStat).toEqual([{ where: { OR: [{ userIdA: ALICE }, { userIdB: ALICE }] } }]);
  });

  test('purgeUserWrapped retire aussi les réactions', async () => {
    reactions = [{ guildId: GUILD, slideId: 'activity', emoji: '🔥', userId: ALICE }, { guildId: GUILD, slideId: 'activity', emoji: '🔥', userId: BOB }];
    const { purgeUserWrapped, purgeGuildWrapped } = await import('../../services/wrapped/wrappedService');
    await purgeUserWrapped(ALICE);
    expect(reactions.map((r) => r.userId)).toEqual([BOB]);
    await purgeGuildWrapped(GUILD);
    expect(reactions).toHaveLength(0);
  });
});
