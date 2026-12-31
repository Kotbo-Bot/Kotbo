/**
 * Annulation ciblée : la partie sans effet de bord. Des entrées du journal d'audit
 * cochées, elle tire les actions inverses, leur ordre et ce que le demandeur a le
 * droit de faire. recentChangesService lit Discord et applique.
 */
import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';
import type {
  RecentChangeKind, RestoreChangeKey, RevertBlock, RevertGap, RevertPreviewLine, RevertVerb,
} from '@kotbo/contracts';
import { isHiddenChannel } from '../../utils/hiddenChannel.js';
import type { BackupData, ChannelData } from './backupService.js';

export interface AuditEntry {
  id: string;
  action: AuditLogEvent;
  targetId: string;
  /** Clés brutes de l'API Discord : celles qu'attend aussi l'écriture. */
  changes: { key: string; old?: unknown; new?: unknown }[];
  /** Rôle (0) ou membre (1) visé par une permission de salon. */
  extra?: { id: string; type: 0 | 1 };
}

export const KINDS: Partial<Record<AuditLogEvent, RecentChangeKind>> = {
  [AuditLogEvent.ChannelCreate]: 'channelCreate',
  [AuditLogEvent.ChannelUpdate]: 'channelUpdate',
  [AuditLogEvent.ChannelDelete]: 'channelDelete',
  [AuditLogEvent.ChannelOverwriteCreate]: 'overwriteCreate',
  [AuditLogEvent.ChannelOverwriteUpdate]: 'overwriteUpdate',
  [AuditLogEvent.ChannelOverwriteDelete]: 'overwriteDelete',
  [AuditLogEvent.RoleCreate]: 'roleCreate',
  [AuditLogEvent.RoleUpdate]: 'roleUpdate',
  [AuditLogEvent.RoleDelete]: 'roleDelete',
  [AuditLogEvent.MemberRoleUpdate]: 'memberRoles',
  [AuditLogEvent.MemberBanAdd]: 'ban',
  [AuditLogEvent.WebhookCreate]: 'webhookCreate',
  [AuditLogEvent.EmojiCreate]: 'emojiCreate',
};

/** Réglages qu'on sait remettre, avec leur libellé côté dashboard. */
const CHANNEL_KEYS: Record<string, RestoreChangeKey> = {
  name: 'name', topic: 'topic', nsfw: 'nsfw', rate_limit_per_user: 'rateLimitPerUser',
  bitrate: 'bitrate', user_limit: 'userLimit', parent_id: 'parent', position: 'position',
};
const ROLE_KEYS: Record<string, RestoreChangeKey> = {
  name: 'name', permissions: 'permissions', color: 'color', hoist: 'hoist',
  mentionable: 'mentionable', unicode_emoji: 'unicodeEmoji', position: 'position',
};

type Body = Record<string, unknown>;
export type Overwrite = { id: string; type: 0 | 1; allow: string; deny: string };
export type MemberRole = { id: string; name: string };

export type RevertAction =
  | { verb: 'unban'; userId: string; name: string }
  | { verb: 'delete_channel' | 'delete_role' | 'delete_webhook' | 'delete_emoji'; id: string; name: string }
  | { verb: 'create_role'; oldId: string; name: string; body: Body; gaps: RevertGap[] }
  | { verb: 'create_channel'; oldId: string; name: string; body: Body; gaps: RevertGap[] }
  | { verb: 'update_role' | 'update_channel' | 'move_channel'; id: string; name: string; patch: Body }
  /** `state` null : la surcharge n'existait pas. Un champ absent garde sa valeur actuelle. */
  | { verb: 'permissions'; channelId: string; targetId: string; targetType: 0 | 1; state: { allow?: string; deny?: string } | null; name: string }
  | { verb: 'add_role' | 'remove_role'; userId: string; roleId: string; name: string };

