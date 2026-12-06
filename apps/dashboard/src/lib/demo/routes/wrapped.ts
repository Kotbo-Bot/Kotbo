/**
 * Kotbo Wrapped en démo : mêmes chemins que `apps/bot/src/api/routes/wrapped.ts` et `admin/wrapped.ts`.
 * Le partage, la visibilité publique et le verrou sont gardés dans la mémoire locale de la démo.
 */
import type { WrappedKind, WrappedShareState } from '@kotbo/contracts';
import { route } from '../backend';
import { demoDb } from '../db';
import { NOW } from '../fixtures';
import { DEMO_GUILD_ID, DEMO_GUILD_NAME, DEMO_USER_ID } from '../mode';
import {
  DEMO_SMALL_GUILD_ID, generationState, globalSnapshot, memberSnapshot, serverSnapshot, staffSnapshot,
} from '../wrapped';

const KEY_SHARE = 'wrapped.share';
const KEY_PUBLIC = 'wrapped.publicServer';
const KEY_LOCK = 'wrapped.lock';
const KEY_ANNOUNCE = 'wrapped.announce';
const KEY_REACTIONS = 'wrapped.reactions';
const KEY_LOG = 'wrapped.announceLog';

type Reactions = { counts: Record<string, Record<string, number>>; mine: Record<string, string[]> };
type LogEntry = { guildId: string | null; status: string; attempts: number; reason: string | null; channelId: string | null; messageId: string | null; at: string };
const announce = () => demoDb.get(KEY_ANNOUNCE, () => ({ enabled: true, channelId: null as string | null }));
const reactions = () => demoDb.get<Reactions>(KEY_REACTIONS, () => ({
  counts: { activity: { '🔥': 14, '😍': 3 }, recordDay: { '😮': 9, '🔥': 5 }, end: { '💜': 21 } },
  mine: {},
}));
const announceLog = () => demoDb.get<LogEntry[]>(KEY_LOG, () => [
  { guildId: DEMO_GUILD_ID, status: 'SENT', attempts: 1, reason: null, channelId: '900000000000000001', messageId: '910000000000000001', at: '2026-12-25T09:00:12.000Z' },
  { guildId: DEMO_SMALL_GUILD_ID, status: 'SKIPPED', attempts: 0, reason: 'Parcours petit serveur', channelId: null, messageId: null, at: '2026-12-25T09:00:14.000Z' },
]);

const publication = () => ({ publicFrom: '2026-12-25T00:00:00.000Z', open: true, overridden: demoDb.get<boolean | null>(KEY_LOCK, () => null) === true });
const share = () => demoDb.get<WrappedShareState>(KEY_SHARE, () => ({ shared: false, token: null, sharedAt: null }));
const fail = (status: number, error: string, code?: string) =>
  new Response(JSON.stringify({ error, code }), { status, headers: { 'Content-Type': 'application/json' } });
const kb = (value: unknown) => JSON.stringify(value).length;

function snapshotOf(kind: WrappedKind, guildId: string | null, userId: string | null) {
  if (kind === 'member') return memberSnapshot(guildId ?? DEMO_GUILD_ID, userId ?? DEMO_USER_ID);
  if (kind === 'server') return serverSnapshot(guildId ?? DEMO_GUILD_ID);
  if (kind === 'staff') return staffSnapshot(guildId ?? DEMO_GUILD_ID, userId ?? DEMO_USER_ID);
  return globalSnapshot(userId ?? DEMO_USER_ID);
}

