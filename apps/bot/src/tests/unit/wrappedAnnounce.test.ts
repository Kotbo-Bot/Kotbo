import { describe, expect, mock, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Collection } from 'discord.js';

const guildIds = ['111111111111111111', '222222222222222222', '333333333333333333'];
type AnnRow = { guildId: string; enabled: boolean; channelId: string | null; status: string; attempts: number; claimedAt: Date | null; sentAt: Date | null; sentChannelId: string | null; messageId: string | null; lastError: string | null; updatedAt: Date };
let table = new Map<string, AnnRow>();
const blank = (guildId: string): AnnRow => ({ guildId, enabled: true, channelId: null, status: 'NONE', attempts: 0, claimedAt: null, sentAt: null, sentChannelId: null, messageId: null, lastError: null, updatedAt: new Date(0) });
const matches = (row: AnnRow, where: Record<string, unknown>) => Object.entries(where).every(([k, v]) => {
  const actual = row[k as keyof AnnRow];
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const cond = v as { not?: unknown; in?: unknown[] };
    if ('not' in cond) return actual !== cond.not;
    if (cond.in) return cond.in.includes(actual);
  }
  return v instanceof Date ? actual instanceof Date && actual.getTime() === v.getTime() : actual === v;
});
const mockDb = {
  wrappedAnnouncement: {
    createMany: mock(async ({ data }: { data: Array<{ guildId: string }> }) => { for (const d of data) if (!table.has(d.guildId)) table.set(d.guildId, blank(d.guildId)); return { count: data.length }; }),
    findUnique: mock(async ({ where }: { where: { guildId: string } }) => table.get(where.guildId) ?? null),
    findMany: mock(async ({ where }: { where: Record<string, unknown> }) => [...table.values()].filter((r) => matches(r, where))),
    update: mock(async ({ where, data }: { where: { guildId: string }; data: Partial<AnnRow> }) => { const row = table.get(where.guildId)!; Object.assign(row, data); return row; }),
    updateMany: mock(async ({ where, data }: { where: Record<string, unknown>; data: Partial<AnnRow> }) => {
      const hit = [...table.values()].filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    }),
    upsert: mock(async ({ where, create, update }: { where: { guildId: string }; create: Partial<AnnRow>; update: Partial<AnnRow> }) => {
      const row = table.get(where.guildId);
      if (row) return Object.assign(row, update);
      const made = { ...blank(where.guildId), ...create };
      table.set(where.guildId, made);
      return made;
    }),
  },
  guild: { findMany: mock(async () => guildIds.map((id) => ({ id }))), findUnique: mock(async () => ({ analyticsEnabled: true })) },
};
for (const dbPath of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, dbPath), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const A = await import('../../services/wrapped/share/wrappedAnnounce.js');
type Deps = import('../../services/wrapped/share/wrappedAnnounce.js').AnnounceDeps;
type Record_ = import('../../services/wrapped/share/wrappedAnnounce.js').AnnounceRecord;

// --- Journal en mémoire, avec la même sémantique de verrou que le stockage réel ---------------------------------
function memoryStore(): Deps['store'] & { rows: Map<string, Record_>; settingsMap: Map<string, import('../../services/wrapped/share/wrappedAnnounce.js').AnnounceSettings> } {
  const rows = new Map<string, Record_>();
  const heartbeat = new Map<string, number>();
  const settingsMap = new Map();
  return {
    rows, settingsMap,
    async claim(guildId, now) {
      const row = rows.get(guildId);
      if (!row) {
        rows.set(guildId, { status: 'PENDING', attempts: 1, reason: null, channelId: null, messageId: null, at: now.toISOString() });
        heartbeat.set(guildId, now.getTime());
        return { state: 'owned', attempts: 1 };
      }
      if (row.status === 'SENT' || row.status === 'SKIPPED') return { state: 'done', record: row };
      if (row.status === 'PENDING' && now.getTime() - heartbeat.get(guildId)! < A.STALE_MS) return { state: 'busy', record: row };
      if (row.attempts >= A.MAX_ATTEMPTS) return { state: 'exhausted', record: row };
      rows.set(guildId, { ...row, status: 'PENDING', attempts: row.attempts + 1 });
      heartbeat.set(guildId, now.getTime());
      return { state: 'owned', attempts: row.attempts + 1, ...(row.status === 'PENDING' ? { resumed: row } : {}) };
    },
    async begin(guildId, channelId) { const row = rows.get(guildId)!; rows.set(guildId, { ...row, channelId }); },
    async finish(guildId, record) { rows.set(guildId, record); },
    async finished() {
      return new Set([...rows].filter(([, r]) => r.status === 'SENT' || r.status === 'SKIPPED' || (r.status === 'FAILED' && r.attempts >= A.MAX_ATTEMPTS)).map(([id]) => id));
    },
    async settings(guildId) { return settingsMap.get(guildId) ?? A.DEFAULT_SETTINGS; },
    async disabled() { return new Set([...settingsMap].filter(([, s]) => !s.enabled).map(([id]) => id)); },
    async saveSettings(guildId, s) { settingsMap.set(guildId, s); },
  };
}

