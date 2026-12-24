import { describe, expect, test } from 'bun:test';
import { collapseSanctionGroups, parseLinkedSanctionSettings, pickPrimary, propagationKeyOf } from '../../services/moderation/linkedSanctionSettings.js';

describe('réglages des comptes liés', () => {
  test('sans réglage, tout se propage et le mode Piège est coupé', () => {
    const s = parseLinkedSanctionSettings(null);
    expect(Object.values(s.propagate).every(Boolean)).toBe(true);
    expect(s.trapMode).toBe(false);
    expect(s.oneAccountPerPerson).toBe(false);
  });

  test('ignore ce qui n\'est pas un booléen', () => {
    const s = parseLinkedSanctionSettings({ linkedSanctions: { propagate: { BAN: 'non', KICK: false }, trapMode: 1 } });
    expect(s.propagate.BAN).toBe(true);
    expect(s.propagate.KICK).toBe(false);
    expect(s.trapMode).toBe(false);
  });

  test('un bannissement temporaire suit le réglage BAN', () => {
    expect(propagationKeyOf('TEMP_BAN')).toBe('BAN');
    expect(propagationKeyOf('UNKNOWN')).toBeNull();
  });

  test('le principal est celui choisi, sinon le compte le plus ancien', () => {
    expect(pickPrimary(['300000000000000000', '200000000000000000'], [])).toBe('200000000000000000');
    expect(pickPrimary(['300000000000000000', '200000000000000000'], ['300000000000000000'])).toBe('300000000000000000');
  });
});

describe('collapseSanctionGroups', () => {
  const row = (id: string, groupId: string | null, user: string) => ({ id, groupId, targetUserId: user, targetTag: user });

  test('regroupe l\'origine et ses copies sur une ligne', () => {
    const out = collapseSanctionGroups([row('b', 'a', 'u2'), row('a', 'a', 'u1'), row('c', 'a', 'u3'), row('z', null, 'u9')]);
    expect(out.map((r) => r.id)).toEqual(['a', 'z']);
    expect(out[0].groupTargets.map((t) => t.userId).sort()).toEqual(['u2', 'u3']);
  });

  test('sans l\'origine, la première copie représente le groupe', () => {
    const out = collapseSanctionGroups([row('b', 'a', 'u2'), row('c', 'a', 'u3')]);
    expect(out).toHaveLength(1);
    expect(out[0].groupTargets).toHaveLength(1);
  });
});
