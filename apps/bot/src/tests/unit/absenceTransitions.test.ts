import { describe, expect, test } from 'bun:test';
import { absenceTransitionEvent } from '../../services/staff/absenceTransitions';

describe('changements de statut d\'une absence vus par les workflows', () => {
  test('une absence en attente qui est validée part comme « validée »', () => {
    expect(absenceTransitionEvent('PENDING', 'APPROVED')).toBe('approved');
    expect(absenceTransitionEvent('PENDING', 'ACKNOWLEDGED')).toBe('approved');
  });

  test('une absence déclarée sans validation demandée part dès sa création', () => {
    expect(absenceTransitionEvent(null, 'ACKNOWLEDGED')).toBe('approved');
    expect(absenceTransitionEvent(null, 'PENDING')).toBeNull();
  });

  test('une absence validée qui est close ou annulée part comme « terminée »', () => {
    for (const previous of ['APPROVED', 'ACKNOWLEDGED'] as const) {
      expect(absenceTransitionEvent(previous, 'ENDED')).toBe('ended');
      expect(absenceTransitionEvent(previous, 'CANCELED')).toBe('ended');
    }
  });

  test('une absence jamais validée ne termine rien, et rien ne repart deux fois', () => {
    expect(absenceTransitionEvent('PENDING', 'CANCELED')).toBeNull();
    expect(absenceTransitionEvent('PENDING', 'REJECTED')).toBeNull();
    expect(absenceTransitionEvent('APPROVED', 'APPROVED')).toBeNull();
    expect(absenceTransitionEvent('APPROVED', 'ACKNOWLEDGED')).toBeNull();
    expect(absenceTransitionEvent('ENDED', 'CANCELED')).toBeNull();
  });
});