function fakeChannel(id: string, opts: { canSend?: boolean; publicView?: boolean; position?: number; sendFails?: boolean } = {}) {
  const sent: unknown[] = [];
  const channel = {
    id, name: `salon-${id}`, type: 0, rawPosition: opts.position ?? 0, sent,
    isTextBased: () => true,
    permissionsFor: (who: { everyone?: boolean }) => ({ has: () => (who.everyone ? opts.publicView ?? true : opts.canSend ?? true) }),
    send: mock(async (payload: unknown) => {
      if (opts.sendFails) throw Object.assign(new Error('Missing Access'), { code: 50001 });
      sent.push(payload);
      return { id: `msg-${id}-${sent.length}` };
    }),
  };
  return channel;
}

function fakeClient(channelsByGuild: Record<string, ReturnType<typeof fakeChannel>[]>, systemChannelIds: Record<string, string> = {}) {
  const everyone = { everyone: true };
  const guilds = new Collection<string, unknown>();
  for (const [id, channels] of Object.entries(channelsByGuild)) {
    guilds.set(id, {
      id, name: `Serveur ${id.slice(0, 3)}`, preferredLocale: 'fr', systemChannelId: systemChannelIds[id] ?? null,
      members: { me: {} }, roles: { everyone },
      channels: { cache: new Collection(channels.map((c) => [c.id, c])) },
    });
  }
  return { guilds: { cache: guilds } } as never;
}

const subjectFor = async () => (await import('../../services/wrapped/share/shareSubject.js')).serverSubject({
  meta: { schemaVersion: 1, year: 2026, kind: 'server', guildId: '1', userId: null, route: 'full', computedAt: '2026-12-20T00:00:00Z', asOf: '', frozen: false, frozenAt: null, timezone: 'Europe/Paris', since: {} },
  guild: { id: '1', name: 'X', iconUrl: null, bannerUrl: null }, small: null, dropped: [],
  slides: [{ id: 'activity', priority: 1, data: { messages: 10, voiceHours: 2, joined: 1, left: 0, peakMembers: null } }],
} as never);

function depsWith(store: ReturnType<typeof memoryStore>, over: Partial<Deps> = {}): Deps & { notified: string[] } {
  const notified: string[] = [];
  return {
    notified,
    store,
    subject: async () => subjectFor(),
    ineligible: async () => null,
    render: async () => Buffer.from('png'),
    locale: async () => 'fr',
    findSent: async () => null,
    notifyStaff: async (guildId) => { notified.push(guildId); },
    pause: async () => undefined,
    ...over,
  };
}

const DAY = new Date('2026-12-25T10:00:00Z');

describe('date et fenêtre de l’annonce', () => {
  test('25/12/2026 à 10 h Paris par défaut, surchargeable, fenêtre de 72 h', () => {
    expect(A.announceAt({}).toISOString()).toBe('2026-12-25T09:00:00.000Z');
    expect(A.announceAt({ WRAPPED_ANNOUNCE_AT: '2026-12-25T18:00:00Z' }).toISOString()).toBe('2026-12-25T18:00:00.000Z');
    expect(A.announceAt({ WRAPPED_ANNOUNCE_AT: 'n’importe quoi' }).toISOString()).toBe('2026-12-25T09:00:00.000Z');
    expect(A.isAnnounceWindow(new Date('2026-12-25T08:59:00Z'), {})).toBe(false);
    expect(A.isAnnounceWindow(DAY, {})).toBe(true);
    expect(A.isAnnounceWindow(new Date('2026-12-29T09:00:00Z'), {})).toBe(false);
  });
});

