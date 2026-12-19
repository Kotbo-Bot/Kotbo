import { describe, expect, test } from 'bun:test';
import { desiredRoles, EMPTY_SUPPORT_SETTINGS, parseSupportServerSettings, planRoleChanges } from '../../services/system/supportServer.js';

const GUILD = '100000000000000001';
const BETA = '200000000000000001';
const PREMIUM = '200000000000000002';
const ALICE = '300000000000000001';
const BOB = '300000000000000002';

describe('parseSupportServerSettings', () => {
  test('refuse un identifiant invalide et dédoublonne les personnes', () => {
    expect(parseSupportServerSettings({ ...EMPTY_SUPPORT_SETTINGS, guildId: 'abc' })).toBeNull();
    expect(parseSupportServerSettings({ ...EMPTY_SUPPORT_SETTINGS, betaUserIds: ['<@1>'] })).toBeNull();
    expect(parseSupportServerSettings({ ...EMPTY_SUPPORT_SETTINGS, guildId: GUILD, betaUserIds: [ALICE, ALICE] })?.betaUserIds).toEqual([ALICE]);
  });

  test('sans serveur, les rôles sont oubliés', () => {
    expect(parseSupportServerSettings({ ...EMPTY_SUPPORT_SETTINGS, betaRoleId: BETA })?.betaRoleId).toBeNull();
  });
});

describe('planRoleChanges', () => {
  const settings = { ...EMPTY_SUPPORT_SETTINGS, guildId: GUILD, betaRoleId: BETA, premiumRoleId: PREMIUM, betaUserIds: [ALICE] };

  test('donne aux présents, ignore les absents', () => {
    const { add, remove } = planRoleChanges(desiredRoles(settings, [BOB]), {}, new Map([[ALICE, new Set<string>()]]));
    expect(add).toEqual([{ roleId: BETA, userId: ALICE }]);
    expect(remove).toEqual([]);
  });

  test('ne retire jamais un rôle que le bot n’a pas donné', () => {
    const members = new Map([[ALICE, new Set([BETA, PREMIUM])]]);
    expect(planRoleChanges(desiredRoles(EMPTY_SUPPORT_SETTINGS, []), {}, members).remove).toEqual([]);
  });

  test('retire ce qu’il a donné à qui n’y a plus droit, y compris sur un ancien rôle', () => {
    const members = new Map([[BOB, new Set([PREMIUM])]]);
    const { remove, kept } = planRoleChanges(desiredRoles(settings, []), { [PREMIUM]: [BOB] }, members);
    expect(remove).toEqual([{ roleId: PREMIUM, userId: BOB }]);
    expect(kept).toEqual({ [PREMIUM]: [BOB] });
  });
});
