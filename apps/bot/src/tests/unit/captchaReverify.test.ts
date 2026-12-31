import { describe, expect, test } from 'bun:test';
import { reminderDue } from '../../services/moderation/captchaReminder.js';
import { rolesToHold } from '../../services/moderation/reverifyService.js';
import { humanCount, resolvePlaceholders } from '../../utils/placeholders.js';

describe('relance des non vérifiés', () => {
  // 2026-12-14 est un lundi ; 17:30 UTC = 18:30 à Paris.
  const monday = new Date('2026-12-14T17:30:00Z');

  test('le jour choisi, à partir de 18 h heure du serveur, une seule fois', () => {
    expect(reminderDue(monday, 'Europe/Paris', [1], null)).toBe('2026-12-14');
    expect(reminderDue(monday, 'Europe/Paris', [1], '2026-12-14')).toBeNull();
    expect(reminderDue(monday, 'Europe/Paris', [2], null)).toBeNull();
    expect(reminderDue(monday, 'UTC', [1], null)).toBeNull();
  });
});

describe('renvoi au captcha', () => {
  test('retient les rôles du membre, pas @everyone, les rôles gérés ni le non vérifié', () => {
    const roles = [
      { id: 'guild', managed: false },
      { id: 'unverified', managed: false },
      { id: 'booster', managed: true },
      { id: 'member', managed: false },
    ];
    expect(rolesToHold(roles, 'guild', 'unverified')).toEqual(['member']);
  });
});

describe('{server.human_count}', () => {
  test('déduit les bots connus', () => {
    const members = [{ user: { bot: true } }, { user: { bot: false } }];
    const guild = { memberCount: 10, members: { cache: { filter: (f: (m: (typeof members)[number]) => boolean) => ({ size: members.filter(f).length }) } } };
    expect(humanCount(guild as never)).toBe(9);
    expect(resolvePlaceholders('{server.human_count}', { guild: guild as never })).toBe('9');
    expect(resolvePlaceholders('{server.human_count}', { guild: guild as never, memberCount: 8 })).toBe('7');
  });
});
