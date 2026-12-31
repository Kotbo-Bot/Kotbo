// Alerte du staff quand un salon ou un rôle utilisé par un réglage est supprimé.
import { describe, expect, mock, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import type { Client, Guild } from 'discord.js';

const guildRow = {
  betResolverRoleIds: [], clans: [], levelRoleRewards: [], newsCategoryConfigs: [],
  youtubeFollows: [], twitchFollows: [], githubFollows: [], huggingFaceFollows: [],
  language: 'fr', logChannelId: 'logs', ticketChannelId: 'old', moderatorRoleId: 'modo', staffAnnouncementChannelId: 'staff',
};
const mockDb = {
  guild: { findUnique: async () => guildRow },
  dashboardFeatureConfig: { findMany: async () => [] },
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}
const { alertBrokenSettings, registerSettingReferenceAlerts } = await import('../../services/core/settingReferenceAlerts.js');

/** Serveur où restent ces salons ; `ticketChannelId` vise un salon disparu depuis longtemps. */
function setup({ channels = ['staff'], refuses = false, modules = {} as Record<string, boolean> } = {}) {
  const sent: string[] = [];
  const notified: Array<{ userId: string; message: string; link?: string }> = [];
  const send = async (payload: { embeds: Array<{ data: { description?: string } }> }) => {
    if (refuses) throw new Error('Missing Permissions');
    sent.push(payload.embeds[0].data.description ?? '');
  };
  const guild = {
    id: 'g', ownerId: 'owner', preferredLocale: 'fr',
    channels: { cache: new Map(['general', ...channels].map((id) => [id, { id, isTextBased: () => true, send }])) },
    roles: { cache: new Map() },
  } as unknown as Guild;
  const deps = {
    getModuleStates: async () => modules,
    notify: async (input: { userId: string; message: string; link?: string }) => { notified.push(input); return { notification: null, dm: 'off' as const }; },
  };
  return { sent, notified, run: (deleted: Array<[string, string]>) => alertBrokenSettings(guild, new Map(deleted), deps) };
}

describe('alertBrokenSettings', () => {
  test('le salon du staff reçoit les réglages touchés, et eux seuls', async () => {
    const { sent, notified, run } = setup();
    await run([['logs', '#journal'], ['blabla', '#blabla']]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Salon de logs');
    expect(sent[0]).toContain('#journal');
    expect(sent[0]).toContain('/logs/config');
    expect(sent[0]).not.toContain('tickets');
    expect(sent[0]).not.toContain('blabla');
    expect(notified).toEqual([]);
  });

  test('un salon que rien n\'utilise, ou dont le module est éteint, ne dérange personne', async () => {
    const unused = setup();
    await unused.run([['blabla', '#blabla']]);
    const off = setup({ modules: { logs: false } });
    await off.run([['logs', '#journal']]);
    expect([...unused.sent, ...unused.notified, ...off.sent, ...off.notified]).toEqual([]);
  });

  test('salon du staff supprimé ou fermé au bot : le propriétaire est prévenu', async () => {
    const removed = setup({ channels: [] });
    await removed.run([['staff', '#staff_general']]);
    expect(removed.notified.map((input) => input.userId)).toEqual(['owner']);
    expect(removed.notified[0].message).toContain('#staff_general');

    const refused = setup({ refuses: true });
    await refused.run([['logs', '#journal']]);
    expect(refused.notified).toHaveLength(1);
  });
});

describe('registerSettingReferenceAlerts', () => {
  test('des suppressions rapprochées donnent une seule vérification', async () => {
    const guild = { id: 'g' } as Guild;
    const client = Object.assign(new EventEmitter(), { guilds: { cache: new Map([['g', guild]]) } });
    const batches: string[][] = [];
    registerSettingReferenceAlerts(client as unknown as Client, async (_guild, deleted) => { batches.push([...deleted.values()]); }, 5);
    client.emit('channelDelete', { id: 'c', name: 'journal', guild, isDMBased: () => false });
    client.emit('roleDelete', { id: 'r', name: 'Modo', guild });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(batches).toEqual([['#journal', '@Modo']]);
  });
});
