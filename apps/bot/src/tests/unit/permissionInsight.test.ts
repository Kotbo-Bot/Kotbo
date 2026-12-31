import { describe, expect, test } from 'bun:test';
import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { dangerousIn } from '../../services/moderation/dangerousPermissions.js';
import { roleBlockReasons } from '../../services/moderation/roleHierarchyService.js';
import { humanizeField, matchingFields, menuRow } from '../../services/moderation/kotboReferencesService.js';

const botTop = { id: 'bot-top', position: 10 };
const role = (over: Partial<Parameters<typeof roleBlockReasons>[0]>) => ({ id: 'r', position: 5, managed: false, tags: null, ...over });

describe('roleBlockReasons', () => {
  test('rôle sous Kotbo et non géré : rien ne bloque', () => {
    expect(roleBlockReasons(role({}), botTop)).toEqual([]);
  });
  test('au-dessus de Kotbo, ou son propre rôle le plus haut', () => {
    expect(roleBlockReasons(role({ position: 11 }), botTop)).toEqual(['above_bot']);
    expect(roleBlockReasons(role({ id: 'bot-top', position: 10 }), botTop)).toEqual(['bot_top_role']);
  });
  test('rôles gérés : bot, booster, intégration', () => {
    expect(roleBlockReasons(role({ managed: true, tags: { botId: '1' } }), botTop)).toEqual(['bot_managed']);
    expect(roleBlockReasons(role({ managed: true, tags: { premiumSubscriberId: null } }), botTop)).toEqual(['booster']);
    expect(roleBlockReasons(role({ managed: true, tags: { integrationId: '2' } }), botTop)).toEqual(['integration']);
    expect(roleBlockReasons(role({ managed: true, tags: {}, position: 12 }), botTop)).toEqual(['above_bot', 'integration']);
  });
});

describe('dangerousIn', () => {
  test("Administrateur n'implique pas les autres permissions listées", () => {
    const found = dangerousIn(new PermissionsBitField(PermissionFlagsBits.Administrator | PermissionFlagsBits.SendMessages));
    expect(found.map((p) => p.labelEn)).toEqual(['Administrator']);
  });
});

describe('références Kotbo', () => {
  test('repère les champs rôle ou salon, simples et listes', () => {
    const row = { id: 'x', joinRoleId: '42', inviteBypassRoleIds: ['1', '42'], welcomeChannelId: '42', roleId: '42', name: '42' };
    expect(matchingFields(row, 'role', '42')).toEqual(['joinRoleId', 'inviteBypassRoleIds', 'roleId']);
    expect(matchingFields(row, 'channel', '42')).toEqual(['welcomeChannelId']);
  });
  test('voit les rôles rangés dans les boutons d\'un menu', () => {
    expect(matchingFields(menuRow({ options: [{ roleId: '1' }, null, { roleId: '42' }] }), 'role', '42')).toEqual(['roleIds']);
  });
  test('rend un nom de champ lisible', () => {
    expect(humanizeField('captchaUnverifiedRoleId')).toBe('captcha unverified role');
    expect(humanizeField('logIgnoredChannelIds')).toBe('log ignored channel');
  });
});
