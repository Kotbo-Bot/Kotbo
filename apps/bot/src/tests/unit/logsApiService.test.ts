import { beforeEach, describe, expect, mock, test } from 'bun:test';

// Appels $queryRaw dans l'ordre : créneaux, heures, auteurs.
let raws: unknown[][] = [];
let previousCount = 0;
const findFirst = mock(async (_args: unknown) => null as unknown);
const findMany = mock(async (_args: unknown) => [] as unknown[]);
let countedWhere: unknown = null;
const db = {
  $queryRaw: async () => raws.shift() ?? [],
  dashboardAuditLog: {
    count: async (args: { where: unknown }) => { countedWhere = args.where; return previousCount; },
    findMany,
  },
  logSavedView: { findFirst, count: async () => 0 },
  memberProfile: { findMany: async () => [{ userId: '123456789012345678', username: 'klay' }] },
  memberProfile: { findMany: async () => [{ userId: '123456789012345678', username: 'klay' }] },
};
mock.module('../../utils/db.js', () => ({ default: db, prisma: db, prismaRead: db }));

const { computeLogActivity, parseLogFilters, parseLogPeriod, auditWhere, listLogEntries, withActorIds } = await import('../../services/logs/logsQueryService.js');
const views = await import('../../services/logs/logsViewsService.js');

const NOW = new Date('2026-12-22T12:00:00Z');
const noFilters = { who: [], module: [], channel: [], q: '' };

beforeEach(() => { raws = []; previousCount = 0; findFirst.mockClear(); findMany.mockClear(); });

describe('computeLogActivity', () => {
  test('assemble créneaux, total, pic, personnes et période précédente', async () => {
    raws = [
      [
        { key: '2026-12-20', module: 'Messages', n: 4 },
        { key: '2026-12-20', module: 'Membres', n: 1 },
        { key: '2026-12-21', module: 'Messages', n: 2 },
        { key: '2099-01-01', module: 'Hors bornes', n: 9 },
      ],
      [{ h: 14, n: 5 }, { h: 9, n: 2 }],
      [{ n: 3 }],
    ];
    previousCount = 4;
    const r = await computeLogActivity({ guildId: 'g', source: 'discord', filters: noFilters, period: { preset: '7' }, timeZone: 'UTC', now: NOW });
    expect(r.granularity).toBe('day');
    expect(r.buckets).toHaveLength(8);
    expect(r.total).toBe(7);
    expect(r.previousTotal).toBe(4);
    expect(r.people).toBe(3);
    expect(r.peakBucketKey).toBe('2026-12-20');
    expect(r.peakHour).toBe(14);
    expect(r.buckets.find((b) => b.key === '2026-12-20')).toMatchObject({ count: 5, topModule: 'Messages' });
    expect(r.averagePerDay).toBe(1);
  });
  test('période vide : pas de pic', async () => {
    const r = await computeLogActivity({ guildId: 'g', source: 'staff', filters: noFilters, period: { preset: '90' }, timeZone: 'UTC', now: NOW });
    expect(r).toMatchObject({ total: 0, peakBucketKey: null, peakHour: null, granularity: 'week' });
  });
  test('la période précédente est la même durée juste avant', async () => {
    await computeLogActivity({ guildId: 'g', source: 'staff', filters: noFilters, period: { preset: '7' }, timeZone: 'UTC', now: NOW });
    const w = countedWhere as { dateIso: { gte: Date; lt: Date } };
    expect(w.dateIso.lt.toISOString()).toBe('2026-12-15T12:00:00.000Z');
    expect(w.dateIso.gte.toISOString()).toBe('2026-12-08T12:00:00.000Z');
  });
});

describe('filtres', () => {
  test('parse : listes, virgules, salons non numériques écartés, bornes', () => {
    const f = parseLogFilters((k) => ({ who: ['1234567890123456, Bob'], module: ['A', 'B,A'], channel: ['12345678', 'abc'] } as Record<string, string[]>)[k], '  hello ');
    expect(f).toEqual({ who: ['1234567890123456', 'Bob'], module: ['A', 'B'], channel: ['12345678'], q: 'hello' });
    expect(parseLogPeriod('x', undefined, undefined)).toEqual({ preset: '30' });
    expect(parseLogPeriod('custom', 'a', 'b')).toEqual({ preset: 'custom', from: 'a', to: 'b' });
  });
  test('source staff exclut Discord, source discord le sélectionne', () => {
    const d = new Date();
    expect(auditWhere('g', 'staff', noFilters, d, d).eventType).toEqual({ not: 'Discord' });
    expect(auditWhere('g', 'discord', noFilters, d, d).eventType).toBe('Discord');
  });
  test('curseur invalide : page vide, sans requête', async () => {
    const r = await listLogEntries({ guildId: 'g', source: 'staff', filters: noFilters, period: { preset: '7' }, cursor: 'nope', limit: 10, now: NOW });
    expect(r).toEqual({ entries: [], nextCursor: null });
    expect(findMany).not.toHaveBeenCalled();
  });
  test('liste : curseur suivant si une ligne de plus, drapeau sensible', async () => {
    const row = (id: string, action: string) => ({ id, user: 'u (1)', action, context: '', module: 'Modération', eventType: 'Discord', details: '', dateIso: new Date('2026-12-21T10:00:00Z'), channelId: null });
    findMany.mockResolvedValueOnce([row('a1', 'Ban depuis le profil membre'), row('a2', 'Message envoyé')]);
    const r = await listLogEntries({ guildId: 'g', source: 'discord', filters: noFilters, period: { preset: '7' }, limit: 1, now: NOW });
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].sensitive).toBe(true);
    expect(r.nextCursor).toMatch(/^\d+_a1$/);
  });
});

