import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { Collection } from 'discord.js';

// Jeu de données de test : un membre très noctambule sur un serveur assez actif. Aucune base réelle.
let activity = { active: 80, messages: 90_000 };
const sqlOf = (strings: TemplateStringsArray) => strings.join('?');

const days = Array.from({ length: 60 }, (_, i) => ({
  dateKey: new Date(Date.UTC(2026, 2, 1 + i)).toISOString().slice(0, 10),
  messagesCount: 10, voiceMinutes: i < 30 ? 20 : 0, reactionsCount: 2,
}));

const db = {
  guild: { findUnique: mock(async () => ({ timezone: 'Europe/Paris', analyticsEnabled: true })) },
  wrappedBaseline: { findFirst: mock(async () => null), findUnique: mock(async () => null) },
  $queryRaw: mock(async (strings: TemplateStringsArray) => {
    const sql = sqlOf(strings);
    if (sql.includes('AS active')) return [activity];
    // 80 membres classés, dont 2 loin devant.
    if (sql.includes('AS v FROM member_daily_stats')) return Array.from({ length: 80 }, (_, i) => ({ v: i < 2 ? 1_000_000 : 1 }));
    return [];
  }),
  memberDailyStat: { findMany: mock(async () => days) },
  memberHourlyStat: {
    findMany: mock(async () => [
      // 22 h UTC un jour d'hiver = 23 h à Paris ; 22 h UTC en été = minuit : deux heures de nuit.
      { dateKey: '2026-03-02', hour: 22, messagesCount: 400 },
      { dateKey: '2026-07-10', hour: 22, messagesCount: 200 },
    ]),
  },
  messageContentDailyStat: {
    groupBy: mock(async () => [
      { channelId: 'c1', _sum: { messages: 300, withMarkdown: 60, mdBold: 50, mdInlineCode: 5, mdCodeBlock: 1, mdQuote: 3, mdSpoiler: 1, mdHeading: 0 } },
      { channelId: 'c2', _sum: { messages: 200, withMarkdown: 0 } },
      { channelId: 'c3', _sum: { messages: 100, withMarkdown: 0 } },
      { channelId: 'gone', _sum: { messages: 100, withMarkdown: 0 } },
    ]),
  },
  contentItemDailyStat: { groupBy: mock(async () => [{ kind: 'emoji_unicode', key: '💀', _sum: { count: 80 } }]) },
  memberInteractionDailyStat: {
    groupBy: mock(async (args: { by: string[] }) =>
      args.by[0] === 'targetUserId'
        ? [{ targetUserId: 'p1', _sum: { replies: 30, mentions: 5 } }, { targetUserId: 'p2', _sum: { replies: 25, mentions: 0 } }, { targetUserId: 'p3', _sum: { replies: 20, mentions: 1 } }, { targetUserId: 'left', _sum: { replies: 90, mentions: 0 } }, { targetUserId: 'p4', _sum: { replies: 3, mentions: 0 } }]
        : [{ userId: 'p1', _sum: { replies: 4, mentions: 2 } }]),
  },
  memberProfile: {
    findUnique: mock(async () => ({ guildJoinedAt: new Date('2025-01-02T00:00:00Z') })),
    findMany: mock(async () => [{ userId: 'left', guildLeftAt: new Date('2026-05-01'), isBot: false }]),
  },
  memberGainDailyStat: { aggregate: mock(async () => ({ _sum: { reactionsReceived: 12, xpGained: 0, coinsGained: 0 } })) },
  memberLevel: { findUnique: mock(async () => null) },
  memberRoleGain: { groupBy: mock(async () => []) },
  giveaway: { count: mock(async () => 0) },
  eventParticipant: { count: mock(async () => 0) },
  staffMember: { findFirst: mock(async () => null) },
  staffGradeChange: { findMany: mock(async () => []) },
  rpgProfile: { findUnique: mock(async () => null) },
};
for (const p of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, p), () => ({ default: db, prisma: db, prismaRead: db }));
}
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/cache.${ext}`), () => ({ cache: { wrap: async (_k: string, _t: number, load: () => Promise<unknown>) => load() } }));
  mock.module(path.resolve(import.meta.dir, `../../services/core/moduleGate.${ext}`), () => ({ isModuleEnabled: async () => true }));
  mock.module(path.resolve(import.meta.dir, `../../services/staff/staffScope.${ext}`), () => ({ staffOnly: async () => ({}) }));
  mock.module(path.resolve(import.meta.dir, `../../services/moderation/memberIdentityService.${ext}`), () => ({
    getMemberIdentities: async (_c: unknown, _g: string, ids: string[]) =>
      new Map(ids.map((id) => [id, { username: id, displayName: `Nom ${id}`, avatarUrl: null }])),
  }));
}

const { computeMemberSnapshot } = await import('../../services/wrapped/computeMember');
const { computeServerSnapshot } = await import('../../services/wrapped/computeServer');

const channel = (name: string) => ({ name, isTextBased: () => true, isThread: () => false, isVoiceBased: () => false });
const guild = {
  name: 'Les Nerds',
  memberCount: 120,
  iconURL: () => 'icon.png',
  bannerURL: () => null,
  channels: { cache: new Collection<string, unknown>([['c1', channel('général')], ['c2', channel('jeux')], ['c3', channel('memes')], ['c4', channel('vide')]]) },
  members: { cache: new Collection(), fetch: async () => null },
  roles: { cache: new Collection() },
};
const client = { guilds: { cache: { get: () => guild }, fetch: async () => guild } } as never;
const asOf = new Date('2026-12-06T10:00:00Z');
const USER = '222222222222222222';

beforeEach(() => { activity = { active: 80, messages: 90_000 }; });

describe('calcul du Wrapped membre sur un jeu de données', () => {
  test('petit serveur : parcours « petit », aucune slide, aucune requête membre', async () => {
    activity = { active: 12, messages: 640 };
    db.memberDailyStat.findMany.mockClear();
    const snapshot = await computeMemberSnapshot(client, '111111111111111111', USER, asOf);
    expect(snapshot.meta.route).toBe('small');
    expect(snapshot.slides).toEqual([]);
    expect(snapshot.small).toEqual({ activeMembers: 12, messages: 640, minActiveMembers: 30, minMessages: 5000 });
    expect(db.memberDailyStat.findMany).not.toHaveBeenCalled();
  });

  test('serveur actif : slides conditionnelles, fuseau, série, archétype', async () => {
    const snapshot = await computeMemberSnapshot(client, '111111111111111111', USER, asOf);
    const ids = snapshot.slides.map((s) => s.id);
    expect(snapshot.meta).toMatchObject({ route: 'full', kind: 'member', timezone: 'Europe/Paris', year: 2026 });
    expect(ids).toEqual(['intro', 'messages', 'voice', 'streak', 'peak', 'favoriteChannel', 'markdown', 'emojis', 'accomplices', 'personality', 'end']);

    const get = (id: string) => snapshot.slides.find((s) => s.id === id)!.data as unknown as Record<string, number | number[] | string>;
    expect(get('messages')).toMatchObject({ total: 600, rank: 3, ofMembers: 80, topPercent: 4 });
    expect(get('voice').hours).toBe(10);
    expect(get('streak')).toMatchObject({ longestDays: 60, from: '2026-03-01', to: '2026-04-29' });

    // Fuseau : 22 h UTC en mars = 23 h à Paris, 22 h UTC en juillet = 0 h.
    const peak = get('peak') as unknown as { hourly: number[]; peakHour: number; nightPercent: number };
    expect(peak.hourly[23]).toBe(400);
    expect(peak.hourly[0]).toBe(200);
    expect(peak.peakHour).toBe(23);
    expect(peak.nightPercent).toBe(100);

    expect(snapshot.archetype.id).toBe('night_owl');
  });

  test('salon supprimé écarté du quiz, rôle du quiz tourné, markdown calculé sur les messages comptés', async () => {
    const snapshot = await computeMemberSnapshot(client, '111111111111111111', USER, asOf);
    const quiz = snapshot.slides.find((s) => s.id === 'favoriteChannel')!.data as { options: Array<{ name: string }>; top: { name: string; percent: number } };
    expect(quiz.options.map((o) => o.name).sort()).toEqual(['général', 'jeux', 'memes']);
    expect(quiz.top.name).toBe('général');
    const markdown = snapshot.slides.find((s) => s.id === 'markdown')!.data as { percent: number; breakdown: { code: number } };
    expect(markdown.percent).toBe(9);
    expect(quiz.top.percent).toBe(43);
    expect(markdown.breakdown.code).toBe(6);
  });

  test('complices : membre parti ou sous 20 échanges écarté, aucun contenu de message', async () => {
    const snapshot = await computeMemberSnapshot(client, '111111111111111111', USER, asOf);
    const accomplices = snapshot.slides.find((s) => s.id === 'accomplices')!.data as { top: Array<{ userId: string; exchanges: number }>; mentionsGiven: number };
    expect(accomplices.top.map((p) => p.userId)).toEqual(['p1', 'p2', 'p3']);
    expect(accomplices.top[0]!.exchanges).toBe(41);
    expect(accomplices.mentionsGiven).toBe(6);
    expect(JSON.stringify(snapshot)).not.toContain('Nom left');
  });

  test('moins de 3 complices : la slide n’existe pas', async () => {
    db.memberInteractionDailyStat.groupBy.mockImplementationOnce(async () => [{ targetUserId: 'p1', _sum: { replies: 30, mentions: 0 } }]);
    const snapshot = await computeMemberSnapshot(client, '111111111111111111', USER, asOf);
    expect(snapshot.slides.map((s) => s.id)).not.toContain('accomplices');
  });

  test('un calcul tardif reste borné à 2026', async () => {
    db.memberDailyStat.findMany.mockClear();
    await computeMemberSnapshot(client, '111111111111111111', USER, new Date('2027-03-01T00:00:00Z'));
    const where = (db.memberDailyStat.findMany.mock.calls[0] as unknown as [{ where: { dateKey: { gte: string; lte: string } } }])[0].where;
    expect(where.dateKey).toEqual({ gte: '2026-01-01', lte: '2026-12-31' });
  });
});

describe('calcul du Wrapped serveur', () => {
  test('sous le seuil de 30 membres actifs et 5 000 messages : parcours « petit serveur »', async () => {
    activity = { active: 29, messages: 90_000 };
    const snapshot = await computeServerSnapshot(client, '111111111111111111', asOf);
    expect(snapshot.meta.route).toBe('small');
    expect(snapshot.slides).toEqual([]);
    activity = { active: 30, messages: 4_999 };
    expect((await computeServerSnapshot(client, '111111111111111111', asOf)).meta.route).toBe('small');
  });

  test('analytics désactivées : aucun Wrapped', async () => {
    db.guild.findUnique.mockImplementationOnce(async () => ({ timezone: 'Europe/Paris', analyticsEnabled: false }));
    await expect(computeServerSnapshot(client, '111111111111111111', asOf)).rejects.toMatchObject({ status: 403 });
    db.guild.findUnique.mockImplementationOnce(async () => ({ timezone: 'Europe/Paris', analyticsEnabled: false }));
    await expect(computeMemberSnapshot(client, '111111111111111111', USER, asOf)).rejects.toMatchObject({ status: 403 });
  });
});
