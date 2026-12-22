import { describe, expect, test } from 'bun:test';
import { buildModerationMarkers, hasModeratorNote } from '../../services/moderation/memberModerationMarkers.js';

const A = '111111111111111111';
const B = '222222222222222222';
const C = '333333333333333333';

describe('buildModerationMarkers', () => {
  test('un membre sans sanction ni note n\'a pas de repère', () => {
    const markers = buildModerationMarkers({ active: [], recentWarns: [], notedUserIds: [] });
    expect(markers.size).toBe(0);
  });

  test('réunit sanctions en cours, avertissements récents et note par membre', () => {
    const markers = buildModerationMarkers({
      active: [{ userId: A, count: 1 }],
      recentWarns: [{ userId: A, count: 2 }, { userId: B, count: 1 }],
      notedUserIds: [C, A],
    });
    expect(markers.get(A)).toEqual({ activeSanctions: 1, recentWarns: 2, hasNote: true });
    expect(markers.get(B)).toEqual({ activeSanctions: 0, recentWarns: 1, hasNote: false });
    expect(markers.get(C)).toEqual({ activeSanctions: 0, recentWarns: 0, hasNote: true });
  });

  test('un compte à zéro ne crée pas de repère', () => {
    const markers = buildModerationMarkers({ active: [{ userId: A, count: 0 }], recentWarns: [], notedUserIds: [] });
    expect(markers.has(A)).toBe(false);
  });
});

describe('hasModeratorNote', () => {
  test('une note vide ou faite d\'espaces ne compte pas', () => {
    expect(hasModeratorNote(null)).toBe(false);
    expect(hasModeratorNote('')).toBe(false);
    expect(hasModeratorNote('  \n ')).toBe(false);
    expect(hasModeratorNote('À surveiller')).toBe(true);
  });
});
