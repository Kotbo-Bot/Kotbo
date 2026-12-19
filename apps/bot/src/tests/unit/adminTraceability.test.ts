import { describe, expect, test } from 'bun:test';
import { mergeTimeline } from '../../services/analytics/guildTimeline.js';
import { errorFingerprint, errorStatus } from '../../services/system/errorResolutionService.js';
import { captureError, drainErrors } from '../../utils/errorCapture.js';
import { errorContext, resolveEventUserId } from '../../utils/errorContext.js';

describe('traçabilité admin', () => {
  test('une erreur porte le serveur et la personne de l’événement en cours, même après un await', async () => {
    drainErrors();
    await errorContext.run({ guildId: 'g1', userId: 'u1' }, async () => {
      await Promise.resolve();
      captureError('X', 'boom');
    });
    captureError('X', 'hors contexte');
    expect(drainErrors().map((row) => [row.guildId, row.userId])).toEqual([['g1', 'u1'], [null, null]]);
  });

  test('l’auteur est lu sur une interaction comme sur un message', () => {
    expect(resolveEventUserId([{ user: { id: '1' } }])).toBe('1');
    expect(resolveEventUserId([{ emoji: {} }, { author: { id: '2' } }])).toBe('2');
    expect(resolveEventUserId(['texte', null])).toBeNull();
  });

  test('une erreur corrigée qui revient est signalée', () => {
    const fixed = new Date('2026-12-19T00:00:00Z');
    expect(errorStatus(new Date('2026-12-18T00:00:00Z'), fixed)).toBe('resolved');
    expect(errorStatus(new Date('2026-12-20T00:00:00Z'), fixed)).toBe('regressed');
    expect(errorStatus(fixed, null)).toBe('open');
    expect(errorFingerprint({ message: 'a', source: null })).not.toBe(errorFingerprint({ message: 'a', source: 'b' }));
  });

  test('la chronologie mêle les sources par date', () => {
    const entry = (id: string, day: number) => ({ id, kind: 'admin' as const, at: new Date(Date.UTC(2026, 0, day)), title: id, detail: '', failed: false });
    expect(mergeTimeline([entry('a', 1), entry('c', 3)], [entry('b', 2)]).map((row) => row.id)).toEqual(['c', 'b', 'a']);
  });
});