export interface PlanContext {
  /** Dernière sauvegarde antérieure aux suppressions, si elle existe. */
  backup: BackupData | null;
  channels: ReadonlyMap<string, { name: string; type: number; parentId: string | null }>;
  roles: ReadonlyMap<string, { name: string }>;
}

// Les rôles avant les permissions, les catégories avant leurs salons.
const RANK: Record<RevertVerb, number> = {
  unban: 0, delete_webhook: 1, delete_emoji: 1, delete_channel: 1, delete_role: 1,
  create_role: 2, update_role: 3, create_channel: 5, update_channel: 6, move_channel: 7,
  permissions: 8, remove_role: 9, add_role: 10,
};
const CATEGORY = 4;

const byId = (a: { id: string }, b: { id: string }) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1);
const valueOf = (entry: AuditEntry, key: string, side: 'old' | 'new') => entry.changes.find((c) => c.key === key)?.[side];

export const rolesIn = (entry: AuditEntry, key: '$add' | '$remove'): MemberRole[] => {
  const value = valueOf(entry, key, 'new');
  return Array.isArray(value) ? (value as MemberRole[]) : [];
};

/** Une modification dont aucun réglage n'est rattrapable n'a pas sa place dans la liste. */
export function isRevertible(entry: AuditEntry): boolean {
  if (!KINDS[entry.action]) return false;
  if (entry.action === AuditLogEvent.ChannelUpdate) return entry.changes.some((c) => c.key in CHANNEL_KEYS);
  if (entry.action === AuditLogEvent.RoleUpdate) return entry.changes.some((c) => c.key in ROLE_KEYS);
  if (entry.action === AuditLogEvent.MemberRoleUpdate) return rolesIn(entry, '$add').length + rolesIn(entry, '$remove').length > 0;
  if (KINDS[entry.action]!.startsWith('overwrite')) return !!entry.extra;
  return true;
}

/** Anciennes valeurs, la plus ancienne modification l'emportant. */
function oldValues(entries: AuditEntry[], keys: Record<string, unknown>): Body {
  const out: Body = {};
  for (const entry of entries) {
    for (const change of entry.changes) {
      if (change.key in keys && !(change.key in out)) out[change.key] = change.old ?? null;
    }
  }
  return out;
}

const toOverwrite = (o: { id: string; type: unknown; allow: unknown; deny: unknown }): Overwrite => ({
  id: o.id,
  type: o.type === 1 || o.type === '1' || o.type === 'member' ? 1 : 0,
  allow: String(o.allow ?? '0'),
  deny: String(o.deny ?? '0'),
});

function backupChannelBody(channel: ChannelData): Body {
  return {
    name: channel.name,
    type: channel.type,
    parent_id: channel.parentId ?? null,
    position: channel.position,
    ...(channel.topic ? { topic: channel.topic } : {}),
    ...(channel.nsfw !== undefined ? { nsfw: channel.nsfw } : {}),
    ...(channel.rateLimitPerUser ? { rate_limit_per_user: channel.rateLimitPerUser } : {}),
    ...(channel.bitrate ? { bitrate: channel.bitrate } : {}),
    ...(channel.userLimit ? { user_limit: channel.userLimit } : {}),
  };
}

/**
 * Plusieurs changements cochés sur un même objet reviennent à l'état d'avant le
 * plus ancien : un objet créé puis modifié est seulement supprimé, un objet créé
 * puis supprimé ne donne rien.
 */
