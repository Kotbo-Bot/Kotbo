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
    demoDb.get(KEY_PUBLIC, () => false) ? { snapshot: serverSnapshot(params.guildId) } : fail(404, 'Ce Wrapped n’est pas public.'));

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
}
