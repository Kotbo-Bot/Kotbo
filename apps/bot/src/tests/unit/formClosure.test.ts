import { describe, expect, test } from 'bun:test';
import { decideFormClosure, formClosure, parseClosesAt } from '../../services/features/formClosure.js';
import { decideFormAvailability } from '../../services/staff/recruitmentFormAvailability.js';

const now = new Date('2026-12-11T12:00:00Z');
const past = new Date('2026-12-11T11:59:00Z');
const future = new Date('2026-12-12T12:00:00Z');
const open = { isActive: true, autoClosedReason: null, closesAt: null, maxSubmissions: null };

describe('formClosure', () => {
  test('sans limite, le formulaire reste ouvert', () => {
    expect(formClosure(open, 9999, now)).toBeNull();
  });

  test('ferme à la date, pas avant', () => {
    expect(formClosure({ ...open, closesAt: future }, 0, now)).toBeNull();
    expect(formClosure({ ...open, closesAt: now }, 0, now)).toBe('DATE');
  });

  test('ferme quand le nombre de réponses est atteint', () => {
    expect(formClosure({ ...open, maxSubmissions: 10 }, 9, now)).toBeNull();
    expect(formClosure({ ...open, maxSubmissions: 10 }, 10, now)).toBe('FULL');
  });
});

describe('decideFormClosure', () => {
  test('ferme avec la raison', () => {
    expect(decideFormClosure({ ...open, closesAt: past }, 0, now)).toEqual({ isActive: false, autoClosedReason: 'DATE' });
  });

  test('rouvre quand la limite est relevée ou repoussée', () => {
    expect(decideFormClosure({ ...open, isActive: false, autoClosedReason: 'FULL', maxSubmissions: 20 }, 10, now)).toEqual({ isActive: true, autoClosedReason: null });
    expect(decideFormClosure({ ...open, isActive: false, autoClosedReason: 'DATE', closesAt: future }, 0, now)).toEqual({ isActive: true, autoClosedReason: null });
  });

  test('ne rouvre ni une fermeture du staff, ni une fermeture du recrutement', () => {
    for (const autoClosedReason of [null, 'PENDING', 'ACCEPTED']) {
      expect(decideFormClosure({ ...open, isActive: false, autoClosedReason }, 0, now)).toEqual({ isActive: false, autoClosedReason });
    }
  });

  test('les plafonds de recrutement ne rouvrent pas un formulaire fermé par sa date', () => {
    const closed = { isActive: false, autoClosedReason: 'DATE' };
    expect(decideFormAvailability({ ...closed, pending: 0, accepted: 0, maxPending: 3, maxAccepted: null })).toEqual(closed);
  });
});

describe('parseClosesAt', () => {
  test('distingue inchangé, effacé, valide et invalide', () => {
    expect(parseClosesAt(undefined)).toBeUndefined();
    expect(parseClosesAt(null)).toBeNull();
    expect(parseClosesAt('')).toBeNull();
    expect(parseClosesAt(future.toISOString())).toEqual(future);
    expect(parseClosesAt('demain')).toBe('invalid');
    expect(parseClosesAt(42)).toBe('invalid');
  });
});