export function planRevert(entries: AuditEntry[], context: PlanContext): RevertAction[] {
  const groups = new Map<string, AuditEntry[]>();
  const push = (key: string, entry: AuditEntry) => groups.set(key, [...(groups.get(key) ?? []), entry]);
  const members = new Map<string, { userId: string; role: MemberRole; add: boolean }>();

  for (const entry of [...entries].sort(byId)) {
    const kind = KINDS[entry.action];
    if (!kind) continue;
    if (kind === 'memberRoles') {
      for (const [key, add] of [['$add', false], ['$remove', true]] as const) {
        for (const role of rolesIn(entry, key)) {
          const id = `${entry.targetId}:${role.id}`;
          if (!members.has(id)) members.set(id, { userId: entry.targetId, role, add });
        }
      }
    } else if (kind === 'ban') push(`ban:${entry.targetId}`, entry);
    else if (kind.startsWith('overwrite')) {
      if (entry.extra) push(`overwrite:${entry.targetId}:${entry.extra.id}`, entry);
    } else push(`${kind.replace(/(Create|Update|Delete)$/, '')}:${entry.targetId}`, entry);
  }

  const actions: RevertAction[] = [];
  const gone = new Set<string>(); // créés pendant la période, donc supprimés ou déjà disparus
  const createdChannels = new Map<string, Extract<RevertAction, { verb: 'create_channel' }>>();
  const createdRoles = new Map<string, Extract<RevertAction, { verb: 'create_role' }>>();
  const overwrites: [string, AuditEntry[]][] = [];

  for (const [key, group] of groups) {
    const [object, id] = key.split(':') as [string, string];
    const first = group[0]!;
    const last = group[group.length - 1]!;
    const nameFromLog = () => String(group.map((e) => valueOf(e, 'name', 'new') ?? valueOf(e, 'name', 'old')).filter(Boolean).pop() ?? id);

    if (object === 'overwrite') { overwrites.push([key, group]); continue; }
    if (object === 'ban') { actions.push({ verb: 'unban', userId: id, name: id }); continue; }
    if (object === 'webhook' || object === 'emoji') {
      actions.push({ verb: object === 'webhook' ? 'delete_webhook' : 'delete_emoji', id, name: nameFromLog() });
      continue;
    }

    const isRole = object === 'role';
    const keys = isRole ? ROLE_KEYS : CHANNEL_KEYS;
    const createdInRange = KINDS[first.action]!.endsWith('Create');
    const deletion = KINDS[last.action]!.endsWith('Delete') ? last : null;
    const current = (isRole ? context.roles : context.channels).get(id);

    if (createdInRange) {
      gone.add(id);
      if (!deletion) actions.push({ verb: isRole ? 'delete_role' : 'delete_channel', id, name: current?.name ?? nameFromLog() });
      continue;
    }
    if (!deletion) {
      const patch = oldValues(group, keys);
      if (Object.keys(patch).length > 0) actions.push({ verb: isRole ? 'update_role' : 'update_channel', id, name: current?.name ?? nameFromLog(), patch });
      continue;
    }

    const gaps: RevertGap[] = [];
    // L'entrée de suppression porte l'état final ; les modifications cochées avant priment.
    const logged = { ...oldValues([deletion], keys), ...oldValues(group.slice(0, -1), keys) };
    if (isRole) {
      const saved = context.backup?.roles?.find((r) => r.id === id);
      const body: Body = {
        ...(saved ? { name: saved.name, color: saved.color, hoist: saved.hoist, mentionable: saved.mentionable, permissions: saved.permissions, unicode_emoji: saved.unicodeEmoji ?? null, position: saved.position } : {}),
        ...logged,
      };
      body.name ??= id;
      if (!saved) gaps.push('position', 'members', 'channelPermissions');
      if (saved?.icon) gaps.push('icon');
      if ([...context.roles.values()].some((r) => r.name === body.name)) gaps.push('duplicate');
      createdRoles.set(id, { verb: 'create_role', oldId: id, name: String(body.name), body, gaps });
    } else {
      const saved = context.backup?.channels?.find((c) => c.id === id && !isHiddenChannel(c));
      const loggedType = valueOf(deletion, 'type', 'old');
      const loggedOverwrites = valueOf(deletion, 'permission_overwrites', 'old') as Overwrite[] | undefined;
      const overwriteList = (loggedOverwrites ?? saved?.permissionOverwrites)?.map(toOverwrite);
      const body: Body = {
        ...(saved ? backupChannelBody(saved) : {}),
        ...logged,
        ...(loggedType !== undefined ? { type: loggedType } : {}),
        permission_overwrites: overwriteList ?? [],
      };
      body.name ??= id;
      body.type ??= 0;
      if (body.type !== CATEGORY) gaps.push('messages');
      if (!overwriteList) gaps.push('permissions');
      if (!saved) gaps.push(...(body.type !== CATEGORY ? ['parent', 'position'] as const : ['position'] as const));
      if ([...context.channels.values()].some((c) => c.name === body.name && c.type === body.type && c.parentId === (body.parent_id ?? null))) gaps.push('duplicate');
      createdChannels.set(id, { verb: 'create_channel', oldId: id, name: String(body.name), body, gaps });
    }
  }

  // Les rôles d'abord recréés de bas en haut : chaque position s'insère sans déplacer les précédentes.
  actions.push(...[...createdRoles.values()].sort((a, b) => Number(a.body.position ?? 0) - Number(b.body.position ?? 0)));
  actions.push(...createdChannels.values());

  for (const [key, group] of overwrites) {
    const [, channelId, targetId] = key.split(':') as [string, string, string];
    if (gone.has(channelId) || gone.has(targetId)) continue;
    const first = group[0]!;
    const state = first.action === AuditLogEvent.ChannelOverwriteCreate
      ? null
      : oldValues(group, { allow: 1, deny: 1 }) as { allow?: string; deny?: string };
    const targetType = first.extra!.type;
    const recreated = createdChannels.get(channelId);
    if (recreated) {
      // Le salon naît directement avec ses permissions d'avant.
      const list = recreated.body.permission_overwrites as Overwrite[];
      const previous = list.find((o) => o.id === targetId);
      const rest = list.filter((o) => o.id !== targetId);
      recreated.body.permission_overwrites = state
        ? [...rest, toOverwrite({ id: targetId, type: targetType, allow: state.allow ?? previous?.allow, deny: state.deny ?? previous?.deny })]
        : rest;
      continue;
    }
    actions.push({ verb: 'permissions', channelId, targetId, targetType, state, name: context.channels.get(channelId)?.name ?? channelId });
  }

  // Ce que la suppression d'un rôle ou d'une catégorie a emporté, d'après la sauvegarde.
  for (const [roleId, role] of createdRoles) {
    for (const member of context.backup?.members ?? []) {
      const id = `${member.id}:${roleId}`;
      if (member.roles.includes(roleId) && !members.has(id)) members.set(id, { userId: member.id, role: { id: roleId, name: role.name }, add: true });
    }
    for (const channel of context.backup?.channels ?? []) {
      const live = context.channels.get(channel.id);
      const saved = channel.permissionOverwrites?.find((o) => o.id === roleId);
      if (!live || !saved || groups.has(`overwrite:${channel.id}:${roleId}`)) continue;
      actions.push({ verb: 'permissions', channelId: channel.id, targetId: roleId, targetType: 0, state: { allow: saved.allow, deny: saved.deny }, name: live.name });
    }
  }
  for (const categoryId of createdChannels.keys()) {
    for (const child of context.backup?.channels ?? []) {
      const live = context.channels.get(child.id);
      if (child.parentId === categoryId && live && !live.parentId && !groups.has(`channel:${child.id}`)) {
        actions.push({ verb: 'move_channel', id: child.id, name: live.name, patch: { parent_id: categoryId } });
      }
    }
  }

  for (const { userId, role, add } of members.values()) {
    if (gone.has(role.id)) continue;
    actions.push({ verb: add ? 'add_role' : 'remove_role', userId, roleId: role.id, name: role.name });
  }

  const rank = (a: RevertAction) => (a.verb === 'create_channel' && a.body.type === CATEGORY ? RANK.create_channel - 1 : RANK[a.verb]);
  return actions.sort((a, b) => rank(a) - rank(b));
}

