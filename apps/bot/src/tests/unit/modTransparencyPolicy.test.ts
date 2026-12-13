import { describe, expect, test } from 'bun:test';
import { classifySanctionSource, matchesModlogFilters, publicReason } from '../../services/moderation/modTransparencyPolicy.js';

const BOT = '1';

describe('source d’une sanction', () => {
  test('un humain = manuelle', () => {
    expect(classifySanctionSource('2', BOT, '[AutoMod] x')).toBe('MANUAL');
  });

  test('le bot se lit à la raison', () => {
    expect(classifySanctionSource(BOT, BOT, '[Anti-spam] Score 90/100')).toBe('ANTISPAM');
    expect(classifySanctionSource(BOT, BOT, '[AutoMod] Ghost Ping détecté')).toBe('AUTOMOD');
    expect(classifySanctionSource(BOT, BOT, 'Kotbo Honeypot: Sent a message')).toBe('ANTISCAM');
    expect(classifySanctionSource(BOT, BOT, '[AegisAI] Propos toxiques')).toBe('AI');
    expect(classifySanctionSource(BOT, BOT, 'Compte Discord de moins de 7 jours (protection anti-raid)')).toBe('ANTIRAID');
    expect(classifySanctionSource(BOT, BOT, 'autre chose')).toBe('OTHER');
  });
});

describe('raison publique', () => {
  test('jamais pour une sanction automatique', () => {
    expect(publicReason('AUTOMOD', 'extrait du message')).toBeNull();
  });

  test('sans liens ni mentions, bornée', () => {
    expect(publicReason('MANUAL', 'Insultes <@123456789012345678> https://preuve.png @everyone')).toBe('Insultes');
    expect(publicReason('MANUAL', 'a'.repeat(300))?.length).toBe(200);
    expect(publicReason('MANUAL', 'https://x.y')).toBeNull();
  });
});

test('filtres du modlog : liste vide = tout', () => {
  expect(matchesModlogFilters([], [], 'BAN', 'MANUAL')).toBe(true);
  expect(matchesModlogFilters(['WARN'], [], 'BAN', 'MANUAL')).toBe(false);
  expect(matchesModlogFilters([], ['AUTOMOD'], 'BAN', 'MANUAL')).toBe(false);
  expect(matchesModlogFilters(['BAN'], ['MANUAL'], 'BAN', 'MANUAL')).toBe(true);
});
