import { describe, expect, test } from 'bun:test';
import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';
import type { BackupData } from '../../services/system/backupService';
import { blockReason, planRevert, previewLines, type AuditEntry, type PlanContext, type Requester, type RevertAction } from '../../services/system/revertPlan';

const entry = (id: string, action: AuditLogEvent, targetId: string, changes: AuditEntry['changes'] = [], extra?: AuditEntry['extra']): AuditEntry =>
  ({ id, action, targetId, changes, extra });
const context = (over: Partial<PlanContext> = {}): PlanContext => ({ backup: null, channels: new Map(), roles: new Map(), ...over });

describe('planRevert', () => {
  test('revient à l\'état d\'avant le plus ancien changement coché', () => {
    const actions = planRevert([
      entry('2', AuditLogEvent.ChannelUpdate, 'c', [{ key: 'name', old: 'b', new: 'c' }]),
      entry('1', AuditLogEvent.ChannelUpdate, 'c', [{ key: 'name', old: 'a', new: 'b' }, { key: 'topic', new: 'spam' }]),
    ], context());
    expect(actions).toEqual([{ verb: 'update_channel', id: 'c', name: 'c', patch: { name: 'a', topic: null } }]);
  });

  test('un objet créé est supprimé, un objet créé puis supprimé ne donne rien', () => {
    const actions = planRevert([
      entry('1', AuditLogEvent.RoleCreate, 'r1'),
      entry('2', AuditLogEvent.RoleUpdate, 'r1', [{ key: 'name', old: 'x', new: 'y' }]),
      entry('3', AuditLogEvent.ChannelCreate, 'c1'),
      entry('4', AuditLogEvent.ChannelDelete, 'c1'),
    ], context());
    expect(actions.map((a) => a.verb)).toEqual(['delete_role']);
  });

  test('rôles, puis catégories, puis salons, puis membres ; la sauvegarde complète', () => {
    const backup = {
      roles: [{ id: 'r', name: 'Mod', color: 1, hoist: false, position: 3, permissions: '0', mentionable: false }],
      channels: [
        { id: 'cat', name: 'Staff', type: 4 },
        { id: 'salon', name: 'équipe', type: 0, parentId: 'cat', permissionOverwrites: [{ id: 'r', type: 'role', allow: '1024', deny: '0' }] },
        { id: 'enfant', name: 'notes', type: 0, parentId: 'cat' },
      ],
      members: [{ id: 'u', roles: ['r'] }],
    } as unknown as BackupData;
    const actions = planRevert([
      entry('1', AuditLogEvent.ChannelDelete, 'salon', [{ key: 'name', old: 'équipe' }, { key: 'type', old: 0 }]),
      entry('2', AuditLogEvent.ChannelDelete, 'cat', [{ key: 'name', old: 'Staff' }, { key: 'type', old: 4 }]),
      entry('3', AuditLogEvent.RoleDelete, 'r', [{ key: 'name', old: 'Mod' }]),
    ], context({ backup, channels: new Map([['enfant', { name: 'notes', type: 0, parentId: null }]]) }));
    expect(actions.map((a) => [a.verb, a.name])).toEqual([
      ['create_role', 'Mod'], ['create_channel', 'Staff'], ['create_channel', 'équipe'],
      ['move_channel', 'notes'], ['add_role', 'Mod'],
    ]);
    const salon = actions[2] as Extract<RevertAction, { verb: 'create_channel' }>;
    expect(salon.body.permission_overwrites).toEqual([{ id: 'r', type: 0, allow: '1024', deny: '0' }]);
    expect(salon.gaps).toEqual(['messages']);
  });

  test('sans sauvegarde, l\'aperçu dit ce qui manque', () => {
    const [action] = planRevert([entry('1', AuditLogEvent.ChannelDelete, 'c', [{ key: 'name', old: 'a' }, { key: 'type', old: 0 }])], context());
    expect(previewLines([action!], () => null)[0]!.gaps).toEqual(['messages', 'permissions', 'parent', 'position']);
  });

  test('fusionne les rôles de membre et regroupe l\'aperçu', () => {
    const actions = planRevert([
      entry('1', AuditLogEvent.MemberRoleUpdate, 'u1', [{ key: '$remove', new: [{ id: 'r', name: 'Mod' }] }]),
      entry('2', AuditLogEvent.MemberRoleUpdate, 'u1', [{ key: '$add', new: [{ id: 'r', name: 'Mod' }] }]),
      entry('3', AuditLogEvent.MemberRoleUpdate, 'u2', [{ key: '$remove', new: [{ id: 'r', name: 'Mod' }] }]),
    ], context());
    expect(actions.map((a) => a.verb)).toEqual(['add_role', 'add_role']);
    expect(previewLines(actions, () => null)).toMatchObject([{ verb: 'add_role', count: 2 }]);
  });

  test('une surcharge ajoutée disparaît, une surcharge modifiée reprend ses anciennes valeurs', () => {
    const extra = { id: 'r', type: 0 as const };
    expect(planRevert([entry('1', AuditLogEvent.ChannelOverwriteCreate, 'c', [{ key: 'allow', new: '8' }], extra)], context()))
      .toMatchObject([{ verb: 'permissions', state: null }]);
    expect(planRevert([entry('1', AuditLogEvent.ChannelOverwriteUpdate, 'c', [{ key: 'deny', old: '1024', new: '0' }], extra)], context()))
      .toMatchObject([{ verb: 'permissions', state: { deny: '1024' } }]);
  });
});

describe('blockReason', () => {
  const admin: Requester = { isOwner: false, permissions: PermissionFlagsBits.Administrator, topPosition: 5, canGrantAdmin: false };
  const guard = {
    roles: new Map([['haut', { position: 8, permissions: 0n }], ['admin', { position: 2, permissions: PermissionFlagsBits.Administrator }]]),
    securityRoleIds: new Set<string>(),
    actions: [] as RevertAction[],
  };
  const give = (roleId: string): RevertAction => ({ verb: 'add_role', userId: 'u', roleId, name: roleId });

  test('hiérarchie et Admin Lock, sauf pour le propriétaire', () => {
    expect(blockReason(give('haut'), admin, guard)).toBe('hierarchy');
    expect(blockReason(give('admin'), admin, guard)).toBe('adminLock');
    expect(blockReason(give('admin'), { ...admin, isOwner: true }, guard)).toBeNull();
  });

  test('jamais plus de permissions que le demandeur', () => {
    const create: RevertAction = { verb: 'create_role', oldId: 'r', name: 'r', body: { permissions: String(PermissionFlagsBits.BanMembers), position: 1 }, gaps: [] };
    expect(blockReason(create, { ...admin, permissions: 0n }, guard)).toBe('permissions');
  });
});
