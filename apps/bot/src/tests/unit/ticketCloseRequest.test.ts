import { describe, expect, it } from 'bun:test';
import {
  clampCloseRequestHours,
  closeRequestIsDue,
  inactivityCloseIsDue,
  isTicketPaused,
  notPausedWhere,
  PAUSE_DURATIONS,
} from '../../services/features/ticketCloseRequestService.js';

const NOW = new Date('2026-12-14T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

describe('pause d\'un ticket', () => {
  it('une pause sans échéance tient tant qu\'on ne la lève pas', () => {
    expect(isTicketPaused({ paused: true, pausedUntil: null }, NOW)).toBe(true);
  });

  it('une pause à échéance cesse une fois la date passée', () => {
    expect(isTicketPaused({ paused: true, pausedUntil: hoursAgo(1) }, NOW)).toBe(false);
    expect(isTicketPaused({ paused: true, pausedUntil: new Date(NOW.getTime() + 60_000) }, NOW)).toBe(true);
  });

  it('un ticket non suspendu n\'est jamais en pause', () => {
    expect(isTicketPaused({ paused: false, pausedUntil: new Date(NOW.getTime() + 60_000) }, NOW)).toBe(false);
  });

  it('le filtre Prisma retient les tickets libres ou à pause échue', () => {
    expect(notPausedWhere(NOW)).toEqual({ OR: [{ paused: false }, { pausedUntil: { lt: NOW } }] });
  });

  it('« indefinite » est la seule durée sans échéance', () => {
    expect(Object.entries(PAUSE_DURATIONS).filter(([, ms]) => ms === null).map(([k]) => k)).toEqual(['indefinite']);
  });
});

describe('demande de fermeture', () => {
  const base = { status: 'OPEN' as const, paused: false, pausedUntil: null };

  it('borne le délai entre 1 et 168 heures', () => {
    expect(clampCloseRequestHours(0)).toBeNull();
    expect(clampCloseRequestHours('abc')).toBeNull();
    expect(clampCloseRequestHours(500)).toBe(168);
    expect(clampCloseRequestHours(24.9)).toBe(24);
  });

  it('n\'est échue qu\'avec un délai écoulé', () => {
    expect(closeRequestIsDue({ ...base, closeRequestedAt: hoursAgo(25), closeRequestAutoHours: 24 }, NOW)).toBe(true);
    expect(closeRequestIsDue({ ...base, closeRequestedAt: hoursAgo(23), closeRequestAutoHours: 24 }, NOW)).toBe(false);
  });

  it('sans délai ou sans demande, rien ne se ferme', () => {
    expect(closeRequestIsDue({ ...base, closeRequestedAt: hoursAgo(500), closeRequestAutoHours: null }, NOW)).toBe(false);
    expect(closeRequestIsDue({ ...base, closeRequestedAt: null, closeRequestAutoHours: 24 }, NOW)).toBe(false);
  });

  it('une pause suspend la fermeture d\'office', () => {
    expect(closeRequestIsDue({ ...base, paused: true, closeRequestedAt: hoursAgo(48), closeRequestAutoHours: 24 }, NOW)).toBe(false);
  });

  it('un ticket déjà fermé n\'est pas refermé', () => {
    expect(closeRequestIsDue({ ...base, status: 'CLOSED', closeRequestedAt: hoursAgo(48), closeRequestAutoHours: 24 }, NOW)).toBe(false);
  });
});

describe('fermeture sur inactivité', () => {
  const relance = { status: 'OPEN' as const, inactivityAlertSent: true, inactivityAlertAt: hoursAgo(25), lastMemberMessageAt: null, paused: false, pausedUntil: null };

  it('ferme une fois le délai écoulé sans un mot de l\'auteur', () => {
    expect(inactivityCloseIsDue(relance, 24, NOW)).toBe(true);
    expect(inactivityCloseIsDue(relance, 48, NOW)).toBe(false);
  });

  it('une réponse de l\'auteur après la relance annule', () => {
    expect(inactivityCloseIsDue({ ...relance, lastMemberMessageAt: hoursAgo(2) }, 24, NOW)).toBe(false);
    expect(inactivityCloseIsDue({ ...relance, lastMemberMessageAt: hoursAgo(30) }, 24, NOW)).toBe(true);
  });

  it('ni sans relance datée, ni en pause, ni déjà fermé', () => {
    expect(inactivityCloseIsDue({ ...relance, inactivityAlertAt: null }, 24, NOW)).toBe(false);
    expect(inactivityCloseIsDue({ ...relance, paused: true }, 24, NOW)).toBe(false);
    expect(inactivityCloseIsDue({ ...relance, status: 'CLOSED' }, 24, NOW)).toBe(false);
  });
});
