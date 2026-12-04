import { describe, expect, test } from 'bun:test';
import {
  adventDayFor,
  adventRewardFor,
  dashboardSeasonFor,
  easterSunday,
  eggHuntWindow,
  nextEggAt,
  normalizeAdventConfig,
  normalizeEggHuntConfig,
} from '@kotbo/shared';

describe('Pâques', () => {
  test('dates connues', () => {
    expect(easterSunday(2026)).toEqual({ month: 4, day: 5 });
    expect(easterSunday(2027)).toEqual({ month: 3, day: 28 });
    expect(easterSunday(2024)).toEqual({ month: 3, day: 31 });
  });
});

describe('calendrier de l\'avent', () => {
  const config = normalizeAdventConfig({ startDate: '2026-12-01', days: 24, dailyAmount: 10, finalAmount: 100 });

  test('case du jour dans le fuseau du serveur', () => {
    // 30 novembre 23 h 30 UTC = 1er décembre 0 h 30 à Paris.
    const now = new Date('2026-11-30T23:30:00Z');
    expect(adventDayFor(config, now, 'Europe/Paris')).toEqual({ state: 'open', day: 1 });
    expect(adventDayFor(config, now, 'UTC')).toEqual({ state: 'before', daysLeft: 1 });
  });

  test('après la dernière case', () => {
    expect(adventDayFor(config, new Date('2026-12-25T12:00:00Z'), 'UTC')).toEqual({ state: 'after' });
    expect(adventDayFor(config, new Date('2026-12-24T12:00:00Z'), 'UTC')).toEqual({ state: 'open', day: 24 });
  });

  test('la dernière case rapporte le gros lot', () => {
    expect(adventRewardFor(config, 23)).toBe(10);
    expect(adventRewardFor(config, 24)).toBe(100);
  });

  test('normalisation : bornes, date invalide, rôle invalide', () => {
    const cfg = normalizeAdventConfig({ startDate: '2026-02-31', days: 99, dailyAmount: -5, completionRoleId: 'abc', messages: ['  a ', 3] }, new Date('2026-06-01T00:00:00Z'));
    expect(cfg.startDate).toBe('2026-12-01');
    expect(cfg.days).toBe(31);
    expect(cfg.dailyAmount).toBe(0);
    expect(cfg.completionRoleId).toBeNull();
    expect(cfg.messages).toEqual(['a', '']);
  });
});

describe('chasse aux œufs', () => {
  test('fin avant le début : ramenée à un jour', () => {
    const cfg = normalizeEggHuntConfig({ startAt: '2027-03-26T00:00:00Z', endAt: '2027-03-20T00:00:00Z' });
    expect(cfg.endAt).toBe('2027-03-27T00:00:00.000Z');
  });

  test('salons : doublons et identifiants invalides retirés', () => {
    const cfg = normalizeEggHuntConfig({ channelIds: ['123456789012345678', '123456789012345678', 'x'] });
    expect(cfg.channelIds).toEqual(['123456789012345678']);
  });

  test('fenêtre', () => {
    const cfg = { startAt: '2027-03-26T00:00:00Z', endAt: '2027-03-29T00:00:00Z' };
    expect(eggHuntWindow(cfg, new Date('2027-03-25T00:00:00Z'))).toBe('before');
    expect(eggHuntWindow(cfg, new Date('2027-03-27T00:00:00Z'))).toBe('open');
    expect(eggHuntWindow(cfg, new Date('2027-03-29T00:00:00Z'))).toBe('after');
  });

  test('œuf suivant : premier au début, puis entre 0,5 et 1,5 intervalle, stable', () => {
    const cfg = { startAt: '2027-03-26T00:00:00Z', eggsPerDay: 24 };
    expect(nextEggAt(cfg, null).toISOString()).toBe('2027-03-26T00:00:00.000Z');
    const last = { id: 'clx123', createdAt: new Date('2027-03-26T10:00:00Z') };
    const next = nextEggAt(cfg, last).getTime() - last.createdAt.getTime();
    expect(next).toBeGreaterThanOrEqual(30 * 60_000);
    expect(next).toBeLessThan(90 * 60_000);
    expect(nextEggAt(cfg, last).getTime()).toBe(nextEggAt(cfg, last).getTime());
  });
});

describe('habillage du dashboard', () => {
  test('saisons', () => {
    expect(dashboardSeasonFor(new Date('2026-12-04T12:00:00Z'))).toBe('winter');
    expect(dashboardSeasonFor(new Date('2027-01-07T12:00:00Z'))).toBeNull();
    expect(dashboardSeasonFor(new Date('2026-10-31T12:00:00Z'))).toBe('halloween');
    expect(dashboardSeasonFor(new Date('2027-03-28T12:00:00Z'))).toBe('easter');
    expect(dashboardSeasonFor(new Date('2027-03-30T12:00:00Z'))).toBeNull();
  });
});