describe('résolution du salon d’annonce', () => {
  const c = (id: string, position: number, canSend = true, publicView = true) => ({ id, position, canSend, publicView });
  test('ordre : choix admin, salon système, premier salon public, premier utilisable', () => {
    const list = [c('staff', 0, true, false), c('general', 1), c('annonces', 2)];
    expect(A.pickAnnounceChannel(list, 'annonces', 'general')).toBe('annonces');
    expect(A.pickAnnounceChannel(list, null, 'general')).toBe('general');
    expect(A.pickAnnounceChannel(list, null, null)).toBe('general');
    expect(A.pickAnnounceChannel([c('staff', 0, true, false)], null, null)).toBe('staff');
  });
  test('un salon sans permission d’envoi est ignoré, même choisi par l’admin', () => {
    const list = [c('muet', 0, false), c('general', 1)];
    expect(A.pickAnnounceChannel(list, 'muet', 'muet')).toBe('general');
    expect(A.pickAnnounceChannel([c('muet', 0, false)], 'muet', null)).toBeNull();
  });
  test('describeChannels lit les permissions du bot', () => {
    const ch = fakeChannel('9', { canSend: false });
    const client = fakeClient({ '111111111111111111': [ch] }) as unknown as { guilds: { cache: Collection<string, never> } };
    const described = A.describeChannels(client.guilds.cache.get('111111111111111111')!);
    expect(described).toEqual([{ id: '9', position: 0, canSend: false, publicView: true }]);
  });
});

