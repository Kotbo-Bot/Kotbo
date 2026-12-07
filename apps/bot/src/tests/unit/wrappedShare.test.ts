import { beforeAll, describe, expect, mock, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import type { WrappedMemberSnapshot, WrappedServerSnapshot } from '@kotbo/contracts';

// Aucune base, aucun Discord : les lectures publiques du Wrapped sont remplacées.
const mockDb = { guild: { findUnique: mock(async () => null), findMany: mock(async () => []) } };
for (const dbPath of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, dbPath), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

class NotFound extends Error {
  status = 404;
}
const SHARED_TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const REVOKED_TOKEN = 'ZyXwVuTsRqPoNmLkJiHgFe';
const PUBLIC_GUILD = '123456789012345678';
const PRIVATE_GUILD = '223456789012345678';

const meta = (kind: 'member' | 'server', computedAt = '2026-12-20T03:30:00.000Z') => ({
  schemaVersion: 1, year: 2026, kind, guildId: PUBLIC_GUILD, userId: kind === 'member' ? '999999999999999999' : null,
  route: 'full' as const, computedAt, asOf: computedAt, frozen: false, frozenAt: null, timezone: 'Europe/Paris', since: {},
});
const guild = { id: PUBLIC_GUILD, name: 'Les Nerds', iconUrl: null, bannerUrl: null };

const memberSnapshot = {
  meta: meta('member'),
  guild,
  subject: { userId: '999999999999999999', displayName: 'Klay', avatarUrl: null },
  archetype: { id: 'night_owl', evidence: {} },
  small: null,
  slides: [
    { id: 'intro', priority: 0, data: { joinedAt: null } },
    { id: 'messages', priority: 1, data: { total: 8412, rank: 3, ofMembers: 1214, topPercent: 3 } },
    { id: 'voice', priority: 3, data: { hours: 214, topChannel: { channelId: '1', name: 'Salon vocal', hours: 80 } } },
    { id: 'personality', priority: 0, data: { archetype: { id: 'night_owl', evidence: {} } } },
    { id: 'end', priority: 0, data: {} },
  ],
  dropped: [],
} as unknown as WrappedMemberSnapshot;

const serverSnapshot = {
  meta: meta('server'),
  guild,
  small: null,
  slides: [
    { id: 'intro', priority: 0, data: { members: 1214 } },
    { id: 'activity', priority: 1, data: { messages: 412380, voiceHours: 18640, joined: 300, left: 120, peakMembers: null } },
    { id: 'recordDay', priority: 3, data: { date: '2026-03-14', messages: 9120 } },
    { id: 'eventsGiveaways', priority: 4, data: { events: 24, eventParticipations: 800, giveaways: 6, winners: 6, topEvents: [] } },
    { id: 'reactions', priority: 5, data: { total: 55000, mentions: 100, top: [], monthly: [] } },
    { id: 'podium', priority: 2, data: { top: [{ userId: '1', displayName: 'Secret', avatarUrl: null, messages: 1 }], channels: [] } },
  ],
  dropped: [],
} as unknown as WrappedServerSnapshot;

const readPublicShared = mock(async (token: string) => {
  if (token === SHARED_TOKEN) return { snapshot: memberSnapshot };
  throw new NotFound('Ce Wrapped n’est pas (ou plus) partagé.');
});
const readPublicServer = mock(async (_client: unknown, guildId: string) => {
  if (guildId === PUBLIC_GUILD) return { snapshot: serverSnapshot };
  throw new NotFound('Ce Wrapped n’est pas public.');
});
const unused = async () => { throw new Error('non utilisé'); };
const readsModule = {
  readPublicShared, readPublicServer, readGlobalWrapped: unused, readMemberWrapped: unused, readServerWrapped: unused,
  readStaffWrapped: unused, assertGuildId: () => undefined, isGuildMember: unused,
};
mock.module(path.resolve(import.meta.dir, '../../services/wrapped/wrappedReads.ts'), () => readsModule);
mock.module(path.resolve(import.meta.dir, '../../services/wrapped/wrappedReads.js'), () => readsModule);

const subject = await import('../../services/wrapped/share/shareSubject.js');
const source = await import('../../services/wrapped/share/shareSource.js');
const render = await import('../../services/wrapped/share/shareRender.js');
const metaMod = await import('../../services/wrapped/share/shareMeta.js');
const { createOgWrappedRouter } = await import('../../api/hono/routes/public/ogWrapped.js');

const readers: import('../../services/wrapped/share/shareSource.js').ShareReaders = {
  shared: (token) => readPublicShared(token),
  server: (guildId) => readPublicServer(null, guildId),
};

const pngSize = (buffer: Buffer) => ({ width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) });

