/**
 * Périodes d'XP boostée : saisie validée de la même façon par l'API et le
 * dashboard, multiplicateur actif à un instant donné, et combinaison avec les
 * multiplicateurs de rôle.
 */
import { describe, expect, test } from 'bun:test';
import {
  XP_BOOST_MAX_MULTIPLIER,
  activeXpBoostMultiplier,
  effectiveXpMultiplier,
  memberXpBoostMultiplier,
  parseXpBoostInput,
  xpBoostStatus,
} from '@kotbo/shared';

const now = new Date('2027-03-05T12:00:00Z');
const inHours = (h: number) => new Date(now.getTime() + h * 3_600_000).toISOString();

describe('saisie d\'un boost', () => {
  test('accepte un boost valide et en normalise les champs', () => {
    const result = parseXpBoostInput({ multiplier: 2, startsAt: inHours(1), endsAt: inHours(49), label: '  Week-end double  ', announceChannelId: '123456789012345678' }, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.multiplier).toBe(2);
    expect(result.value.label).toBe('Week-end double');
    expect(result.value.announceChannelId).toBe('123456789012345678');
    expect(result.value.startsAt.toISOString()).toBe(inHours(1));
  });

  test('un début absent ou passé démarre le boost tout de suite', () => {
    const result = parseXpBoostInput({ multiplier: 1.5, endsAt: inHours(2) }, now);
    expect(result.ok && result.value.startsAt.getTime()).toBe(now.getTime());
    const past = parseXpBoostInput({ multiplier: 1.5, startsAt: inHours(-5), endsAt: inHours(2) }, now);
    expect(past.ok && past.value.startsAt.getTime()).toBe(now.getTime());
  });

  test('refuse un multiplicateur hors bornes, une fin avant le début et une durée trop longue', () => {
    expect(parseXpBoostInput({ multiplier: 1, endsAt: inHours(2) }, now)).toEqual({ ok: false, error: 'BAD_MULTIPLIER' });
    expect(parseXpBoostInput({ multiplier: XP_BOOST_MAX_MULTIPLIER + 1, endsAt: inHours(2) }, now)).toEqual({ ok: false, error: 'BAD_MULTIPLIER' });
    expect(parseXpBoostInput({ multiplier: 2, startsAt: inHours(5), endsAt: inHours(3) }, now)).toEqual({ ok: false, error: 'BAD_PERIOD' });
    expect(parseXpBoostInput({ multiplier: 2, endsAt: 'pas une date' }, now)).toEqual({ ok: false, error: 'BAD_PERIOD' });
    expect(parseXpBoostInput({ multiplier: 2, endsAt: inHours(32 * 24) }, now)).toEqual({ ok: false, error: 'TOO_LONG' });
  });

  test('un salon d\'annonce mal formé est ignoré plutôt que refusé', () => {
    const result = parseXpBoostInput({ multiplier: 2, endsAt: inHours(2), announceChannelId: 'general' }, now);
    expect(result.ok && result.value.announceChannelId).toBeNull();
  });
});

describe('boost actif', () => {
  const boosts = [
    { multiplier: 2, startsAt: new Date(inHours(-1)), endsAt: new Date(inHours(1)) },
    { multiplier: 3, startsAt: new Date(inHours(-1)), endsAt: new Date(inHours(-0.5)) },
    { multiplier: 1.5, startsAt: new Date(inHours(-2)), endsAt: new Date(inHours(2)) },
    { multiplier: 4, startsAt: new Date(inHours(3)), endsAt: new Date(inHours(5)) },
  ];

  test('le plus fort des boosts en cours l\'emporte, sans se cumuler', () => {
    expect(activeXpBoostMultiplier(boosts, now)).toBe(2);
  });

  test('sans boost en cours, le multiplicateur vaut 1', () => {
    expect(activeXpBoostMultiplier([], now)).toBe(1);
    expect(activeXpBoostMultiplier([boosts[3]!], now)).toBe(1);
  });

  test('la fin est exclue : à l\'heure dite le boost est terminé', () => {
    const boost = { multiplier: 2, startsAt: new Date(inHours(-1)), endsAt: now };
    expect(activeXpBoostMultiplier([boost], now)).toBe(1);
    expect(xpBoostStatus(boost, now)).toBe('ended');
    expect(xpBoostStatus(boosts[0]!, now)).toBe('active');
    expect(xpBoostStatus(boosts[3]!, now)).toBe('upcoming');
  });
});

describe('multiplicateur effectif', () => {
  const roleMultipliers = { vip: 1.5, booster: 2 };

  test('le meilleur rôle, multiplié par le boost', () => {
    expect(effectiveXpMultiplier(['vip', 'booster'], roleMultipliers, 2)).toBe(4);
    expect(effectiveXpMultiplier(['vip'], roleMultipliers, 1)).toBe(1.5);
  });

  test('sans rôle multiplicateur, le boost seul', () => {
    expect(effectiveXpMultiplier(['autre'], roleMultipliers, 3)).toBe(3);
    expect(effectiveXpMultiplier([], null, 1)).toBe(1);
  });

  test('une valeur de rôle invalide ou inférieure à 1 ne réduit rien', () => {
    expect(effectiveXpMultiplier(['vip'], { vip: 'x' }, 1)).toBe(1);
    expect(effectiveXpMultiplier(['vip'], { vip: 0.5 }, 2)).toBe(2);
  });
});

describe('boost personnel', () => {
  const guildWide = { multiplier: 1.5, startsAt: new Date(inHours(-1)), endsAt: new Date(inHours(1)), userId: null };
  const birthday = { multiplier: 2, startsAt: new Date(inHours(-1)), endsAt: new Date(inHours(23)), userId: 'alice' };

  test('le boost d\'un membre ne vaut que pour lui', () => {
    expect(memberXpBoostMultiplier([guildWide, birthday], 'alice', now)).toBe(2);
    expect(memberXpBoostMultiplier([guildWide, birthday], 'bob', now)).toBe(1.5);
  });

  test('boost du serveur et boost personnel ne se cumulent pas : le plus fort l\'emporte', () => {
    expect(memberXpBoostMultiplier([{ ...guildWide, multiplier: 3 }, birthday], 'alice', now)).toBe(3);
  });

  test('le multiplicateur du serveur ignore les boosts personnels', () => {
    expect(activeXpBoostMultiplier([guildWide, birthday], now)).toBe(1.5);
  });
});
