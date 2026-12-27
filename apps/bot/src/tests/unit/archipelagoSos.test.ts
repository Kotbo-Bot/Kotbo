import { describe, expect, test } from 'bun:test';
import { SOS_COOLDOWN_MS, SOS_SUPPLIES, actionRefusal, availableActions, createProgress, createSailor, resolveAction, supplyCastaway, type Sailor } from '../../services/features/archipelago/archipelagoEngine.js';
import { generateSea, neighbors } from '../../services/features/archipelago/archipelagoMap.js';
import { SeededRng } from '../../utils/seededRng.js';

const NOW = Date.UTC(2026, 11, 23, 12);
const sea = generateSea(11, 'SMALL');
const context = (now = NOW) => ({ now, dayKey: '2026-12-23', rng: new SeededRng(1), sailorId: 'me' });
const sailor = (over: Partial<Sailor> = {}): Sailor => ({ ...createSailor(sea, NOW), ...over });
const near = neighbors(sea.start)[0]!;
const far = neighbors(near)[0]!;
const withCastaway = (position: string) => ({ ...createProgress(sea), castaways: new Map([['lea', position]]) });

describe('appel à l aide', () => {
  test('se lance sans vivre, une fois par jour', () => {
    const refusal = (over: Partial<Sailor>, now = NOW) => actionRefusal(sea, createProgress(sea), sailor({ suppliesAt: now, ...over }), { kind: 'SOS' }, context(now));
    expect(refusal({ supplies: 1 })).toBe('NO_SOS');
    expect(refusal({ supplies: 0 })).toBeNull();
    const { sailor: calling } = resolveAction(sea, createProgress(sea), sailor({ supplies: 0 }), { kind: 'SOS' }, context());
    expect([calling.sosOpen, calling.sosAt]).toEqual([true, NOW]);
    expect(refusal({ supplies: 0, sosAt: NOW }, NOW + SOS_COOLDOWN_MS - 1)).toBe('NO_SOS');
    expect(refusal({ supplies: 0, sosAt: NOW }, NOW + SOS_COOLDOWN_MS)).toBeNull();
  });

  test('s éteint quand le marin repart', () => {
    const { sailor: gone } = resolveAction(sea, createProgress(sea), sailor({ sosOpen: true, sosAt: NOW }), { kind: 'MOVE', direction: 0 }, context());
    expect(gone.sosOpen).toBe(false);
    expect(gone.sosAt).toBe(NOW);
  });
});

describe('secours', () => {
  test('possible sur la même case ou juste à côté, pas plus loin', () => {
    const offered = (position: string) => availableActions(sea, withCastaway(position), sailor(), context()).some((action) => action.kind === 'RESCUE');
    expect([offered(sea.start), offered(near), offered(far)]).toEqual([true, true, false]);
    expect(actionRefusal(sea, withCastaway(near), sailor({ supplies: 0 }), { kind: 'RESCUE' }, context())).toBe('NO_SUPPLIES');
  });

  test('coûte un vivre, rapporte de la renommée et désigne le marin secouru', () => {
    const { sailor: rescuer, outcome } = resolveAction(sea, withCastaway(near), sailor(), { kind: 'RESCUE' }, context());
    expect(rescuer.supplies).toBe(sailor().supplies - 1);
    expect(rescuer.renown).toBeGreaterThan(0);
    expect(outcome.rescued).toBe('lea');
  });

  test('le marin secouru reçoit plus que ce qu il en a coûté, en plus des vivres revenus entre-temps', () => {
    const saved = supplyCastaway(sailor({ supplies: 0, sosAt: NOW, sosOpen: true }), NOW);
    expect(saved.supplies).toBe(SOS_SUPPLIES);
    expect(SOS_SUPPLIES).toBeGreaterThan(1);
    expect(saved.sosOpen).toBe(false);
    expect(supplyCastaway(sailor({ supplies: 0, sosAt: NOW, sosOpen: true }), NOW + 2 * 3_600_000).supplies).toBe(SOS_SUPPLIES + 1);
  });
});
