import { describe, expect, test } from 'bun:test';
import {
  BULK_ROLE_ERRORS,
  BULK_ROLE_MAX_MEMBERS,
  bulkRoleRefusal,
  parseBulkRoleRequest,
  runBulkRole,
} from '../../services/core/bulkMemberRoles.js';

const ROLE_ID = '123456789012345678';
const ids = (count: number) => Array.from({ length: count }, (_, i) => String(100000000000000000n + BigInt(i)));

describe('parseBulkRoleRequest', () => {
  test('une demande valide, sans doublon', () => {
    expect(parseBulkRoleRequest({ action: 'add', roleId: ROLE_ID, userIds: [...ids(2), ids(1)[0]] }))
      .toEqual({ action: 'add', roleId: ROLE_ID, userIds: ids(2) });
  });

  test('action, rôle et membres sont contrôlés', () => {
    expect(parseBulkRoleRequest({ action: 'toggle', roleId: ROLE_ID, userIds: ids(1) })).toEqual({ error: 'invalid_action' });
    expect(parseBulkRoleRequest({ action: 'remove', roleId: 'abc', userIds: ids(1) })).toEqual({ error: 'invalid_role' });
    expect(parseBulkRoleRequest({ action: 'remove', roleId: ROLE_ID, userIds: [] })).toEqual({ error: 'no_members' });
    expect(parseBulkRoleRequest({ action: 'remove', roleId: ROLE_ID, userIds: ['abc'] })).toEqual({ error: 'no_members' });
    expect(parseBulkRoleRequest(null)).toEqual({ error: 'invalid_action' });
  });

  test('pas plus de membres que la limite', () => {
    expect(parseBulkRoleRequest({ action: 'add', roleId: ROLE_ID, userIds: ids(BULK_ROLE_MAX_MEMBERS) })).not.toEqual({ error: 'too_many_members' });
    expect(parseBulkRoleRequest({ action: 'add', roleId: ROLE_ID, userIds: ids(BULK_ROLE_MAX_MEMBERS + 1) })).toEqual({ error: 'too_many_members' });
  });
});

describe('bulkRoleRefusal', () => {
  const role = { id: ROLE_ID, isEveryone: false, managed: false, grantsAdministrator: false, position: 5 };
  const actor = { isOwner: false, canManageRoles: true, highestPosition: 10, botHighestPosition: 20, cellRoleIds: new Set<string>() };

  test('un rôle ordinaire sous la personne et sous le bot passe', () => {
    expect(bulkRoleRefusal('add', role, actor)).toBeNull();
  });

  test('il faut le droit de gérer les rôles, sauf pour le propriétaire', () => {
    expect(bulkRoleRefusal('add', role, { ...actor, canManageRoles: false })).toBe('no_manage_roles');
    expect(bulkRoleRefusal('add', role, { ...actor, canManageRoles: false, isOwner: true })).toBeNull();
  });

  test('@everyone et les rôles gérés par une intégration sont exclus', () => {
    expect(bulkRoleRefusal('add', { ...role, isEveryone: true }, actor)).toBe('everyone');
    expect(bulkRoleRefusal('remove', { ...role, managed: true }, actor)).toBe('managed');
  });

  test('un rôle administrateur ne se donne pas en masse, mais se retire', () => {
    expect(bulkRoleRefusal('add', { ...role, grantsAdministrator: true }, actor)).toBe('administrator');
    expect(bulkRoleRefusal('remove', { ...role, grantsAdministrator: true }, actor)).toBeNull();
  });

  test('un rôle de la cellule de suivi reste au propriétaire, depuis Discord', () => {
    const cell = { ...actor, cellRoleIds: new Set([ROLE_ID]) };
    expect(bulkRoleRefusal('add', role, cell)).toBe('cell');
    expect(bulkRoleRefusal('remove', role, { ...cell, isOwner: true })).toBe('cell');
  });

  test('pas de rôle au niveau de la personne ou au-dessus, sauf pour le propriétaire', () => {
    expect(bulkRoleRefusal('add', { ...role, position: 10 }, actor)).toBe('above_actor');
    expect(bulkRoleRefusal('add', { ...role, position: 10 }, { ...actor, isOwner: true })).toBeNull();
  });

  test('pas de rôle au niveau du bot ou au-dessus', () => {
    expect(bulkRoleRefusal('add', { ...role, position: 20 }, { ...actor, isOwner: true })).toBe('above_bot');
  });

  test('chaque refus a son texte', () => {
    for (const code of ['invalid_action', 'invalid_role', 'no_members', 'too_many_members', 'no_manage_roles', 'everyone', 'managed', 'administrator', 'cell', 'above_actor', 'above_bot'] as const) {
      expect(BULK_ROLE_ERRORS[code].length).toBeGreaterThan(0);
    }
  });
});

describe('runBulkRole', () => {
  test('compte les rôles changés, les membres laissés tels quels et les échecs', async () => {
    const members: Record<string, { has: boolean } | null> = {
      a: { has: false },
      b: { has: true },
      c: null,
      d: { has: false },
    };
    const result = await runBulkRole('add', ['a', 'b', 'c', 'd'], {
      fetch: async (id) => members[id] ?? null,
      hasRole: (member) => member.has,
      apply: async (member) => {
        if (member === members.d) throw new Error('Missing Permissions');
      },
    });
    expect(result).toEqual({ done: 1, skipped: 2, failed: 1 });
  });

  test('un retrait ne touche que les membres qui ont le rôle', async () => {
    const applied: string[] = [];
    const result = await runBulkRole('remove', ['a', 'b'], {
      fetch: async (id) => ({ id, has: id === 'a' }),
      hasRole: (member) => member.has,
      apply: async (member) => { applied.push(member.id); },
    });
    expect(applied).toEqual(['a']);
    expect(result).toEqual({ done: 1, skipped: 1, failed: 0 });
  });
});