beforeAll(() => render.clearShareImageCache());

describe('sélection du sujet de partage (accès au jeton)', () => {
  test('jeton partagé : le sujet porte le nom et les chiffres', async () => {
    const s = await source.loadShareSubject({ type: 'token', token: SHARED_TOKEN }, readers);
    expect(s.kind).toBe('member');
    expect(s.name).toBe('Klay');
    expect(s.headline?.value).toBe('8 412');
  });

  test('jeton révoqué, inconnu ou mal formé : le même sujet générique, sans nom ni chiffre', async () => {
    for (const token of [REVOKED_TOKEN, 'court', '../etc/passwd']) {
      const s = await source.loadShareSubject({ type: 'token', token }, readers);
      expect(s).toBe(subject.GENERIC_SUBJECT);
    }
    expect(JSON.stringify(subject.GENERIC_SUBJECT)).not.toMatch(/Klay|Nerds|8 412|\d{3}/);
  });

  test('Wrapped serveur : public seulement si la lecture publique l’accorde', async () => {
    expect((await source.loadShareSubject({ type: 'server', guildId: PUBLIC_GUILD }, readers)).kind).toBe('server');
    expect(await source.loadShareSubject({ type: 'server', guildId: PRIVATE_GUILD }, readers)).toBe(subject.GENERIC_SUBJECT);
    expect(await source.loadShareSubject({ type: 'server', guildId: 'pas-un-id' }, readers)).toBe(subject.GENERIC_SUBJECT);
  });

  test('une erreur inattendue de lecture finit aussi en générique', async () => {
    const boom: typeof readers = { ...readers, shared: async () => { throw new Error('base indisponible'); } };
    expect(await source.loadShareSubject({ type: 'token', token: SHARED_TOKEN }, boom)).toBe(subject.GENERIC_SUBJECT);
  });

  test('le serveur ne montre jamais le podium, les slides de membres nommés non plus', () => {
    const s = subject.serverSubject(serverSnapshot);
    expect(JSON.stringify(s)).not.toContain('Secret');
    expect(s.figures.length).toBeGreaterThanOrEqual(4);
  });

  test('parseSharePath', () => {
    expect(source.parseSharePath('/w/abc')).toEqual({ target: { type: 'token', token: 'abc' }, mosaic: false });
    expect(source.parseSharePath('/w/s/123?layout=mosaic')).toEqual({ target: { type: 'server', guildId: '123' }, mosaic: true });
    expect(source.parseSharePath('/dashboard')).toBeNull();
    expect(source.parseSharePath('/w/a/b/c')).toBeNull();
  });
});