export function registerWrappedRoutes(): void {
  const user = '/api/user/wrapped';
  route('GET', `${user}/guilds/:guildId/me`, ({ params }) => ({ snapshot: memberSnapshot(params.guildId, DEMO_USER_ID), publication: publication(), viewer: 'owner', share: share() }));
  route('GET', `${user}/guilds/:guildId/status`, ({ params }) => ({
    available: true, open: true, publicFrom: '2026-12-25T00:00:00.000Z', hasMemberSnapshot: true,
    route: params.guildId === DEMO_SMALL_GUILD_ID ? 'small' : 'full', announce: announce(),
  }));
  route('GET', `${user}/guilds/:guildId/announce`, () => ({ settings: announce(), announced: false }));
  route('PUT', `${user}/guilds/:guildId/announce`, ({ body }) => ({ settings: demoDb.set(KEY_ANNOUNCE, { ...announce(), ...(body ?? {}) }) }));
  route('GET', `${user}/guilds/:guildId/reactions`, () => reactions());
  const react = (add: boolean) => ({ body }: { body: Record<string, unknown> | null }) => {
    const { slideId, emoji } = (body ?? {}) as { slideId: string; emoji: string };
    const state = reactions();
    const counts = { ...state.counts, [slideId]: { ...(state.counts[slideId] ?? {}) } };
    const mine = new Set(state.mine[slideId] ?? []);
    if (add && !mine.has(emoji)) { mine.add(emoji); counts[slideId][emoji] = (counts[slideId][emoji] ?? 0) + 1; }
    if (!add && mine.delete(emoji)) counts[slideId][emoji] = Math.max(0, (counts[slideId][emoji] ?? 1) - 1);
    return demoDb.set(KEY_REACTIONS, { counts, mine: { ...state.mine, [slideId]: [...mine] } });
  };
  route('PUT', `${user}/guilds/:guildId/reactions`, react(true));
  route('DELETE', `${user}/guilds/:guildId/reactions`, react(false));
  const dc = `${user}/share/discord`;
  route('GET', `${dc}/targets`, () => ({
    webhookEnabled: true,
    guilds: [{ id: DEMO_GUILD_ID, name: DEMO_GUILD_NAME, iconUrl: null, channels: [
      { id: '900000000000000010', name: 'général', announcement: false }, { id: '900000000000000011', name: 'annonces', announcement: true },
    ] }],
  }));
  route('POST', `${dc}/send`, () => ({ ok: true, messageUrl: 'https://discord.com/channels/900000000000000001/900000000000000010/910000000000000099' }));
  route('POST', `${dc}/dm`, () => ({ ok: true }));
  route('GET', `${dc}/webhook/start`, () => ({ url: `${window.location.pathname}?guild=${DEMO_GUILD_ID}&sent=1` }));
  route('GET', `${user}/global`, () => ({ snapshot: globalSnapshot(DEMO_USER_ID), publication: publication(), viewer: 'owner' }));
  route('GET', `${user}/guilds/:guildId/server`, ({ params }) => ({
    snapshot: serverSnapshot(params.guildId), publication: publication(), viewer: 'admin',
    visibility: { publicEnabled: demoDb.get(KEY_PUBLIC, () => false) }, canManageVisibility: true,
  }));
  route('GET', `${user}/guilds/:guildId/staff`, ({ params }) => ({ snapshot: staffSnapshot(params.guildId, DEMO_USER_ID), publication: publication(), viewer: 'staff' }));
  route('POST', `${user}/guilds/:guildId/me/share`, () => ({ share: demoDb.set(KEY_SHARE, { shared: true, token: 'demo-wrapped-share', sharedAt: new Date(NOW).toISOString() }) }));
  route('DELETE', `${user}/guilds/:guildId/me/share`, () => ({ share: demoDb.set(KEY_SHARE, { shared: false, token: null, sharedAt: null }) }));
  route('PUT', `${user}/guilds/:guildId/visibility`, ({ body }) => ({ visibility: { publicEnabled: demoDb.set(KEY_PUBLIC, Boolean(body?.publicEnabled)) } }));

  route('GET', '/api/public/wrapped/share/:token', ({ params }) =>
    params.token === 'demo-wrapped-share' && share().shared
      ? { snapshot: memberSnapshot(DEMO_GUILD_ID, DEMO_USER_ID) }
      : fail(404, 'Ce Wrapped n’existe pas ou n’est plus partagé.'));
  route('GET', '/api/public/wrapped/server/:guildId', ({ params }) =>
    ({ snapshot: serverSnapshot(params.guildId) }));

  // Console admin.
  const admin = '/api/admin/wrapped';
  route('GET', '/api/admin/guilds', () => ({ guilds: [
    { id: DEMO_GUILD_ID, name: DEMO_GUILD_NAME, icon: null, memberCount: 1214 },
    { id: DEMO_SMALL_GUILD_ID, name: 'Les Petits Loups', icon: null, memberCount: 12 },
  ] }));
  route('GET', `${admin}/status`, ({ query }) => {
    const guildId = query.get('guildId');
    const targets: Array<[WrappedKind, string | null, string | null]> = guildId
      ? [['member', guildId, DEMO_USER_ID], ['server', guildId, null], ['staff', guildId, null], ['global', null, DEMO_USER_ID]]
      : [];
    return {
      publicFrom: '2026-12-25T00:00:00.000Z', publicOpen: false, freezeAfter: '2027-01-01T00:00:00.000Z',
      guildOverride: demoDb.get<boolean | null>(KEY_LOCK, () => null),
      generations: targets.map(([kind, g, u]) => generationState(kind, g, u, kb(snapshotOf(kind, g, u)), 180 + kind.length * 40)),
    };
  });
  route('GET', `${admin}/snapshot`, ({ query }) => {
    const kind = (query.get('kind') ?? 'member') as WrappedKind;
    const snapshot = snapshotOf(kind, query.get('guildId'), query.get('userId'));
    return { state: generationState(kind, query.get('guildId'), query.get('userId'), kb(snapshot), 240), snapshot };
  });
  route('POST', `${admin}/generate`, ({ body }) => {
    const kind = (body?.kind ?? 'member') as WrappedKind;
    const snapshot = snapshotOf(kind, body?.guildId ?? null, body?.userId ?? null);
    return { state: generationState(kind, body?.guildId ?? null, body?.userId ?? null, kb(snapshot), 310), snapshot };
  });
  route('PUT', `${admin}/lock/:guildId`, ({ body }) => ({ guildOverride: demoDb.set<boolean | null>(KEY_LOCK, body?.open ?? null) }));
  route('DELETE', `${admin}/guilds/:guildId`, () => ({ deleted: 4 }));

  const hook = '/api/admin/wrapped-announce';
  route('GET', `${hook}/status`, () => {
    const entries = announceLog();
    const counts: Record<string, number> = {};
    for (const e of entries) counts[e.status] = (counts[e.status] ?? 0) + 1;
    return { announceAt: '2026-12-25T09:00:00.000Z', windowOpen: false, counts, entries };
  });
  route('POST', `${hook}/test`, ({ body }) => ({ outcome: { guildId: body?.guildId, status: 'SENT', channelId: body?.channelId, messageId: '910000000000000009' } }));
  route('POST', `${hook}/send`, ({ body }) => {
    const entry: LogEntry = { guildId: String(body?.guildId), status: 'SENT', attempts: 1, reason: null, channelId: '900000000000000001', messageId: '910000000000000010', at: new Date(NOW).toISOString() };
    demoDb.set(KEY_LOG, [entry, ...announceLog().filter((e) => e.guildId !== entry.guildId)]);
    return { outcome: { guildId: entry.guildId, status: 'SENT', channelId: entry.channelId, messageId: entry.messageId } };
  });
  route('POST', `${hook}/run`, () => ({ summary: { due: false, processed: 0, sent: 0, failed: 0, skipped: 0, remaining: 2 } }));
  route('DELETE', `${hook}/guilds/:guildId`, ({ params }) => {
    const before = announceLog();
    demoDb.set(KEY_LOG, before.filter((e) => e.guildId !== params.guildId));
    return { deleted: before.length - announceLog().length };
  });
}
