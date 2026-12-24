import { describe, expect, test } from 'bun:test';
import { NEW_SHIP } from '../../services/features/archipelago/archipelagoShip.js';
import { simulateArchipelago } from '../../services/features/archipelago/archipelagoSim.js';

describe('équilibrage', () => {
  test('une petite mer occupe cinq explorateurs deux à trois semaines et rapporte de quoi améliorer le bateau', () => {
    for (const seed of [1, 2]) {
      const report = simulateArchipelago({ size: 'SMALL', sailors: 5, seed, attendance: 0.6, style: 'EXPLORER' });
      expect(report.percent).toBe(100);
      expect(report.days).toBeGreaterThanOrEqual(12);
      expect(report.days).toBeLessThanOrEqual(24);
      expect(report.doubloonsPerDay).toBeGreaterThan(20);
      expect(report.doubloonsPerDay).toBeLessThan(120);
      expect(report.town).toBeGreaterThanOrEqual(1);
    }
  });

  test('un bateau au maximum accélère l exploration sans la vider de son sens', () => {
    const ship = { ...NEW_SHIP, hold: 3, pantry: 3, hull: 3, cannon: 3 };
    const report = simulateArchipelago({ size: 'SMALL', sailors: 5, seed: 1, attendance: 0.6, style: 'EXPLORER', ship });
    expect(report.days).toBeGreaterThanOrEqual(8);
    expect(report.doubloonsPerDay).toBeLessThan(160);
  });
});
