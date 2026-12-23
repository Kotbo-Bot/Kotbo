import { describe, expect, test } from 'bun:test';
import type { Guild } from 'discord.js';
import type { BackupData } from '../../services/system/backupService';
import type { KotboConfigData } from '../../services/system/kotboConfigBackup';
import type { RestoreOptions } from '../../services/system/restoreService';
import { diffKotboConfig, previewRestore } from '../../services/system/restorePreview';

const ALL: RestoreOptions = {
  includeRoles: true, includeChannels: true, includeMembers: true, includeEmojis: true,
  includeStickers: true, includeMessages: true, includeKotbo: true, conflictResolution: 'replace',
};

/** Le strict nécessaire de la Collection de discord.js. */
class Cache<T extends { id: string }> extends Map<string, T> {
  constructor(items: T[]) { super(items.map((item) => [item.id, item])); }
  find(fn: (item: T) => boolean) { return [...this.values()].find(fn); }
  some(fn: (item: T) => boolean) { return [...this.values()].some(fn); }
}

const role = (id: string, name: string, over: object = {}) =>
  ({ id, name, color: 0, hoist: false, position: 1, permissions: '8', mentionable: false, icon: null, unicodeEmoji: null, ...over });
const liveRole = (id: string, name: string, over: object = {}) =>
  ({ ...role(id, name), permissions: { bitfield: 8n }, ...over });

function fakeGuild(state: { roles?: object[]; channels?: object[]; emojis?: object[]; stickers?: object[] }): Guild {
  const cache = (items: object[] = []) => ({ cache: new Cache(items as { id: string }[]) });
  return { roles: cache(state.roles), channels: cache(state.channels), emojis: cache(state.emojis), stickers: cache(state.stickers) } as unknown as Guild;
}
const backup = (data: object) => data as unknown as BackupData;
const config = (data: Partial<KotboConfigData>): KotboConfigData => ({ guild: null, singletons: {}, lists: {}, ...data });

describe('aperçu d’une restauration : Discord', () => {
  test('sépare les rôles recréés, modifiés et inchangés', () => {
    const guild = fakeGuild({ roles: [liveRole('1', 'Modo', { color: 5 }), liveRole('2', 'Membre'), liveRole('9', 'Créé depuis')] });
    const { roles } = previewRestore(guild, backup({ roles: [role('1', 'Modo'), role('2', 'Membre'), role('3', 'Disparu')] }), ALL, null);
    expect(roles).toEqual({ created: ['Disparu'], updated: [{ name: 'Modo', changes: ['color'] }] });
  });

  test('un salon renommé garde son nom actuel, avec celui que la sauvegarde remettrait', () => {
    const guild = fakeGuild({ channels: [{ id: '1', name: 'blabla', type: 0, parentId: null, topic: null, nsfw: false }] });
    const { channels } = previewRestore(guild, backup({ channels: [{ id: '1', name: 'général', type: 0, topic: 'Bonjour', nsfw: false }] }), ALL, null);
    expect(channels).toEqual({ created: [], updated: [{ name: 'blabla', restoredName: 'général', changes: ['name', 'topic'] }] });
  });

  test('un réglage vide dans la sauvegarde n’est pas annoncé : la restauration ne l’efface pas', () => {
    const guild = fakeGuild({ channels: [{ id: '1', name: 'a', type: 0, parentId: 'x', topic: 'Sujet', rateLimitPerUser: 5 }] });
    const { channels } = previewRestore(guild, backup({ channels: [{ id: '1', name: 'a', type: 0, topic: null, rateLimitPerUser: 0 }] }), ALL, null);
    expect(channels).toEqual({ created: [], updated: [] });
  });

  test('un salon d’une catégorie supprimée y serait déplacé ; un salon masqué est ignoré', () => {
    const guild = fakeGuild({ channels: [{ id: '2', name: 'b', type: 0, parentId: null }] });
    const { channels } = previewRestore(guild, backup({ channels: [
      { id: '2', name: 'b', type: 0, parentId: '1' }, { id: '1', name: 'Cat', type: 4 }, { id: '3', name: '___hidden___', type: 0 },
    ] }), ALL, null);
    expect(channels).toEqual({ created: ['Cat'], updated: [{ name: 'b', changes: ['parent'] }] });
  });

  test('ne compte que ce que la sauvegarde inclut', () => {
    const data = backup({ emojis: [{ name: 'a' }, { name: 'b' }], stickers: [{ name: 's' }], members: [{}, {}], messages: [{}] });
    const guild = fakeGuild({ emojis: [{ id: '1', name: 'a' }] });
    expect(previewRestore(guild, data, ALL, null)).toMatchObject({ emojis: ['b'], stickers: ['s'], members: 2, messages: 1 });
    const none = { ...ALL, includeEmojis: false, includeStickers: false, includeMembers: false, includeMessages: false };
    expect(previewRestore(guild, data, none, null)).toMatchObject({ emojis: [], stickers: [], members: 0, messages: 0 });
  });
});

describe('aperçu d’une restauration : configuration Kotbo', () => {
  test('compte par module les réglages changés, les éléments recréés et modifiés', () => {
    const saved = config({
      guild: { ticketMode: 'BUTTON', language: 'fr' },
      singletons: { LevelConfig: { id: 'a', enabled: true, rate: 2, updatedAt: '2026-01-01T00:00:00.000Z' } },
      lists: { AutoResponse: [{ id: '1', text: 'a' }, { id: '2', text: 'b' }, { id: '3', text: 'c' }] },
    });
    const current = config({
      guild: { ticketMode: 'SELECT', language: 'fr' },
      singletons: { LevelConfig: { id: 'b', enabled: false, rate: 1, updatedAt: new Date() } },
      lists: { AutoResponse: [{ id: '1', text: 'a' }, { id: '2', text: 'modifié' }, { id: '4', text: 'créée depuis' }] },
    });
    expect(diffKotboConfig(saved, current, new Map())).toEqual([
      { module: 'leveling', settings: 2, created: 0, updated: 0 },
      { module: 'auto_responses', settings: 0, created: 1, updated: 1 },
      { module: 'tickets', settings: 1, created: 0, updated: 0 },
    ]);
  });

  test('ni l’ordre des clés JSON, ni les dates, ni un champ ajouté depuis ne comptent', () => {
    const saved = config({ singletons: { LevelConfig: { json: { a: 1, b: 2 }, at: '2026-01-01T00:00:00.000Z', vide: null } } });
    const current = config({ singletons: { LevelConfig: { json: { b: 2, a: 1 }, at: new Date('2026-01-01T00:00:00Z'), nouveau: 1 } } });
    expect(diffKotboConfig(saved, current, new Map())).toEqual([]);
  });

  test('un rôle recréé change les réglages qui le désignent', () => {
    const id = '111111111111111111';
    const data = config({ singletons: { LevelConfig: { announceRoleId: id } } });
    const preview = previewRestore(fakeGuild({}), backup({ roles: [role(id, 'Disparu')], kotbo: data }), ALL, data);
    expect(preview.modules).toEqual([{ module: 'leveling', settings: 1, created: 0, updated: 0 }]);
  });
});
