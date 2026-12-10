import { describe, expect, test } from 'bun:test';
import { JAIL_NICK_PREFIX, hasJailLock, lockedNickname } from '../../services/moderation/jailNickname.js';

describe('cadenas dans le pseudo', () => {
  test('préfixe un pseudo court', () => {
    expect(lockedNickname('Alice')).toBe('🔒 Alice');
  });

  test('reste sous 32 caractères', () => {
    const nick = lockedNickname('x'.repeat(40));
    expect(nick.length).toBe(32);
    expect(nick.startsWith(JAIL_NICK_PREFIX)).toBe(true);
  });

  test('ne coupe pas un emoji en deux', () => {
    const nick = lockedNickname(`${'a'.repeat(28)}😀😀`);
    expect(nick.length).toBeLessThanOrEqual(32);
    expect(nick).toBe(`🔒 ${'a'.repeat(28)}`);
  });

  test('ne double pas le cadenas', () => {
    expect(lockedNickname('🔒 Alice')).toBe('🔒 Alice');
  });

  test('reconnaît un pseudo cadenassé', () => {
    expect(hasJailLock('🔒 Alice')).toBe(true);
    expect(hasJailLock('Alice')).toBe(false);
    expect(hasJailLock(null)).toBe(false);
  });
});
