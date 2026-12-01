import path from 'node:path';
import { describe, expect, mock, test } from 'bun:test';
import type { Client } from 'discord.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

let moduleOn = true;
function mockService(relative: string, overrides: Record<string, unknown>): void {
  const source = path.resolve(import.meta.dir, `${relative}.ts`);
  for (const ext of ['ts', 'js']) {
    mock.module(path.resolve(import.meta.dir, `${relative}.${ext}`), () => completeModuleMock(source, overrides));
  }
}
mockService('../../services/staff/staffServerService', {
  getStaffLinksForGuild: async () => [{ mainGuildId: 'principal', staffGuildId: 'staff' }],
});
mockService('../../services/core/moduleGate', { isModuleEnabled: async () => moduleOn });

const { resolveTeamContext, resolveTeamGuildId } = await import('../../services/staff/teamGuild.js');

const member = { permissions: { has: () => false } };
const client = {
  guilds: { cache: new Map([['principal', { ownerId: 'fondateur', members: { fetch: async () => member } }]]) },
} as unknown as Client;

describe('serveur de l’équipe', () => {
  test('le serveur staff renvoie au principal, le principal à lui-même', async () => {
    expect(await resolveTeamGuildId(client, 'staff')).toBe('principal');
    expect(await resolveTeamGuildId(client, 'principal')).toBe('principal');
  });

  test('module éteint : le serveur staff garde ses données', async () => {
    moduleOn = false;
    expect(await resolveTeamGuildId(client, 'staff')).toBe('staff');
    moduleOn = true;
  });

  test('les droits viennent du principal', async () => {
    expect((await resolveTeamContext(client, 'staff', 'admin-du-staff')).isAdmin).toBe(false);
    expect((await resolveTeamContext(client, 'staff', 'fondateur')).isAdmin).toBe(true);
  });
});
