import { describe, expect, test } from 'bun:test';
import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { buildDailyInviteSeries, parseUserIdList, pickInvitesToPrune, renderSparkline } from '../../services/moderation/inviteControlService.js';
import { isPrivileged } from '../../services/moderation/rolePersistenceService.js';

const at = (iso: string) => new Date(iso);

describe('pickInvitesToPrune', () => {
  const invites = [
    { code: 'old-used', uses: 12, createdAt: at('2026-01-01') },
    { code: 'old-unused', uses: 0, createdAt: at('2026-01-02') },
    { code: 'new-unused', uses: 0, createdAt: at('2026-06-01') },
    { code: 'mid-few', uses: 1, createdAt: at('2026-03-01') },
  ];

  test('rien sous la limite', () => {
    expect(pickInvitesToPrune(invites, 4)).toEqual([]);
  });

  test('les moins utilisées puis les plus anciennes', () => {
    expect(pickInvitesToPrune(invites, 2).map((i) => i.code)).toEqual(['old-unused', 'new-unused']);
  });

  test("épargne l'invitation qui vient d'être créée", () => {
    expect(pickInvitesToPrune(invites, 2, 'new-unused').map((i) => i.code)).toEqual(['old-unused', 'mid-few']);
  });
});

describe('isPrivileged (rôles refusés aux invitations)', () => {
  const role = (...perms: bigint[]) => ({ permissions: new PermissionsBitField(perms) });

  test('refuse admin, gestion et modération', () => {
    expect(isPrivileged(role(PermissionFlagsBits.Administrator))).toBe(true);
    expect(isPrivileged(role(PermissionFlagsBits.ManageRoles))).toBe(true);
    expect(isPrivileged(role(PermissionFlagsBits.KickMembers))).toBe(true);
    expect(isPrivileged(role(PermissionFlagsBits.ModerateMembers))).toBe(true);
  });

  test('accepte un rôle de membre ordinaire', () => {
    expect(isPrivileged(role(PermissionFlagsBits.SendMessages, PermissionFlagsBits.ViewChannel))).toBe(false);
  });
});

describe('parseUserIdList', () => {
  test('lit mentions, lignes et virgules, sans doublon', () => {
    const text = '<@123456789012345678>\n123456789012345678, 987654321098765432;abc 12';
    expect(parseUserIdList(text)).toEqual(['123456789012345678', '987654321098765432']);
  });

  test('sans liste, tout le monde ; liste sans aucun identifiant, refus', () => {
    expect(parseUserIdList(' \n')).toEqual([]);
    expect(() => parseUserIdList('Alice, Bob')).toThrow();
  });
});

describe('buildDailyInviteSeries', () => {
  test('15 jours, supprimées comptées à part', () => {
    const now = at('2026-12-10T12:00:00Z');
    const series = buildDailyInviteSeries([
      { createdAt: at('2026-12-10T08:00:00Z'), isDeleted: false },
      { createdAt: at('2026-12-10T09:00:00Z'), isDeleted: true },
      { createdAt: at('2026-11-01T09:00:00Z'), isDeleted: false },
    ], 15, now);
    expect(series).toHaveLength(15);
    expect(series[0]!.date).toBe('2026-11-26');
    expect(series[14]).toEqual({ date: '2026-12-10', created: 2, deleted: 1 });
  });
});

describe('renderSparkline', () => {
  test('une barre par jour, plus haute pour le jour le plus chargé', () => {
    const line = renderSparkline([0, 1, 4]);
    expect(line).toHaveLength(3);
    expect(line[0]).toBe('▁');
    expect(line[2]).toBe('█');
  });
  test('reste plat sans aucune création', () => {
    expect(renderSparkline([0, 0])).toBe('▁▁');
  });
});
