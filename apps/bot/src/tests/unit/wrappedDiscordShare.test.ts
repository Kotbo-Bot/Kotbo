import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { ChannelType, PermissionFlagsBits } from 'discord.js';

// Aucune base, aucun appel Discord : lectures, service de partage et politique sont remplacés.
const mockDb = { guild: { findUnique: mock(async () => null), findMany: mock(async () => []) } };
for (const p of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, p), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}
const USER = '111111111111111111';
const WGUILD = '222222222222222222';
const TGUILD = '333333333333333333';
const CHAN = '444444444444444444';
let isMember = true;
let setting = { publicEnabled: true, lockOverride: null as unknown };
let open = true;
let row: { route: string; shareToken: string | null; sharedAt: Date | null; revokedAt: Date | null } = { route: 'full', shareToken: 'TOKENTOKENTOKENTOKEN', sharedAt: new Date(), revokedAt: null };
const shareMemberWrapped = mock(async () => ({ shared: true, token: 'NEWTOKENNEWTOKENNEWT', sharedAt: 'x' }));
const real = {
  reads: await import('../../services/wrapped/wrappedReads.js'),
  svc: await import('../../services/wrapped/wrappedService.js'),
  policy: await import('../../services/wrapped/wrappedPolicy.js'),
};
const both = (rel: string, impl: object) => {
  for (const ext of ['ts', 'js']) mock.module(path.resolve(import.meta.dir, `../../services/wrapped/${rel}.${ext}`), () => impl);
};
both('wrappedReads', { ...real.reads, assertGuildId: () => undefined, isGuildMember: async () => isMember });
both('wrappedService', {
  ...real.svc, getGuildSetting: async () => setting, getOrComputeRow: async () => row, shareMemberWrapped,
  shareStateOf: (r: typeof row) => ({ shared: !!r.shareToken && !!r.sharedAt && !r.revokedAt, token: r.shareToken, sharedAt: null }),
});
both('wrappedPolicy', { ...real.policy, publicationState: () => ({ open }) });

const S = await import('../../services/wrapped/share/wrappedDiscordShare.js');

const V = PermissionFlagsBits.ViewChannel;
const W = PermissionFlagsBits.SendMessages;
const chan = (over: Record<string, unknown> = {}, userPerm = V | W, botPerm = V | W) => ({
  id: CHAN, name: 'general', type: ChannelType.GuildText, nsfw: false, rawPosition: 0,
  send: mock(async () => ({ url: 'https://discord.com/channels/1/2/3' })),
  permissionsFor: (m: { id: string }) => ({ has: (p: bigint) => ((m.id === USER ? userPerm : botPerm) & p) === p }),
  ...over,
});
const member = (over: Record<string, unknown> = {}) => ({ id: USER, pending: false, communicationDisabledUntilTimestamp: null, ...over });
const me = { id: 'bot' };
function fakeClient(channel = chan(), mem: unknown = member()) {
  const guild = {
    id: TGUILD, name: 'Cible', preferredLocale: 'fr', iconURL: () => null,
    members: { me, cache: new Map(), fetch: async () => { if (!mem) throw new Error('absent'); return mem; }, fetchMe: async () => me },
    channels: { cache: new Map([[channel.id, channel]]) },
  };
  const dmSend = mock(async () => undefined);
  return {
    client: { guilds: { cache: new Map<string, never>([[TGUILD, guild as never], [WGUILD, { id: WGUILD, name: 'Source', preferredLocale: 'fr' } as never]]) }, users: { fetch: async () => ({ send: dmSend }) } } as never,
    channel, dmSend,
  };
}
const base = { userId: USER, userName: 'Klay', kind: 'member' as const, guildId: WGUILD, targetGuildId: TGUILD, channelId: CHAN, isBotAdmin: false };

beforeEach(() => {
  S.resetShareLimits();
  isMember = true; open = true; setting = { publicEnabled: true, lockOverride: null };
  row = { route: 'full', shareToken: 'TOKENTOKENTOKENTOKEN', sharedAt: new Date(), revokedAt: null };
  shareMemberWrapped.mockClear();
});

describe('texte', () => {
  test('mentions, liens et balisage neutralisés, 200 caractères', () => {
    const note = S.sanitizeNote('@everyone <@123> <#4> https://evil.example **gras**\n' + 'x'.repeat(400));
    expect(note).not.toMatch(/https?:|<|\*|\n/);
    expect(note).not.toContain('@everyone');
    expect(note.length).toBeLessThanOrEqual(200);
  });
  test('message : pseudo sans mention, lien en dernière ligne', () => {
    const text = S.buildMessage({ kind: 'member', userName: '@everyone', guildName: 'S', note: 'hey', url: 'https://k.fr/w/abc', locale: 'fr' });
    expect(text.split('\n').pop()).toBe('https://k.fr/w/abc');
    expect(text).not.toMatch(/@everyone/);
    expect(text).toContain('via Kotbo');
  });
});