describe('envoi et idempotence', () => {
  test('un serveur n’est jamais annoncé deux fois', async () => {
    const store = memoryStore();
    const ch = fakeChannel('c1');
    const client = fakeClient({ [guildIds[0]]: [ch] });
    const deps = depsWith(store);
    expect((await A.announceGuild(client, guildIds[0], { now: DAY, deps })).status).toBe('SENT');
    expect((await A.announceGuild(client, guildIds[0], { now: DAY, deps })).status).toBe('ALREADY');
    expect(ch.sent).toHaveLength(1);
    expect(deps.notified).toEqual([guildIds[0]]);
  });

  test('deux passages simultanés : un seul message part', async () => {
    const store = memoryStore();
    const ch = fakeChannel('c1');
    const client = fakeClient({ [guildIds[0]]: [ch] });
    const deps = depsWith(store);
    const outcomes = await Promise.all([A.announceGuild(client, guildIds[0], { now: DAY, deps }), A.announceGuild(client, guildIds[0], { now: DAY, deps })]);
    expect(outcomes.map((o) => o.status).sort()).toEqual(['BUSY', 'SENT']);
    expect(ch.sent).toHaveLength(1);
  });

  test('message en Components V2 : texte, image jointe, bouton lien', async () => {
    const store = memoryStore();
    const ch = fakeChannel('c1');
    await A.announceGuild(fakeClient({ [guildIds[0]]: [ch] }), guildIds[0], { now: DAY, deps: depsWith(store) });
    const payload = ch.sent[0] as { flags: number; components: Array<{ toJSON(): { type: number; components: Array<{ type: number }> } }>; files: unknown[] };
    const container = payload.components[0].toJSON();
    expect(container.type).toBe(17);
    expect(container.components.map((x) => x.type)).toEqual([10, 12, 1]);
    expect(payload.files).toHaveLength(1);
    expect(payload.flags & (1 << 15)).toBeTruthy();
  });

  test('anglais : texte et bouton traduits', () => {
    const fr = A.buildAnnounceMessage({ guildName: 'X', locale: 'fr', url: 'https://d.example/wrapped', test: false, accent: '#34d399', fileName: 'wrapped-1.png' });
    const en = A.buildAnnounceMessage({ guildName: 'X', locale: 'en', url: 'https://d.example/wrapped', test: false, accent: '#34d399', fileName: 'wrapped-1.png' });
    expect(JSON.stringify(fr.components[0].toJSON())).toContain('Voir le Wrapped');
    expect(JSON.stringify(en.components[0].toJSON())).toContain('View the Wrapped');
  });

  test('échec puis reprise : retenté jusqu’à MAX_ATTEMPTS, puis plus jamais', async () => {
    const store = memoryStore();
    const ch = fakeChannel('c1');
    const client = fakeClient({ [guildIds[0]]: [ch] });
    let renders = 0;
    const deps = depsWith(store, { render: async () => (++renders < 3 ? null : Buffer.from('png')) });
    expect((await A.announceGuild(client, guildIds[0], { now: DAY, deps })).reason).toBe('render');
    expect(store.rows.get(guildIds[0])?.attempts).toBe(1);
    expect((await A.announceGuild(client, guildIds[0], { now: DAY, deps })).reason).toBe('render');
    expect((await A.announceGuild(client, guildIds[0], { now: DAY, deps })).status).toBe('SENT');
    expect(store.rows.get(guildIds[0])?.attempts).toBe(3);

    const never = depsWith(memoryStore(), { render: async () => null });
    const cl = fakeClient({ [guildIds[1]]: [fakeChannel('c2')] });
    for (let i = 0; i < A.MAX_ATTEMPTS; i += 1) await A.announceGuild(cl, guildIds[1], { now: DAY, deps: never });
    expect((await A.announceGuild(cl, guildIds[1], { now: DAY, deps: never })).status).toBe('ALREADY');
  });

  test('un envoi interrompu (PENDING périmé) est repris, un envoi récent ne l’est pas', async () => {
    const store = memoryStore();
    const client = fakeClient({ [guildIds[0]]: [fakeChannel('c1')] });
    expect((await store.claim(guildIds[0], DAY)).state).toBe('owned');
    expect((await A.announceGuild(client, guildIds[0], { now: new Date(DAY.getTime() + 60_000), deps: depsWith(store) })).status).toBe('BUSY');
    const later = new Date(DAY.getTime() + A.STALE_MS + 1);
    expect((await A.announceGuild(client, guildIds[0], { now: later, deps: depsWith(store) })).status).toBe('SENT');
  });

  test('permissions manquantes : pas de plantage, échec journalisé sans réessai inutile', async () => {
    const store = memoryStore();
    const client = fakeClient({ [guildIds[0]]: [fakeChannel('c1', { canSend: false })], [guildIds[1]]: [fakeChannel('c2', { sendFails: true })] });
    expect(await A.announceGuild(client, guildIds[0], { now: DAY, deps: depsWith(store) })).toMatchObject({ status: 'FAILED', reason: 'no_channel' });
    const refused = await A.announceGuild(client, guildIds[1], { now: DAY, deps: depsWith(store) });
    expect(refused.status).toBe('FAILED');
    expect(store.rows.get(guildIds[1])?.attempts).toBe(A.MAX_ATTEMPTS);
  });

  test('annonce désactivée par l’admin, ou serveur inéligible : rien n’est envoyé ni journalisé', async () => {
    const store = memoryStore();
    const ch = fakeChannel('c1');
    const client = fakeClient({ [guildIds[0]]: [ch] });
    await store.saveSettings(guildIds[0], { enabled: false, channelId: null });
    expect(await A.announceGuild(client, guildIds[0], { now: DAY, deps: depsWith(store) })).toMatchObject({ status: 'SKIPPED', reason: 'disabled' });
    await store.saveSettings(guildIds[0], A.DEFAULT_SETTINGS);
    const off = depsWith(store, { ineligible: async () => 'analytics_off' });
    expect(await A.announceGuild(client, guildIds[0], { now: DAY, deps: off })).toMatchObject({ status: 'SKIPPED', reason: 'analytics_off' });
    expect(ch.sent).toHaveLength(0);
    expect(store.rows.size).toBe(0);
  });

  test('parcours « petit serveur » : écarté pour de bon, journalisé', async () => {
    const store = memoryStore();
    const client = fakeClient({ [guildIds[0]]: [fakeChannel('c1')] });
    const deps = depsWith(store, { subject: async () => null });
    expect(await A.announceGuild(client, guildIds[0], { now: DAY, deps })).toMatchObject({ status: 'SKIPPED', reason: 'small' });
    expect((await A.announceGuild(client, guildIds[0], { now: DAY, deps })).status).toBe('ALREADY');
  });

  test('salon choisi par l’admin respecté', async () => {
    const store = memoryStore();
    const general = fakeChannel('general', { position: 0 });
    const annonces = fakeChannel('annonces', { position: 5 });
    await store.saveSettings(guildIds[0], { enabled: true, channelId: 'annonces' });
    await A.announceGuild(fakeClient({ [guildIds[0]]: [general, annonces] }), guildIds[0], { now: DAY, deps: depsWith(store) });
    expect(annonces.sent).toHaveLength(1);
    expect(general.sent).toHaveLength(0);
  });

  test('mode test : envoie vers le salon donné, sans journal ni notification, même désactivé', async () => {
    const store = memoryStore();
    const target = fakeChannel('cible');
    const deps = depsWith(store);
    await store.saveSettings(guildIds[0], { enabled: false, channelId: null });
    const out = await A.announceGuild(fakeClient({ [guildIds[0]]: [fakeChannel('autre'), target] }), guildIds[0], { now: DAY, deps, testChannelId: 'cible' });
    expect(out).toMatchObject({ status: 'SENT', channelId: 'cible' });
    expect(store.rows.size).toBe(0);
    expect(deps.notified).toEqual([]);
    expect(JSON.stringify((target.sent[0] as { components: Array<{ toJSON(): unknown }> }).components[0].toJSON())).toContain('test');
  });
});

