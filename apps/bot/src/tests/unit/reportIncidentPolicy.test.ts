import { describe, expect, test } from 'bun:test';
import { cleanReason, pickIncidentToMerge, planLegacyDecision, reporterAbuseVerdict } from '../../services/moderation/reportIncidentPolicy.js';

const now = new Date('2026-12-10T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600 * 1000);

describe('regroupement en incidents', () => {
  const open = [
    { id: 'old', status: 'OPEN', lastReportAt: hoursAgo(30) },
    { id: 'recent', status: 'OPEN', lastReportAt: hoursAgo(2) },
    { id: 'done', status: 'REFUSED', lastReportAt: hoursAgo(1) },
  ];

  test('OFF ouvre toujours un nouvel incident', () => {
    expect(pickIncidentToMerge('OFF', 24, open, now)).toBeNull();
  });

  test('TARGET rejoint l’incident ouvert le plus récent, jamais un incident traité', () => {
    expect(pickIncidentToMerge('TARGET', 24, open, now)?.id).toBe('recent');
    expect(pickIncidentToMerge('TARGET', 24, [open[2]!], now)).toBeNull();
  });

  test('WINDOW ne rejoint que dans la fenêtre', () => {
    expect(pickIncidentToMerge('WINDOW', 24, open, now)?.id).toBe('recent');
    expect(pickIncidentToMerge('WINDOW', 1, open, now)).toBeNull();
    expect(pickIncidentToMerge('WINDOW', 48, [open[0]!], now)?.id).toBe('old');
  });

  test('aucun incident : null', () => {
    expect(pickIncidentToMerge('TARGET', 24, [], now)).toBeNull();
  });
});

describe('mauvais signalants', () => {
  test('rien sous le seuil ou protection coupée', () => {
    expect(reporterAbuseVerdict('BLOCK', 3, 2).act).toBe(false);
    expect(reporterAbuseVerdict('OFF', 3, 3).act).toBe(false);
  });

  test('agit au seuil puis à chaque multiple, pas entre les deux', () => {
    expect(reporterAbuseVerdict('WARN', 3, 3)).toEqual({ act: true, block: false, sanction: 'WARN' });
    expect(reporterAbuseVerdict('WARN', 3, 4).act).toBe(false);
    expect(reporterAbuseVerdict('WARN', 3, 6).act).toBe(true);
  });

  test('chaque mode donne son effet', () => {
    expect(reporterAbuseVerdict('FLAG', 2, 2)).toEqual({ act: true, block: false, sanction: null });
    expect(reporterAbuseVerdict('BLOCK', 2, 2)).toEqual({ act: true, block: true, sanction: null });
    expect(reporterAbuseVerdict('TIMEOUT', 2, 2).sanction).toBe('TIMEOUT');
  });

  test('un seuil invalide vaut 1', () => {
    expect(reporterAbuseVerdict('FLAG', 0, 1).act).toBe(true);
  });
});

test('la raison est resserrée et bornée', () => {
  expect(cleanReason('  a \n\n b  ')).toBe('a b');
  expect(cleanReason('x'.repeat(2000)).length).toBe(1000);
});

describe('ancien bouton par signalement', () => {
  test('un signalement d’incident règle l’incident entier', () => {
    expect(planLegacyDecision({ status: 'PENDING', incidentId: 'i1' }, true)).toEqual({ kind: 'INCIDENT', outcome: 'ACCEPTED' });
    expect(planLegacyDecision({ status: 'PENDING', incidentId: 'i1' }, false)).toEqual({ kind: 'INCIDENT', outcome: 'REFUSED' });
  });

  test('déjà traité (second clic, ou incident réglé par le nouveau bouton) : rien', () => {
    expect(planLegacyDecision({ status: 'RESOLVED', incidentId: 'i1' }, true)).toEqual({ kind: 'SKIP' });
    expect(planLegacyDecision({ status: 'DISMISSED', incidentId: 'i1' }, false)).toEqual({ kind: 'SKIP' });
    expect(planLegacyDecision({ status: 'DISMISSED', incidentId: null }, true)).toEqual({ kind: 'SKIP' });
  });

  test('sans incident : comportement d’avant, le signalement seul', () => {
    expect(planLegacyDecision({ status: 'PENDING', incidentId: null }, true)).toEqual({ kind: 'REPORT_ONLY' });
    expect(planLegacyDecision({ status: 'PENDING', incidentId: null }, false)).toEqual({ kind: 'REPORT_ONLY' });
  });
});
