import { describe, expect, test } from 'bun:test';
import { announceStatus, describeOutcome, describeRun } from './announceAdmin';

describe('console d’annonce', () => {
  test('statuts connus et inconnus', () => {
    expect(announceStatus('SENT')).toEqual({ label: 'Envoyée', tone: 'success' });
    expect(announceStatus('FAILED').tone).toBe('danger');
    expect(announceStatus('???')).toEqual({ label: '???', tone: 'neutral' });
  });
  test('résultat avec raison', () => {
    expect(describeOutcome({ guildId: '1', status: 'SKIPPED', reason: 'Parcours petit serveur' })).toBe('Écartée : Parcours petit serveur');
    expect(describeOutcome({ guildId: '1', status: 'SENT' })).toBe('Envoyée');
  });
  test('passage du cron hors fenêtre ou en cours', () => {
    expect(describeRun({ due: false, processed: 0, sent: 0, failed: 0, skipped: 0, remaining: 3 })).toContain('Hors fenêtre');
    expect(describeRun({ due: true, processed: 5, sent: 3, failed: 1, skipped: 1, remaining: 0 })).toContain('3 envoyé(s)');
  });
});