describe('auteur sans identifiant', () => {
  test('le pseudo connu reçoit son identifiant, le reste ne bouge pas', async () => {
    const r = await withActorIds('g', [{ user: 'klay' }, { user: 'inconnu' }, { user: 'Sam (223456789012345678)' }]);
    expect(r.map((e) => e.user)).toEqual(['klay (123456789012345678)', 'inconnu', 'Sam (223456789012345678)']);
  });
});

test('auteur connu par son seul pseudo : identifiant rajouté, les autres inchangés', async () => {
  const r = await withActorIds('g', [{ user: 'klay' }, { user: 'inconnu' }, { user: 'klay (999999999999999999)' }]);
  expect(r.map((e) => e.user)).toEqual(['klay (123456789012345678)', 'inconnu', 'klay (999999999999999999)']);
});

describe('vues : validation', () => {
  const valid = { name: 'Bans', visibility: 'team', source: 'staff', preset: 'bans', filters: { who: [], module: ['Modération'], channel: [], q: '' }, period: { preset: '7' }, day: null };
  test('accepte une vue valide', () => {
    expect(views.logSavedViewInputSchema.safeParse(valid).success).toBe(true);
  });
  test.each([
    ['nom vide', { ...valid, name: ' ' }],
    ['visibilité inconnue', { ...valid, visibility: 'public' }],
    ['champ en trop', { ...valid, admin: true }],
    ['salon non numérique', { ...valid, filters: { ...valid.filters, channel: ['x'] } }],
    ['date invalide', { ...valid, period: { preset: 'custom', from: 'hier' } }],
    ['jour mal formé', { ...valid, day: '22/12/2026' }],
    ['trop de modules', { ...valid, filters: { ...valid.filters, module: Array(51).fill('m') } }],
  ])('refuse : %s', (_label, input) => {
    expect(views.logSavedViewInputSchema.safeParse(input).success).toBe(false);
  });
  test('patch vide refusé', () => {
    expect(views.logSavedViewPatchSchema.safeParse({}).success).toBe(false);
    expect(views.logSavedViewPatchSchema.safeParse({ name: 'x' }).success).toBe(true);
  });
});

describe('vues : droits', () => {
  const owner = { userId: 'o', isAdmin: false };
  const other = { userId: 'x', isAdmin: false };
  const admin = { userId: 'a', isAdmin: true };
  test('privée : son auteur seulement ; équipe et lien : tout le staff', () => {
    expect(views.canReadView({ ownerId: 'o', visibility: 'private' }, owner)).toBe(true);
    expect(views.canReadView({ ownerId: 'o', visibility: 'private' }, other)).toBe(false);
    expect(views.canReadView({ ownerId: 'o', visibility: 'private' }, admin)).toBe(false);
    expect(views.canReadView({ ownerId: 'o', visibility: 'team' }, other)).toBe(true);
    expect(views.canReadView({ ownerId: 'o', visibility: 'link' }, other)).toBe(true);
  });
  test('modifier : propriétaire ou admin', () => {
    expect(views.canEditView({ ownerId: 'o' }, owner)).toBe(true);
    expect(views.canEditView({ ownerId: 'o' }, other)).toBe(false);
    expect(views.canEditView({ ownerId: 'o' }, admin)).toBe(true);
  });
  test('un admin ne touche pas la vue privée d un autre (404)', async () => {
    findFirst.mockResolvedValueOnce({ id: 'v', guildId: 'g', ownerId: 'o', visibility: 'private', shareToken: null });
    expect(await views.updateView('g', 'v', admin, { name: 'z' })).toEqual({ error: 'not_found' });
    findFirst.mockResolvedValueOnce({ id: 'v', guildId: 'g', ownerId: 'o', visibility: 'team', shareToken: null });
    expect(await views.deleteView('g', 'v', other)).toBe('forbidden');
  });
  test('lien : le jeton est cherché dans CE serveur, en visibilité « link » seulement', async () => {
    expect(await views.readSharedView('g', 'court')).toBeNull();
    expect(findFirst).not.toHaveBeenCalled();
    const token = views.newShareToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    await views.readSharedView('guildB', token);
    expect(findFirst.mock.calls[0][0]).toEqual({ where: { guildId: 'guildB', shareToken: token, visibility: 'link' } });
  });
});