describe('salons autorisés', () => {
  test('texte visible des deux côtés : oui', () => {
    expect(S.canPostIn(chan() as never, member() as never, me as never)).toBe(true);
  });
  test('salon non visible ou sans envoi pour l’utilisateur : non', () => {
    expect(S.canPostIn(chan({}, 0n) as never, member() as never, me as never)).toBe(false);
    expect(S.canPostIn(chan({}, V) as never, member() as never, me as never)).toBe(false);
  });
  test('bot sans droit, NSFW, vocal, membre en exclusion : non', () => {
    expect(S.canPostIn(chan({}, V | W, 0n) as never, member() as never, me as never)).toBe(false);
    expect(S.canPostIn(chan({ nsfw: true }) as never, member() as never, me as never)).toBe(false);
    expect(S.canPostIn(chan({ type: ChannelType.GuildVoice }) as never, member() as never, me as never)).toBe(false);
    expect(S.canPostIn(chan() as never, member({ communicationDisabledUntilTimestamp: Date.now() + 1e6 }) as never, me as never)).toBe(false);
  });
  test('listTargets ne révèle que les salons autorisés', async () => {
    const { client } = fakeClient(chan({}, 0n));
    expect(await S.listTargets(client, USER, [TGUILD])).toEqual([]);
    const ok = fakeClient();
    const list = await S.listTargets(ok.client, USER, [TGUILD, '999999999999999999']);
    expect(list.map((g) => g.channels.map((c) => c.id))).toEqual([[CHAN]]);
  });
  test('non-membre : aucun serveur', async () => {
    expect(await S.listTargets(fakeClient(chan(), null).client, USER, [TGUILD])).toEqual([]);
  });
});

describe('envoi dans un salon', () => {
  test('envoie avec allowedMentions vide et renvoie l’URL du message', async () => {
    const { client, channel } = fakeClient();
    const res = await S.sendToChannel(client, { ...base, note: '@everyone salut' });
    expect(res.messageUrl).toContain('discord.com/channels');
    const arg = (channel.send.mock.calls[0] as unknown[])[0] as { content: string; allowedMentions: unknown };
    expect(arg.allowedMentions).toEqual({ parse: [] });
    expect(arg.content).toContain('/w/TOKENTOKENTOKENTOKEN');
    expect(arg.content).not.toContain('@everyone');
  });
  test('salon non visible pour l’utilisateur : 403 target_forbidden, rien envoyé', async () => {
    const { client, channel } = fakeClient(chan({}, 0n));
    await expect(S.sendToChannel(client, base)).rejects.toMatchObject({ status: 403, code: 'target_forbidden' });
    expect(channel.send).not.toHaveBeenCalled();
  });
  test('verrou fermé : wrapped_locked', async () => {
    open = false;
    await expect(S.sendToChannel(fakeClient().client, base)).rejects.toMatchObject({ status: 403, code: 'wrapped_locked' });
  });
  test('Wrapped membre non partagé : confirmPublic exigé, puis jeton créé', async () => {
    row = { ...row, shareToken: null, sharedAt: null };
    await expect(S.sendToChannel(fakeClient().client, base)).rejects.toMatchObject({ status: 409, code: 'confirm_public_required' });
    expect(shareMemberWrapped).not.toHaveBeenCalled();
    await S.sendToChannel(fakeClient().client, { ...base, confirmPublic: true });
    expect(shareMemberWrapped).toHaveBeenCalledTimes(1);
  });
  test('Wrapped serveur non public : server_not_public', async () => {
    setting = { publicEnabled: false, lockOverride: null };
    await expect(S.sendToChannel(fakeClient().client, { ...base, kind: 'server' })).rejects.toMatchObject({ status: 403, code: 'server_not_public' });
  });
  test('anti-doublon : même lien, même salon', async () => {
    const { client } = fakeClient();
    await S.sendToChannel(client, base);
    await expect(S.sendToChannel(client, base)).rejects.toMatchObject({ status: 409, code: 'duplicate' });
  });
  test('échec d’envoi : le doublon est relâché', async () => {
    const failing = fakeClient(chan({ send: mock(async () => { throw new Error('boom'); }) }));
    await expect(S.sendToChannel(failing.client, base)).rejects.toThrow('boom');
    await S.sendToChannel(fakeClient().client, base);
  });
  test('rate limit : 3 par minute', () => {
    for (let i = 0; i < 3; i++) S.reserveSend(USER, `l${i}`, 'c');
    expect(() => S.reserveSend(USER, 'l4', 'c')).toThrow(expect.objectContaining({ status: 429, code: 'rate_limited' }));
  });
  test('rate limit : 10 par heure', () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) S.reserveSend(USER, `l${i}`, 'c', t0 + i * 70_000);
    expect(() => S.reserveSend(USER, 'z', 'c', t0 + 11 * 70_000)).toThrow(expect.objectContaining({ code: 'rate_limited' }));
  });
});

