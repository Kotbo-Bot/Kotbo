import { describe, test, expect } from 'bun:test';
import { countdown } from './countdown';

/**
 * Une échéance future se dit en temps relatif : « dans 12 minutes » se lit d'un coup
 * d'oeil, une date complète oblige à regarder l'heure. Sert au prochain drop et au
 * tirage d'une loterie.
 */
const now = new Date('2026-11-13T12:00:00Z');
const inMinutes = (minutes: number) => new Date(now.getTime() + minutes * 60 * 1000);

describe('compte à rebours d\'une échéance', () => {
  test('moins d\'une heure : en minutes, arrondies au-dessus', () => {
    expect(countdown(inMinutes(12), now, 'fr')).toBe('dans 12 minutes');
    expect(countdown(new Date(now.getTime() + 30 * 1000), now, 'fr')).toBe('dans 1 minute');
  });

  test('une heure ou plus : en heures', () => {
    expect(countdown(inMinutes(60), now, 'fr')).toBe('dans 1 heure');
    expect(countdown(inMinutes(150), now, 'fr')).toBe('dans 3 heures');
    expect(countdown(inMinutes(47 * 60), now, 'fr')).toBe('dans 47 heures');
  });

  test('deux jours ou plus : en jours', () => {
    expect(countdown(inMinutes(48 * 60), now, 'fr')).toBe('dans 2 jours');
    expect(countdown(inMinutes(10 * 24 * 60 + 13 * 60), now, 'fr')).toBe('dans 11 jours');
  });

  test('suit la langue de l\'interface', () => {
    expect(countdown(inMinutes(12), now, 'en')).toBe('in 12 minutes');
  });
});
