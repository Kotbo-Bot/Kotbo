import { describe, expect, test } from 'bun:test';
import { formatSanctionMinutes, renderSpamPublicMessage, sanctionLabel } from '../../services/moderation/spam/publicMessage.js';

const vars = { user: '<@1>', sanction: 'exclusion', raison: 'doublons', duree: '1 h' };

describe('message public anti-spam', () => {
  test('remplace les variables connues et laisse les inconnues', () => {
    expect(renderSpamPublicMessage('{user} : {sanction} ({raison}, {duree}) {autre}', vars, 'fr')).toBe(
      '<@1> : exclusion (doublons, 1 h) {autre}'
    );
  });

  test('texte par défaut en vouvoiement quand le modèle est vide', () => {
    const text = renderSpamPublicMessage('  ', vars, 'fr');
    expect(text).toContain('<@1>');
    expect(text).toContain('votre message');
    expect(text).toContain('exclusion');
  });

  test('durée par défaut formatée', () => {
    expect(formatSanctionMinutes(45, 'fr')).toBe('45 min');
    expect(formatSanctionMinutes(90, 'fr')).toBe('1 h 30 min');
    expect(formatSanctionMinutes(120, 'fr')).toBe('2 h');
    expect(sanctionLabel('TIMEOUT', 60, 'fr')).toContain('1 h');
    expect(sanctionLabel('BAN', 60, 'fr')).toBe('bannissement');
  });
});
