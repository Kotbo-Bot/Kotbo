import { describe, expect, test } from 'bun:test';
import { createEvidenceShare, evidenceShareQuery } from '../../services/moderation/evidenceShare.js';

// La CI n'a aucun secret de signature dans son environnement.
process.env.TRANSCRIPT_SIGNING_SECRET ||= 'test-signing-secret';

describe('lien de partage d’une preuve', () => {
  test('n’ouvre que le fichier pour lequel il a été signé, tant qu’il n’a pas expiré', () => {
    const share = createEvidenceShare('fichier-a');
    expect(evidenceShareQuery('fichier-a', share)).toStartWith('expires=');
    expect(evidenceShareQuery('fichier-b', share)).toBeNull();
    expect(evidenceShareQuery('fichier-a', `1.${share.split('.')[1]}`)).toBeNull();
    expect(evidenceShareQuery('fichier-a', 'n’importe quoi')).toBeNull();
    expect(evidenceShareQuery('fichier-a', undefined)).toBeNull();
  });
});