describe('passage planifié (file bornée)', () => {
  const channels = Object.fromEntries(guildIds.map((id, i) => [id, [fakeChannel(`ch${i}`)]]));

  test('hors fenêtre : aucun envoi', async () => {
    const client = fakeClient(channels);
    const summary = await A.runWrappedAnnouncements(client, { now: new Date('2026-12-24T12:00:00Z'), deps: depsWith(memoryStore()), env: {} });
    expect(summary).toMatchObject({ due: false, processed: 0 });
  });

  test('la file est bornée, avec pause entre deux envois, et le passage suivant reprend', async () => {
    const store = memoryStore();
    const pauses: number[] = [];
    const deps = depsWith(store, { pause: async (ms) => { pauses.push(ms); } });
    const client = fakeClient(channels);
    const first = await A.runWrappedAnnouncements(client, { now: DAY, deps, env: {}, max: 2 });
    expect(first).toMatchObject({ processed: 2, sent: 2, remaining: 1 });
    expect(pauses).toEqual([A.PAUSE_MS, A.PAUSE_MS]);
    const second = await A.runWrappedAnnouncements(client, { now: DAY, deps, env: {}, max: 2 });
    expect(second).toMatchObject({ processed: 1, sent: 1, remaining: 0 });
    const third = await A.runWrappedAnnouncements(client, { now: DAY, deps, env: {}, max: 2 });
    expect(third.processed).toBe(0);
    expect(Object.values(channels).flat().every((c) => c.sent.length === 1)).toBe(true);
  });

  test('les serveurs inéligibles ou désactivés ne prennent pas de place dans la file', async () => {
    const store = memoryStore();
    await store.saveSettings(guildIds[0], { enabled: false, channelId: null });
    const deps = depsWith(store, { ineligible: async (id) => (id === guildIds[1] ? 'module_off' : null) });
    const summary = await A.runWrappedAnnouncements(fakeClient(channels), { now: DAY, deps, env: {}, max: 1 });
    expect(summary).toMatchObject({ processed: 1, sent: 1 });
    expect(store.rows.has(guildIds[2])).toBe(true);
  });
});

