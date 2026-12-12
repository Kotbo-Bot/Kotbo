import { describe, expect, test } from 'bun:test';
import { cardState, declineReason } from '../../services/billing/paymentAlertService.js';
import { paymentGraceEnd } from '../../services/billing/entitlingStatuses.js';

describe('alertes de paiement', () => {
  test('le délai de grâce dure trois jours pleins', () => {
    expect(paymentGraceEnd(new Date('2026-12-04T10:00:00Z')).toISOString()).toBe('2026-12-07T10:00:00.000Z');
  });

  test("une carte vaut jusqu'à la fin de son mois, et s'annonce 30 jours avant", () => {
    const card = { expMonth: 12, expYear: 2026 };
    expect(cardState(card, new Date('2026-11-30T00:00:00Z'))).toBeNull();
    expect(cardState(card, new Date('2026-12-31T23:00:00Z'))).toBe('expiring');
    expect(cardState(card, new Date('2027-01-01T00:00:00Z'))).toBe('expired');
  });

  test('le motif de refus Stripe est ramené à quatre cas lisibles', () => {
    expect(declineReason('insufficient_funds')).toBe('insufficient_funds');
    expect(declineReason('expired_card')).toBe('expired_card');
    expect(declineReason('authentication_required')).toBe('authentication');
    expect(declineReason('do_not_honor')).toBe('declined');
    expect(declineReason(undefined)).toBe('declined');
  });
});
