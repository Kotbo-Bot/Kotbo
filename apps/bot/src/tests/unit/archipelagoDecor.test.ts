import { describe, expect, test } from 'bun:test';
import { actionRefusal, createProgress, createSailor, resolveAction, type Sailor } from '../../services/features/archipelago/archipelagoEngine.js';
import { generateSea } from '../../services/features/archipelago/archipelagoMap.js';
import { DECORS, DECORS_BY_SLOT, DECOR_PRICES, DECOR_SLOTS, NEW_SHIP, type Decor } from '../../services/features/archipelago/archipelagoShip.js';
import { SeededRng } from '../../utils/seededRng.js';

const sea = generateSea(11, 'SMALL');
const context = () => ({ now: 0, dayKey: '2026-12-23', rng: new SeededRng(1), sailorId: 'me' });
const rich = (): Sailor => ({ ...createSailor(sea, 0), doubloons: 10_000 });
const wear = (from: Sailor, decor: Decor) => resolveAction(sea, createProgress(sea), from, { kind: 'DECOR', decor }, context());

describe('décorations du bateau', () => {
  test('un achat se paie une fois et se pose aussitôt', () => {
    const bought = wear(rich(), 'DRAGON');
    expect(bought.outcome.doubloons).toBe(-DECOR_PRICES.DRAGON);
    expect(bought.sailor.ship.decor.figurehead).toBe('DRAGON');
    const removed = wear(bought.sailor, 'DRAGON');
    expect(removed.outcome.doubloons).toBe(0);
    expect(removed.sailor.ship.decor.figurehead).toBeUndefined();
    expect(removed.sailor.ship.decors).toEqual(['DRAGON']);
    expect(wear(removed.sailor, 'DRAGON').sailor.ship.decor.figurehead).toBe('DRAGON');
  });

  test('une seule par emplacement, sans toucher aux autres', () => {
    const { sailor } = wear(wear(wear(rich(), 'STAR').sailor, 'DOLPHIN').sailor, 'UNICORN');
    expect(sailor.ship.decor).toEqual({ flag: 'STAR', figurehead: 'UNICORN' });
    expect(sailor.ship.decors).toEqual(['STAR', 'DOLPHIN', 'UNICORN']);
    expect(NEW_SHIP.decors).toEqual([]);
    expect(NEW_SHIP.decor).toEqual({});
  });

  test('trop chère, elle est refusée', () => {
    expect(actionRefusal(sea, createProgress(sea), { ...rich(), doubloons: DECOR_PRICES.PENNANT - 1 }, { kind: 'DECOR', decor: 'PENNANT' }, context())).toBe('TOO_POOR');
  });

  test('chaque emplacement va du moins cher au plus cher', () => {
    expect(new Set(DECORS).size).toBe(DECORS.length);
    for (const slot of DECOR_SLOTS) {
      const prices = DECORS_BY_SLOT[slot].map((decor) => DECOR_PRICES[decor]);
      expect(prices).toEqual([...prices].sort((a, b) => a - b));
    }
  });
});