describe('rendu des images', () => {
  test('dimensions : affiche 1200x630, carte 1080x1080, slide 1080x1920', async () => {
    const s = subject.serverSubject(serverSnapshot);
    const poster = await render.renderShareImage(s, { type: 'poster' });
    const card = await render.renderShareImage(s, { type: 'card', index: 0 });
    const slide = await render.renderShareImage(s, { type: 'slide', index: 0 });
    const recap = await render.renderShareImage(s, { type: 'slide', index: 'recap' });
    expect(pngSize(poster!)).toEqual({ width: 1200, height: 630 });
    expect(pngSize(card!)).toEqual({ width: 1080, height: 1080 });
    expect(pngSize(slide!)).toEqual({ width: 1080, height: 1920 });
    expect(pngSize(recap!)).toEqual({ width: 1080, height: 1920 });
    expect(render.hasMosaic(s)).toBe(true);
  });

  test('déterministe : deux rendus indépendants donnent les mêmes octets', async () => {
    const s = subject.memberSubject(memberSnapshot);
    const first = await render.renderShareImage(s, { type: 'poster' });
    render.clearShareImageCache();
    const second = await render.renderShareImage(s, { type: 'poster' });
    expect(Buffer.compare(first!, second!)).toBe(0);
  });

  test('le générique ne dépend ni du jeton ni du serveur demandé', async () => {
    const a = await render.renderShareImage(subject.GENERIC_SUBJECT, { type: 'poster' });
    const b = await render.renderGenericPoster();
    expect(Buffer.compare(a!, b!)).toBe(0);
    expect(pngSize(a!)).toEqual({ width: 1200, height: 630 });
  });

  test('seul le CDN Discord est contacté pour les avatars', () => {
    expect(render.isAllowedImageUrl('https://cdn.discordapp.com/avatars/1/a.png')).toBe(true);
    expect(render.isAllowedImageUrl('http://cdn.discordapp.com/a.png')).toBe(false);
    expect(render.isAllowedImageUrl('https://evil.example/a.png')).toBe(false);
    expect(render.isAllowedImageUrl('https://discordapp.com.evil.example/a.png')).toBe(false);
    expect(render.isAllowedImageUrl(null)).toBe(false);
  });

  test('captures de contrôle (si KOTBO_SHARE_DUMP est défini)', async () => {
    const dir = process.env.KOTBO_SHARE_DUMP;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    const m = subject.memberSubject(memberSnapshot);
    const s = subject.serverSubject(serverSnapshot);
    const out: Array<[string, Buffer | null]> = [
      ['poster-membre.png', await render.renderShareImage(m, { type: 'poster' })],
      ['poster-serveur.png', await render.renderShareImage(s, { type: 'poster' })],
      ['poster-generique.png', await render.renderGenericPoster()],
      ['mosaique-0.png', await render.renderShareImage(s, { type: 'card', index: 0 })],
      ['mosaique-1.png', await render.renderShareImage(s, { type: 'card', index: 1 })],
      ['slide-membre-0.png', await render.renderShareImage(m, { type: 'slide', index: 0 })],
      ['slide-membre-recap.png', await render.renderShareImage(m, { type: 'slide', index: 'recap' })],
      ['slide-serveur-0.png', await render.renderShareImage(s, { type: 'slide', index: 0 })],
    ];
    for (const [name, buffer] of out) writeFileSync(path.join(dir, name), buffer!);
  });
});

