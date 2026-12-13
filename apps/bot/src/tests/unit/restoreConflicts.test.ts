import { expect, test } from 'bun:test';
import { Collection, type ChatInputCommandInteraction, type Guild } from 'discord.js';
import { restoreBackup, type RestoreOptions } from '../../services/system/restoreService.js';
import type { BackupData } from '../../services/system/backupService.js';

const options: RestoreOptions = {
  includeRoles: false, includeChannels: true, includeMembers: false,
  includeEmojis: false, includeStickers: false, includeMessages: false, conflictResolution: 'ask',
};

function fakeGuild(existing: { id: string; name: string; type: number; parentId: string | null }[]) {
  const edited: string[] = [];
  const created: string[] = [];
  const cache = new Collection(existing.map((c) => [c.id, { ...c, edit: async () => { edited.push(c.id); } }]));
  const guild = {
    id: 'g',
    name: 'Serveur',
    channels: { cache, create: async (data: { name: string }) => { created.push(data.name); return { id: `new-${created.length}` }; } },
  } as unknown as Guild;
  return { guild, edited, created };
}

function answering(customId: string) {
  let asked = 0;
  const interaction = {
    user: { id: 'u' },
    followUp: async () => {
      asked++;
      return { awaitMessageComponent: async () => ({ customId, update: async () => {} }) };
    },
  } as unknown as ChatInputCommandInteraction;
  return { interaction, asked: () => asked };
}

const two = [{ id: '1', name: 'a', type: 0 }, { id: '2', name: 'b', type: 0 }];
const backup = (channels: object[]) => ({ channels }) as unknown as BackupData;

for (const [customId, editedCount] of [['conflict_ignore_all', 0], ['conflict_replace_all', 2]] as const) {
  test(`${customId} ne pose la question qu’une fois`, async () => {
    const { guild, edited } = fakeGuild(two.map((c) => ({ ...c, parentId: null })));
    const { interaction, asked } = answering(customId);
    await restoreBackup(guild, backup(two), options, interaction);
    expect(asked()).toBe(1);
    expect(edited).toHaveLength(editedCount);
  });
}

test('un homonyme d’une autre catégorie ou d’un autre type n’est pas touché', async () => {
  const { guild, edited, created } = fakeGuild([
    { id: 'autre-categorie', name: 'général', type: 0, parentId: 'x' },
    { id: 'vocal', name: 'général', type: 2, parentId: null },
  ]);
  await restoreBackup(guild, backup([{ id: '1', name: 'général', type: 0 }]), { ...options, conflictResolution: 'replace' });
  expect(edited).toEqual([]);
  expect(created).toEqual(['général']);
});

test('l’ID prime sur le nom, même après un renommage', async () => {
  const { guild, edited, created } = fakeGuild([
    { id: '2', name: 'a', type: 0, parentId: null },
    { id: '1', name: 'renommé', type: 0, parentId: null },
  ]);
  await restoreBackup(guild, backup(two), { ...options, conflictResolution: 'replace' });
  expect(edited).toEqual(['1', '2']);
  expect(created).toEqual([]);
});

test('un salon masqué n’est ni recréé ni renommé', async () => {
  const { guild, edited, created } = fakeGuild([{ id: '1', name: '___hidden___', type: 0, parentId: null }]);
  await restoreBackup(guild, backup([
    { id: '1', name: '___hidden___', type: 0 },
    { id: '2', name: '___hidden___', type: 0 },
  ]), { ...options, conflictResolution: 'replace' });
  expect(edited).toEqual([]);
  expect(created).toEqual([]);
});