export interface Requester {
  isOwner: boolean;
  permissions: bigint;
  /** Position de son rôle le plus haut. */
  topPosition: number;
  /** Faux quand Admin Lock lui interdit de donner Administrateur ou un rôle sécurité. */
  canGrantAdmin: boolean;
}

export interface GuardContext {
  roles: ReadonlyMap<string, { position: number; permissions: bigint }>;
  securityRoleIds: ReadonlySet<string>;
  /** Actions du même lot : un rôle qui n'existe pas encore se juge sur ce qu'on va créer. */
  actions: readonly RevertAction[];
}

/** Kotbo ne donne jamais à quelqu'un plus que ce que Discord lui laisserait faire. */
export function blockReason(action: RevertAction, requester: Requester, context: GuardContext): RevertBlock | null {
  if (requester.isOwner) return null;
  const tooHigh = (position: unknown) => typeof position === 'number' && position >= requester.topPosition;
  const granting = (bits: bigint): RevertBlock | null => {
    if ((bits & PermissionFlagsBits.Administrator) !== 0n && !requester.canGrantAdmin) return 'adminLock';
    return (bits & ~requester.permissions) !== 0n ? 'permissions' : null;
  };

  switch (action.verb) {
    case 'unban':
      return (requester.permissions & PermissionFlagsBits.BanMembers) === 0n ? 'permissions' : null;
    case 'delete_role':
      return tooHigh(context.roles.get(action.id)?.position) ? 'hierarchy' : null;
    case 'create_role':
      return tooHigh(action.body.position) ? 'hierarchy' : granting(BigInt(String(action.body.permissions ?? 0)));
    case 'update_role': {
      const role = context.roles.get(action.id);
      if (tooHigh(role?.position) || tooHigh(action.patch.position)) return 'hierarchy';
      return action.patch.permissions === undefined ? null : granting(BigInt(String(action.patch.permissions ?? 0)) & ~(role?.permissions ?? 0n));
    }
    case 'create_channel': {
      const allow = (action.body.permission_overwrites as Overwrite[]).reduce((bits, o) => bits | BigInt(o.allow), 0n);
      return granting(allow);
    }
    case 'permissions':
      return granting(BigInt(action.state?.allow ?? 0));
    case 'add_role':
    case 'remove_role': {
      const pending = context.actions.find((a) => a.verb === 'create_role' && a.oldId === action.roleId);
      const body = pending && 'body' in pending ? pending.body : null;
      const role = context.roles.get(action.roleId);
      if (tooHigh(role?.position ?? body?.position)) return 'hierarchy';
      if (action.verb === 'remove_role') return null;
      if (context.securityRoleIds.has(action.roleId) && !requester.canGrantAdmin) return 'adminLock';
      return granting(role?.permissions ?? BigInt(String(body?.permissions ?? 0)));
    }
    default:
      return null;
  }
}

/** Lignes d'aperçu : les membres touchés par un même rôle tiennent sur une ligne. */
export function previewLines(actions: RevertAction[], blocked: (action: RevertAction) => RevertBlock | null): RevertPreviewLine[] {
  const lines = new Map<string, RevertPreviewLine>();
  actions.forEach((action, index) => {
    const reason = blocked(action);
    const key = action.verb === 'add_role' || action.verb === 'remove_role' ? `${action.verb}:${action.roleId}:${reason}` : String(index);
    const known = lines.get(key);
    if (known) { known.count++; return; }
    const labels = action.verb === 'update_role' ? ROLE_KEYS : CHANNEL_KEYS;
    lines.set(key, {
      verb: action.verb,
      name: action.name,
      count: 1,
      changes: 'patch' in action && action.verb !== 'move_channel' ? Object.keys(action.patch).map((k) => labels[k]!) : [],
      gaps: 'gaps' in action ? action.gaps : [],
      blocked: reason,
    });
  });
  return [...lines.values()];
}