describe('page de partage', () => {
  const input = (subj: ReturnType<typeof subject.memberSubject>, mosaic = false) => ({
    subject: subj, canonicalUrl: 'https://dash.kotbo.fr/w/AbCd', apiOrigin: 'https://api.kotbo.fr', imageBase: '/api/og/wrapped/AbCd', mosaic,
  });

  test('balises Open Graph, grande image et couleur de barre', () => {
    const html = metaMod.renderSharePage(input(subject.memberSubject(memberSnapshot)));
    expect(html).toContain('property="og:image" content="https://api.kotbo.fr/api/og/wrapped/AbCd.png?v=');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toContain('name="theme-color" content="#a78bfa"');
    expect(html).toContain('content="1200"');
    expect(html).toContain('http-equiv="refresh"');
    expect(html).toContain('noindex');
  });

  test('la charge utile du component embed tient dans 3 000 octets, même avec un nom très long', () => {
    const long = { ...memberSnapshot, subject: { ...memberSnapshot.subject, displayName: 'Kl'.repeat(300) } } as WrappedMemberSnapshot;
    const payload = metaMod.buildShareComponentEmbed(input(subject.memberSubject(long)));
    expect(Buffer.byteLength(payload)).toBeLessThan(metaMod.COMPONENT_EMBED_MAX_BYTES);
    const parsed = JSON.parse(payload);
    expect(parsed.component.type).toBe(17);
    expect(parsed.component.components.at(-1).components.every((b: { style: number }) => b.style === 5)).toBe(true);
  });

  test('mosaïque : quatre images dans la galerie, sinon une seule', () => {
    const s = subject.serverSubject(serverSnapshot);
    const mosaic = JSON.parse(metaMod.buildShareComponentEmbed({ ...input(s), mosaic: true }));
    expect(mosaic.component.components[1].items).toHaveLength(4);
    const single = JSON.parse(metaMod.buildShareComponentEmbed(input(s)));
    expect(single.component.components[1].items).toHaveLength(1);
  });

  test('un nom hostile est échappé dans le HTML et neutralisé dans le JSON', () => {
    const evil = { ...memberSnapshot, subject: { ...memberSnapshot.subject, displayName: '"><script>alert(1)</script>' } } as WrappedMemberSnapshot;
    const html = metaMod.renderSharePage(input(subject.memberSubject(evil)));
    expect(html).not.toContain('<script>alert');
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  test('la page générique ne contient aucune donnée privée', () => {
    const html = metaMod.renderSharePage(input(subject.GENERIC_SUBJECT));
    expect(html).not.toMatch(/Klay|Nerds|8 412/);
    expect(html).toContain('Ce Wrapped est privé');
    expect(JSON.stringify(metaMod.shareOembed(input(subject.GENERIC_SUBJECT)))).not.toContain('author_name');
  });
});

describe('routes publiques', () => {
  const app = new Hono();
  app.route('/', createOgWrappedRouter({} as never));
  const get = (url: string, ip = '10.0.0.1', headers: Record<string, string> = {}) =>
    app.request(url, { headers: { 'x-forwarded-for': ip, ...headers } });

  test('jeton partagé : PNG avec ETag, 304 sur If-None-Match', async () => {
    const res = await get(`/api/og/wrapped/${SHARED_TOKEN}.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    const etag = res.headers.get('etag')!;
    expect(etag).toBeTruthy();
    const again = await get(`/api/og/wrapped/${SHARED_TOKEN}.png`, '10.0.0.1', { 'if-none-match': etag });
    expect(again.status).toBe(304);
  });

  test('jeton révoqué et jeton inconnu reçoivent exactement la même image', async () => {
    const a = Buffer.from(await (await get(`/api/og/wrapped/${REVOKED_TOKEN}.png`)).arrayBuffer());
    const b = Buffer.from(await (await get('/api/og/wrapped/inconnu-inconnu-inconnu.png')).arrayBuffer());
    expect(Buffer.compare(a, b)).toBe(0);
  });

  test('slide hors bornes : générique ; slide valide : 1080x1920', async () => {
    const ok = Buffer.from(await (await get(`/api/og/wrapped/${SHARED_TOKEN}/slide/0.png`)).arrayBuffer());
    expect(pngSize(ok)).toEqual({ width: 1080, height: 1920 });
    const out = await get(`/api/og/wrapped/${SHARED_TOKEN}/slide/42.png`);
    expect(out.status).toBe(200);
  });

  test('page /w/:jeton pour un robot, et page générique pour un jeton révoqué', async () => {
    const res = await get(`/w/${SHARED_TOKEN}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Le Wrapped 2026 de Klay');
    const gone = await (await get(`/w/${REVOKED_TOKEN}`)).text();
    expect(gone).not.toContain('Klay');
  });

  test('limite de débit : 429 après 60 requêtes par minute et par IP', async () => {
    let last = 200;
    for (let i = 0; i < 62; i += 1) last = (await get(`/api/og/wrapped/${SHARED_TOKEN}.png`, '10.9.9.9')).status;
    expect(last).toBe(429);
    expect((await get(`/api/og/wrapped/${SHARED_TOKEN}.png`, '10.9.9.8')).status).toBe(200);
  });
});

describe('langue des images et pages de partage', () => {
  const app = new Hono();
  app.route('/', createOgWrappedRouter({} as never));
  const get = (url: string, ip = '10.1.0.1') => app.request(url, { headers: { 'x-forwarded-for': ip } });

  test('?lang= validé : seules fr et en passent', async () => {
    const text = await import('../../services/wrapped/share/shareText.js');
    expect(text.parseShareLang('en')).toBe('en');
    expect(text.parseShareLang('fr')).toBe('fr');
    for (const bad of ['de', 'EN', '', null, undefined, 'en;drop', ['en']]) expect(text.parseShareLang(bad)).toBeUndefined();
    expect(source.parseSharePath('/w/abc?lang=en')).toEqual({ target: { type: 'token', token: 'abc' }, mosaic: false, lang: 'en' });
    expect(source.parseSharePath('/w/abc?lang=xx')?.lang).toBeUndefined();
  });

  test('sujet en anglais : libellés, archétype, nombres et titre traduits', () => {
    const en = subject.memberSubject(memberSnapshot, 'en');
    expect(en.locale).toBe('en');
    expect(en.headline).toEqual({ value: '8,412', label: 'messages · top 3% of the server' });
    expect(en.archetype?.label).toBe('The night owl');
    expect(en.summary).toContain('in voice');
    expect(en.slides[0].label).toBe('messages this year');
    expect(subject.shareTitle(en)).toBe('Klay’s 2026 Wrapped');
    expect(en.version).not.toBe(subject.memberSubject(memberSnapshot).version);
    const fr = subject.memberSubject(memberSnapshot);
    expect(fr.headline?.value).toBe('8 412');
    expect(subject.shareTitle(fr)).toBe('Le Wrapped 2026 de Klay');
  });

  test('sujet serveur en anglais', () => {
    const en = subject.serverSubject(serverSnapshot, 'en');
    expect(en.summary).toContain('Relive the server’s year in stories.');
    expect(en.figures.map((f) => f.label)).toContain('events');
  });

  test('la langue du serveur s’applique sans ?lang= ; ?lang= l’emporte', async () => {
    const english: typeof readers = { ...readers, locale: async () => 'en' };
    expect((await source.loadShareSubject({ type: 'token', token: SHARED_TOKEN }, english)).locale).toBe('en');
    expect((await source.loadShareSubject({ type: 'token', token: SHARED_TOKEN }, english, 'fr')).locale).toBe('fr');
    expect((await source.loadShareSubject({ type: 'server', guildId: PUBLIC_GUILD }, english)).locale).toBe('en');
    expect((await source.loadShareSubject({ type: 'token', token: SHARED_TOKEN }, readers)).locale).toBe('fr');
  });

  test('le générique ignore la langue du serveur : seul ?lang= le traduit (rien ne fuit)', async () => {
    const english: typeof readers = { ...readers, locale: async () => 'en' };
    expect(await source.loadShareSubject({ type: 'token', token: REVOKED_TOKEN }, english)).toBe(subject.GENERIC_SUBJECT);
    expect(await source.loadShareSubject({ type: 'server', guildId: PRIVATE_GUILD }, english)).toBe(subject.GENERIC_SUBJECT);
    const generic = await source.loadShareSubject({ type: 'token', token: REVOKED_TOKEN }, english, 'en');
    expect(generic).toBe(subject.genericSubject('en'));
    expect(generic.summary).toBe('This Wrapped is private. Start yours from your Discord server.');
  });

  test('page /w/ en anglais : lang, og:locale, bouton et images portent la langue', async () => {
    const html = await (await get(`/w/${SHARED_TOKEN}?lang=en`)).text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('content="en_US"');
    expect(html).toContain('Klay’s 2026 Wrapped');
    expect(html).toContain('View the Wrapped');
    expect(html).toContain('&amp;lang=en');
    const fr = await (await get(`/w/${SHARED_TOKEN}`)).text();
    expect(fr).toContain('<html lang="fr">');
    expect(fr).not.toContain('lang=en');
  });

  test('images : le PNG anglais diffère du français, et l’ETag aussi', async () => {
    const fr = await get(`/api/og/wrapped/${SHARED_TOKEN}/slide/0.png`);
    const en = await get(`/api/og/wrapped/${SHARED_TOKEN}/slide/0.png?lang=en`);
    expect(en.headers.get('etag')).not.toBe(fr.headers.get('etag'));
    expect(Buffer.compare(Buffer.from(await fr.arrayBuffer()), Buffer.from(await en.arrayBuffer()))).not.toBe(0);
    const bad = await get(`/api/og/wrapped/${SHARED_TOKEN}/slide/0.png?lang=zz`);
    expect(bad.headers.get('etag')).toBe(fr.headers.get('etag'));
  });

  test('jeton révoqué en anglais : image générique anglaise, identique pour un jeton inconnu', async () => {
    const a = Buffer.from(await (await get(`/api/og/wrapped/${REVOKED_TOKEN}.png?lang=en`)).arrayBuffer());
    const b = Buffer.from(await (await get('/api/og/wrapped/inconnu-inconnu-inconnu.png?lang=en')).arrayBuffer());
    const fr = Buffer.from(await (await get(`/api/og/wrapped/${REVOKED_TOKEN}.png`)).arrayBuffer());
    expect(Buffer.compare(a, b)).toBe(0);
    expect(Buffer.compare(a, fr)).not.toBe(0);
  });
});

test('le lien /wrapped a son aperçu et son affiche d’invitation', async () => {
  const router = createOgWrappedRouter({} as never);
  const html = await (await router.request('/api/og/preview?path=%2Fwrapped%3Fguild%3D123456789012345678')).text();
  expect(html).toContain('Kotbo Wrapped 2026 : ton année sur Discord');
  expect(html).toContain('/wrapped?guild=123456789012345678');
  expect(html).toContain('/api/og/wrapped/launch.png');
  expect(pngSize(Buffer.from(await (await router.request('/api/og/wrapped/launch.png')).arrayBuffer()))).toEqual({ width: 1200, height: 630 });
});
