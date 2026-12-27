import { describe, expect, it } from 'bun:test';
import { closedUntil, formatSupportHours, outOfHoursNotice, outOfHoursRefusal, sanitizeSupportHours, slotsFromAvailability, supportStatus } from '../../services/features/ticketSupportHours.js';

const PARIS = 'Europe/Paris';
// Lundi 14 décembre 2026 : Paris est à UTC+1.
const at = (iso: string) => new Date(iso);
const week = [1, 2, 3, 4, 5].map((day) => ({ day, from: '09:00', to: '18:00' }));

describe('horaires du support', () => {
  it('ignore les créneaux invalides et les doublons', () => {
    expect(sanitizeSupportHours([{ day: 1, from: '25:00', to: '18:00' }, { day: 9, from: '09:00', to: '10:00' }, null])).toBeNull();
    expect(sanitizeSupportHours([{ day: 1, from: '09:00', to: '10:00' }, { day: 1, from: '09:00', to: '10:00' }]))
      .toEqual([{ day: 1, from: '09:00', to: '10:00' }]);
    expect(sanitizeSupportHours('lundi')).toBeNull();
  });

  it('ouvert dans le créneau, lu dans le fuseau du serveur', () => {
    expect(supportStatus(week, PARIS, at('2026-12-14T08:30:00Z'))).toEqual({ open: true });
    expect(supportStatus(week, PARIS, at('2026-12-14T07:30:00Z'))).toEqual({ open: false, nextOpening: at('2026-12-14T08:00:00Z') });
  });

  it('fermé le vendredi soir : réouverture le lundi', () => {
    expect(supportStatus(week, PARIS, at('2026-12-18T20:00:00Z'))).toEqual({ open: false, nextOpening: at('2026-12-21T08:00:00Z') });
  });

  it('un créneau qui passe minuit court encore le lendemain', () => {
    const night = [{ day: 1, from: '20:00', to: '02:00' }];
    expect(supportStatus(night, PARIS, at('2026-12-15T00:30:00Z'))).toEqual({ open: true });
    expect(supportStatus(night, PARIS, at('2026-12-15T01:30:00Z')).open).toBe(false);
  });

  it('00:00 à 00:00 couvre toute la journée', () => {
    expect(supportStatus([{ day: 1, from: '00:00', to: '00:00' }], PARIS, at('2026-12-14T22:30:00Z'))).toEqual({ open: true });
  });

  it('gère les journées coupées', () => {
    const split = [{ day: 1, from: '13:30', to: '18:00' }, { day: 1, from: '09:00', to: '12:00' }];
    expect(supportStatus(split, PARIS, at('2026-12-14T11:30:00Z'))).toEqual({ open: false, nextOpening: at('2026-12-14T12:30:00Z') });
    expect(supportStatus(split, PARIS, at('2026-12-14T13:00:00Z'))).toEqual({ open: true });
    const lines = formatSupportHours({ ticketSupportHours: split, timezone: PARIS }, 'fr', at('2026-12-14T07:00:00Z'))!.split('\n').slice(1);
    expect(lines).toHaveLength(1);
    expect(lines[0].match(/<t:/g)).toHaveLength(4);
  });

  it('remplit les horaires depuis les disponibilités du staff, fusionnées', () => {
    // Lundi 08h et 09h UTC (deux membres), puis 13h : Paris est à UTC+1.
    expect(slotsFromAvailability([[8, 13], [9, 8]], PARIS, at('2026-12-14T12:00:00Z')))
      .toEqual([{ day: 1, from: '09:00', to: '11:00' }, { day: 1, from: '14:00', to: '15:00' }]);
    // Dimanche 23h UTC : lundi à Paris.
    expect(slotsFromAvailability([[167]], PARIS, at('2026-12-14T12:00:00Z'))).toEqual([{ day: 1, from: '00:00', to: '01:00' }]);
    expect(slotsFromAvailability([], PARIS)).toEqual([]);
  });

  it('sans horaires, jamais fermé ni affiché', () => {
    expect(closedUntil({ ticketSupportHours: null, timezone: PARIS })).toBeNull();
    expect(formatSupportHours({ ticketSupportHours: [], timezone: PARIS }, 'fr')).toBeNull();
  });

  it('ne refuse que si le serveur a choisi de bloquer', () => {
    const config = { ticketSupportHours: week, timezone: PARIS };
    const night = at('2026-12-14T22:00:00Z');
    expect(outOfHoursRefusal({ ...config, ticketOutOfHoursMode: 'NOTICE' }, 'fr', night)).toBeNull();
    expect(outOfHoursRefusal({ ...config, ticketOutOfHoursMode: 'BLOCK' }, 'fr', night)).toContain('<t:');
    expect(outOfHoursRefusal({ ...config, ticketOutOfHoursMode: 'BLOCK' }, 'fr', at('2026-12-14T10:00:00Z'))).toBeNull();
  });

  it('affiche chaque jour ouvert, lundi d\'abord, en horodatages Discord', () => {
    const text = formatSupportHours({ ticketSupportHours: [...week].reverse(), timezone: PARIS }, 'fr', at('2026-12-14T07:00:00Z'))!;
    const lines = text.split('\n').slice(1);
    expect(lines).toHaveLength(5);
    expect(lines[0]).toStartWith('**Lundi** : <t:');
    expect(lines[4]).toStartWith('**Vendredi** : <t:');
  });

  it('utilise le message du serveur, {next} et {relative} remplacés', () => {
    const night = at('2026-12-14T22:00:00Z');
    const config = { ticketSupportHours: week, timezone: PARIS, ticketOutOfHoursMessage: '  Fermé, retour {next} ({relative}).  ' };
    const notice = outOfHoursNotice(config, 'fr', night)!;
    expect(notice).toStartWith('Fermé, retour <t:');
    expect(notice).not.toContain('{next}');
    expect(outOfHoursRefusal({ ...config, ticketOutOfHoursMode: 'BLOCK' }, 'fr', night)).toStartWith('Fermé, retour <t:');
    // Message vide : le texte par défaut du bot reprend la main.
    expect(outOfHoursNotice({ ...config, ticketOutOfHoursMessage: '   ' }, 'fr', night)).not.toStartWith('Fermé');
    // Ouvert : aucun message, même personnalisé.
    expect(outOfHoursNotice(config, 'fr', at('2026-12-14T10:00:00Z'))).toBeNull();
  });
});