describe('reprise après plantage : pas de doublon', () => {
  test('le salon est écrit avant l’envoi, avec le fichier-marqueur', async () => {
    const store = memoryStore();
    const ch = fakeChannel('c1');
    let seenBeforeSend: string | null = null;
    ch.send.mockImplementationOnce(async (payload: unknown) => {
      seenBeforeSend = store.rows.get(guildIds[0])?.channelId ?? null;
      ch.sent.push(payload);
      return { id: 'msg-1' };
    });
    await A.announceGuild(fakeClient({ [guildIds[0]]: [ch] }), guildIds[0], { now: DAY, deps: depsWith(store) });
    expect(seenBeforeSend).toBe('c1');
    const files = (ch.sent[0] as { files: Array<{ name: string }> }).files;
    expect(files[0].name).toBe(A.announceFileName(guildIds[0]));
  });

  test('plantage entre l’envoi et le journal : la reprise retrouve le message et ne renvoie rien', async () => {
    const store = memoryStore();
    const ch = fakeChannel('c1');
    const client = fakeClient({ [guildIds[0]]: [ch] });
    // Premier passage : le message part, puis le processus meurt avant `finish`.
    const crashing = { ...store, finish: async () => { throw new Error('crash'); } } as typeof store;
    await A.announceGuild(client, guildIds[0], { now: DAY, deps: depsWith(crashing) });
    expect(ch.sent).toHaveLength(1);
    expect(store.rows.get(guildIds[0])).toMatchObject({ status: 'PENDING', channelId: 'c1' });

    const asked: string[] = [];
    const later = new Date(DAY.getTime() + A.STALE_MS + 1);
    const deps = depsWith(store, { findSent: async (_c, _g, channelId, fileName) => { asked.push(`${channelId}:${fileName}`); return 'msg-c1-1'; } });
    const out = await A.announceGuild(client, guildIds[0], { now: later, deps });
    expect(out).toMatchObject({ status: 'SENT', messageId: 'msg-c1-1', channelId: 'c1' });
    expect(asked).toEqual([`c1:${A.announceFileName(guildIds[0])}`]);
    expect(ch.sent).toHaveLength(1);
    expect(store.rows.get(guildIds[0])).toMatchObject({ status: 'SENT', messageId: 'msg-c1-1' });
  });

  test('reprise sans message retrouvé : l’annonce part normalement', async () => {
    const store = memoryStore();
    const ch = fakeChannel('c1');
    const client = fakeClient({ [guildIds[0]]: [ch] });
    await store.claim(guildIds[0], DAY);
    await store.begin(guildIds[0], 'c1');
    const later = new Date(DAY.getTime() + A.STALE_MS + 1);
    expect((await A.announceGuild(client, guildIds[0], { now: later, deps: depsWith(store) })).status).toBe('SENT');
    expect(ch.sent).toHaveLength(1);
  });

  test('échec précédent (FAILED) : pas de recherche, le message n’est jamais parti', async () => {
    const store = memoryStore();
    const client = fakeClient({ [guildIds[0]]: [fakeChannel('c1')] });
    let looked = 0;
    const flaky = depsWith(store, { render: async () => null, findSent: async () => { looked += 1; return null; } });
    await A.announceGuild(client, guildIds[0], { now: DAY, deps: flaky });
    await A.announceGuild(client, guildIds[0], { now: DAY, deps: depsWith(store, { findSent: async () => { looked += 1; return null; } }) });
    expect(looked).toBe(0);
  });
});

