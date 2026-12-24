/** Garde d'écriture des réunions : la vraie route, seuls les droits et les services sont simulés. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Client } from 'discord.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

const ROOT = path.resolve(import.meta.dir, '../..');
let rights = { canModerate: false, canConfigure: false, canDelete: false };

function mockModule(relative: string, overrides: Record<string, unknown>): void {
  for (const ext of ['ts', 'js']) {
    mock.module(path.join(ROOT, `${relative}.${ext}`), () =>
      completeModuleMock(path.join(ROOT, `${relative}.ts`), overrides));
  }
}

for (const ext of ['ts', 'js']) {
  mock.module(path.join(ROOT, `api/shared.${ext}`), () => ({
    resolveFeatureAccessMap: async () => ({ meetings: rights }),
    resolveMemberFeatureAccess: async () => ({}),
    getGuildName: () => 'guild',
    pushAudit: async () => {},
  }));
}
mockModule('api/hono/dashboard/kit', {
  guildRoute: () => [async (c: Context<{ Variables: Record<string, unknown> }>, next: () => Promise<void>) => {
    c.set('effectiveAccess', { canManageSettings: false });
    c.set('dashboardUser', { userId: 'member-1', username: 'membre' });
    await next();
  }],
  readBody: async (c: Context) => c.req.json(),
  auditUserOf: () => 'membre',
  send: (c: Context, body: object, status: ContentfulStatusCode = 200) => c.json(body, status),
});
mockModule('services/staff/staffLeadershipService', { updateMeeting: async () => ({ status: 'IN_PROGRESS' }) });

const { createMeetingsRouter } = await import('../../api/routes/dashboard/leadership/meetings.js');
const { featureKeysForSegment } = await import('../../api/routes/dashboard/featureGate.js');
const router = createMeetingsRouter({ guilds: { cache: new Map(), fetch: async () => null } } as unknown as Client) as Hono;

async function call(method: string, suffix: string, body: unknown) {
  const res = await router.request(`/api/dashboard/guilds/g1/meetings/m1${suffix}`, {
    method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return res.status;
}

beforeEach(() => { rights = { canModerate: false, canConfigure: false, canDelete: false }; });

describe('réunions', () => {
  test('répondre pour soi ne demande aucun droit de gestion', async () => {
    // 400 : la route est atteinte et refuse seulement la valeur.
    expect(await call('POST', '/rsvp', { status: 'INVALIDE' })).toBe(400);
  });

  test('« Modérer » change le statut mais rien d\'autre', async () => {
    expect(await call('PATCH', '', { status: 'IN_PROGRESS' })).toBe(403);
    rights.canModerate = true;
    expect(await call('PATCH', '', { status: 'IN_PROGRESS' })).toBe(200);
    expect(await call('PATCH', '', { status: 'IN_PROGRESS', title: 'x' })).toBe(403);
    expect(await call('DELETE', '', {})).toBe(403);
  });
});

test('anniversaires, fun et économie suivent leur ligne du centre de gestion', () => {
  for (const key of ['birthdays', 'fun', 'economy']) expect(featureKeysForSegment(key)).toEqual([key]);
});