describe('MP', () => {
  test('envoie le lien à l’utilisateur', async () => {
    const { client, dmSend } = fakeClient();
    await S.sendToDm(client, { userId: USER, userName: 'Klay', kind: 'member', guildId: WGUILD, isBotAdmin: false });
    expect(((dmSend.mock.calls[0] as unknown[])[0] as { content: string }).content).toContain('/w/TOKEN');
  });
  test('MP fermés : dm_closed', async () => {
    const { client } = fakeClient();
    (client as never as { users: { fetch: unknown } }).users.fetch = async () => ({ send: async () => { throw Object.assign(new Error('x'), { code: 50007 }); } });
    await expect(S.sendToDm(client, { userId: USER, userName: 'K', kind: 'member', guildId: WGUILD, isBotAdmin: false })).rejects.toMatchObject({ status: 409, code: 'dm_closed' });
  });
});

describe('état OAuth signé', () => {
  const secret = 's3cret';
  test('valide une fois, jamais rejoué', () => {
    const { state, nonce } = S.signState({ u: USER, k: 'member', g: WGUILD }, secret);
    expect(S.verifyState(state, nonce, secret)?.u).toBe(USER);
    expect(S.verifyState(state, nonce, secret)).toBeNull();
  });
  test('signature falsifiée, mauvais cookie, mauvais secret, expiré : refusé', () => {
    const { state, nonce } = S.signState({ u: USER, k: 'member', g: WGUILD }, secret);
    const [body, mac] = state.split('.');
    const forged = Buffer.from(JSON.stringify({ u: '999999999999999999', k: 'member', g: WGUILD, n: nonce, e: Date.now() + 1e6 })).toString('base64url');
    expect(S.verifyState(`${forged}.${mac}`, nonce, secret)).toBeNull();
    expect(S.verifyState(state, 'autre', secret)).toBeNull();
    expect(S.verifyState(state, nonce, 'faux')).toBeNull();
    expect(S.verifyState(state, nonce, secret, Date.now() + S.STATE_TTL_MS + 1)).toBeNull();
    expect(S.verifyState(undefined, nonce, secret)).toBeNull();
    expect(body).toBeTruthy();
  });
  test('URL d’autorisation : scope webhook.incoming, code, state', () => {
    const u = new URL(S.authorizeUrl({ clientId: '1', redirectUri: 'https://api.kotbo.fr/cb', state: 'st' }));
    expect(u.searchParams.get('scope')).toBe('webhook.incoming');
    expect(u.searchParams.get('response_type')).toBe('code');
    expect(u.searchParams.get('redirect_uri')).toBe('https://api.kotbo.fr/cb');
  });
  test('drapeau désactivé par défaut', () => {
    expect(S.webhookEnabled({})).toBe(false);
    expect(S.webhookEnabled({ WRAPPED_DISCORD_WEBHOOK_ENABLED: 'true' })).toBe(true);
  });
});

describe('webhook : posté puis supprimé, jamais exposé', () => {
  const SECRET_TOKEN = 'WEBHOOKSECRETTOKEN';
  const mkFetch = (postOk = true) => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetcher = (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? 'GET' });
      if (url.includes('oauth2/token')) return new Response(JSON.stringify({ webhook: { id: '55', token: SECRET_TOKEN, guild_id: TGUILD, channel_id: CHAN } }), { status: 200 });
      if (init.method === 'POST') return new Response('{}', { status: postOk ? 200 : 500 });
      return new Response(null, { status: 204 });
    }) as never;
    return { calls, fetcher };
  };
  const state = { u: USER, k: 'member' as const, g: WGUILD, n: 'n', e: 0 };
  const args = { code: 'c', state, userName: 'Klay', isBotAdmin: false, clientId: '1', clientSecret: 's', redirectUri: 'https://api/cb' };

  test('succès : POST puis DELETE, retour sans jeton', async () => {
    const { calls, fetcher } = mkFetch();
    const res = await S.completeWebhookShare(fakeClient().client, { ...args, fetcher });
    expect(JSON.stringify(res)).not.toContain(SECRET_TOKEN);
    expect(calls.map((c) => c.method)).toEqual(['POST', 'POST', 'DELETE']);
    expect(calls[2].url).toContain('/webhooks/55/');
  });
  test('échec du POST : le webhook est quand même supprimé', async () => {
    const { calls, fetcher } = mkFetch(false);
    await expect(S.completeWebhookShare(fakeClient().client, { ...args, fetcher })).rejects.toThrow();
    expect(calls.at(-1)?.method).toBe('DELETE');
  });
  test('envoi refusé (doublon) : le webhook est supprimé aussi', async () => {
    const first = mkFetch();
    await S.completeWebhookShare(fakeClient().client, { ...args, fetcher: first.fetcher });
    const second = mkFetch();
    await expect(S.completeWebhookShare(fakeClient().client, { ...args, fetcher: second.fetcher })).rejects.toMatchObject({ code: 'duplicate' });
    expect(second.calls.at(-1)?.method).toBe('DELETE');
  });
  test('l’erreur levée ne contient pas le jeton', async () => {
    const { fetcher } = mkFetch(false);
    const err = (await S.completeWebhookShare(fakeClient().client, { ...args, fetcher }).catch((e) => e)) as Error;
    expect(String(err.message)).not.toContain(SECRET_TOKEN);
  });
});