describe('table wrapped_announcements (stockage réel, base simulée)', () => {
  const G = guildIds[0];
  const reset = () => { table = new Map(); };

  test('réglage seul puis prise du serveur : le réglage survit au journal', async () => {
    reset();
    await A.prismaStore.saveSettings(G, { enabled: true, channelId: '999999999999999999' });
    expect((await A.prismaStore.claim(G, DAY)).state).toBe('owned');
    expect(table.get(G)).toMatchObject({ status: 'PENDING', attempts: 1, channelId: '999999999999999999' });
    await A.prismaStore.begin(G, 'c1');
    await A.prismaStore.finish(G, { status: 'SENT', attempts: 1, reason: null, channelId: 'c1', messageId: 'm1', at: DAY.toISOString() });
    expect(await A.prismaStore.settings(G)).toEqual({ enabled: true, channelId: '999999999999999999' });
    expect((await A.prismaStore.finished()).has(G)).toBe(true);
    expect((await A.prismaStore.claim(G, DAY)).state).toBe('done');
  });

  test('deux prises simultanées : une seule gagne (comparer-échanger)', async () => {
    reset();
    const [a, b] = await Promise.all([A.prismaStore.claim(G, DAY), A.prismaStore.claim(G, DAY)]);
    expect([a.state, b.state].sort()).toEqual(['busy', 'owned']);
  });

  test('PENDING périmé : repris avec le journal précédent ; récent : occupé ; essais épuisés : fini', async () => {
    reset();
    await A.prismaStore.claim(G, DAY);
    await A.prismaStore.begin(G, 'c1');
    expect((await A.prismaStore.claim(G, new Date(DAY.getTime() + 1000))).state).toBe('busy');
    const later = await A.prismaStore.claim(G, new Date(DAY.getTime() + A.STALE_MS + 1));
    expect(later).toMatchObject({ state: 'owned', attempts: 2, resumed: { status: 'PENDING', channelId: 'c1' } });
    table.get(G)!.status = 'FAILED';
    table.get(G)!.attempts = A.MAX_ATTEMPTS;
    expect((await A.prismaStore.claim(G, DAY)).state).toBe('exhausted');
    expect((await A.prismaStore.finished()).has(G)).toBe(true);
  });

  test('désactivation et remise à zéro du journal sans perdre le réglage', async () => {
    reset();
    await A.prismaStore.saveSettings(G, { enabled: false, channelId: null });
    expect((await A.prismaStore.disabled()).has(G)).toBe(true);
    await A.prismaStore.claim(G, DAY);
    expect(await A.resetAnnounceLog(G)).toBe(1);
    expect(await A.resetAnnounceLog(G)).toBe(0);
    expect(table.get(G)).toMatchObject({ status: 'NONE', attempts: 0, enabled: false });
    expect(await A.listAnnounceLog()).toEqual([]);
  });

  test('journal pour la console admin : forme historique', async () => {
    reset();
    await A.prismaStore.claim(G, DAY);
    await A.prismaStore.finish(G, { status: 'FAILED', attempts: 1, reason: 'render', channelId: null, messageId: null, at: DAY.toISOString() });
    expect(await A.listAnnounceLog()).toEqual([{ guildId: G, status: 'FAILED', attempts: 1, reason: 'render', channelId: null, messageId: null, at: DAY.toISOString() }]);
  });
});

describe('migration de reprise des données d’annonce', () => {
  const sql = readFileSync(path.resolve(import.meta.dir, '../../../../../packages/database/prisma/migrations/20270214090000_wrapped_reactions_annonces/migration.sql'), 'utf8');

  test('rejouable : tout est conditionnel', () => {
    expect(sql.match(/CREATE TABLE/g)).toHaveLength(2);
    expect(sql.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(2);
    expect(sql.match(/CREATE INDEX/g)?.length).toBe(sql.match(/CREATE INDEX IF NOT EXISTS/g)?.length);
    expect(sql).toContain('ON CONFLICT ("guildId") DO NOTHING');
    expect(sql.match(/duplicate_object/g)).toHaveLength(2);
  });

  test('reprend les lignes année 202600 (journal et réglage) puis les nettoie, rien d’autre', () => {
    expect(sql).toContain('INSERT INTO "wrapped_announcements"');
    expect(sql).toContain("a.\"kind\" = 'announce'");
    expect(sql).toContain("c.\"kind\" = 'announce_cfg'");
    expect(sql).toContain('FROM "guilds" g');
    expect(sql).toContain('DELETE FROM "wrapped_snapshots" WHERE "year" = 202600 AND "kind" IN (\'announce\', \'announce_cfg\')');
    expect(sql.indexOf('INSERT INTO')).toBeLessThan(sql.indexOf('DELETE FROM'));
    expect(sql.match(/DROP|TRUNCATE|ALTER TABLE "(?!wrapped_(slide_reactions|announcements))/g)).toBeNull();
  });
});
