/**
 * Aperçu d'une restauration : compare la sauvegarde à l'état actuel, sans rien
 * écrire. Suit les règles de restoreService en mode « remplacer » : rien n'est
 * supprimé, et une valeur absente de la sauvegarde n'est pas touchée.
 */
import { isDeepStrictEqual } from 'node:util';
import type { Guild } from 'discord.js';
import type { RestoreChangeKey, RestoreItemsPreview, RestoreModulePreview, RestorePreview } from '@kotbo/contracts';
import { isHiddenChannel } from '../../utils/hiddenChannel.js';
import type { BackupData } from './backupService.js';
import type { KotboConfigData } from './kotboConfigBackup.js';
import { moduleOfGuildField, moduleOfModel } from './kotboConfigModules.js';
import { remapDiscordIds } from './remapDiscordIds.js';
import { channelEdit, channelsInRestoreOrder, findExistingChannel, findExistingRole, restoredParentId, roleEdit } from './restorePlan.js';
import type { RestoreOptions } from './restoreService.js';

type Row = Record<string, unknown>;

// Identité et dates techniques : ce ne sont pas des réglages.
const TECHNICAL_FIELDS = new Set(['id', 'guildId', 'createdAt', 'updatedAt']);

/** Identifiant provisoire d'un rôle ou salon qui serait recréé, donc différent de l'actuel. */
const recreated = (id: string) => `new:${id}`;

const changedKeys = (edit: Row, current: Row) =>
  // Discord rend indifféremment null, 0, false ou '' pour un réglage vide.
  Object.keys(edit).filter((key) => (edit[key] || null) !== (current[key] || null)) as RestoreChangeKey[];

function previewRoles(guild: Guild, roles: BackupData['roles'], idMap: Map<string, string>): RestoreItemsPreview {
  const preview: RestoreItemsPreview = { created: [], updated: [] };
  for (const role of roles) {
    const existing = findExistingRole(guild, role);
    idMap.set(role.id, existing?.id ?? recreated(role.id));
    if (!existing) {
      preview.created.push(role.name);
      continue;
    }
    const changes = changedKeys(roleEdit(role), {
      color: existing.color,
      hoist: existing.hoist,
      position: existing.position,
      permissions: existing.permissions.bitfield,
      mentionable: existing.mentionable,
      icon: existing.icon,
      unicodeEmoji: existing.unicodeEmoji,
    });
    if (changes.length > 0) preview.updated.push({ name: existing.name, changes });
  }
  return preview;
}

function previewChannels(guild: Guild, channels: BackupData['channels'], idMap: Map<string, string>): RestoreItemsPreview {
  const preview: RestoreItemsPreview = { created: [], updated: [] };
  const taken = new Set(channels.map((c) => c.id));
  for (const channel of channelsInRestoreOrder(channels)) {
    if (isHiddenChannel(channel)) {
      if (guild.channels.cache.has(channel.id)) idMap.set(channel.id, channel.id);
      continue;
    }
    const parentId = restoredParentId(channel, idMap);
    const existing = findExistingChannel(guild, channel, parentId, taken);
    idMap.set(channel.id, existing?.id ?? recreated(channel.id));
    if (!existing) {
      preview.created.push(channel.name);
      continue;
    }
    taken.add(existing.id);
    const current = existing as unknown as Row;
    const changes = changedKeys(channelEdit(channel, parentId), { ...pickChannel(current), parent: existing.parentId });
    if (changes.length === 0) continue;
    preview.updated.push({
      name: existing.name,
      ...(existing.name === channel.name ? {} : { restoredName: channel.name }),
      changes,
    });
  }
  return preview;
}

/** Lecture champ par champ : certains sont des accesseurs de discord.js, qu'une copie perdrait. */
const pickChannel = (channel: Row): Row => ({
  name: channel.name,
  topic: channel.topic,
  nsfw: channel.nsfw,
  rateLimitPerUser: channel.rateLimitPerUser,
  bitrate: channel.bitrate,
  userLimit: channel.userLimit,
});

const changedFields = (saved: Row, current: Row): string[] =>
  Object.keys(saved).filter((field) => !TECHNICAL_FIELDS.has(field)
    && !isDeepStrictEqual(saved[field] ?? null, current[field] ?? null));

/** Changements de configuration Kotbo, par module, les plus touchés d'abord. */
export function diffKotboConfig(
  saved: KotboConfigData,
  current: KotboConfigData,
  idMap: ReadonlyMap<string, string>,
): RestoreModulePreview[] {
  const target = remapDiscordIds(saved, idMap);
  // Même forme que la sauvegarde relue de la base : dates en texte, `undefined` retirés.
  const actual = JSON.parse(JSON.stringify(current)) as KotboConfigData;
  const modules = new Map<string, RestoreModulePreview>();
  const count = (module: string, kind: 'settings' | 'created' | 'updated', amount = 1) => {
    if (amount === 0) return;
    const entry = modules.get(module) ?? { module, settings: 0, created: 0, updated: 0 };
    entry[kind] += amount;
    modules.set(module, entry);
  };

  for (const field of changedFields(target.guild ?? {}, actual.guild ?? {})) count(moduleOfGuildField(field), 'settings');
  for (const [model, row] of Object.entries(target.singletons)) {
    count(moduleOfModel(model), 'settings', changedFields(row, actual.singletons[model] ?? {}).length);
  }
  for (const [model, rows] of Object.entries(target.lists)) {
    const existing = new Map((actual.lists[model] ?? []).map((row) => [row.id, row]));
    for (const row of rows) {
      const match = existing.get(row.id);
      if (!match) count(moduleOfModel(model), 'created');
      else if (changedFields(row, match).length > 0) count(moduleOfModel(model), 'updated');
    }
  }

  const total = (entry: RestoreModulePreview) => entry.settings + entry.created + entry.updated;
  return [...modules.values()].sort((a, b) => total(b) - total(a));
}

/** `currentConfig` : configuration Kotbo actuelle, ou null si la sauvegarde n'en porte pas. */
export function previewRestore(
  guild: Guild,
  backup: BackupData,
  options: RestoreOptions,
  currentConfig: KotboConfigData | null,
): RestorePreview {
  const idMap = new Map<string, string>();
  const missing = (items: { name: string }[] | undefined, existing: { some: (fn: (item: { name: string | null }) => boolean) => boolean }) =>
    (items ?? []).filter((item) => !existing.some((e) => e.name === item.name)).map((item) => item.name);

  const roles = previewRoles(guild, options.includeRoles ? backup.roles ?? [] : [], idMap);
  const channels = previewChannels(guild, options.includeChannels ? backup.channels ?? [] : [], idMap);
  return {
    roles,
    channels,
    emojis: options.includeEmojis ? missing(backup.emojis, guild.emojis.cache) : [],
    stickers: options.includeStickers ? missing(backup.stickers, guild.stickers.cache) : [],
    members: options.includeMembers ? backup.members?.length ?? 0 : 0,
    messages: options.includeMessages ? backup.messages?.length ?? 0 : 0,
    modules: options.includeKotbo && backup.kotbo && currentConfig ? diffKotboConfig(backup.kotbo, currentConfig, idMap) : [],
  };
}
