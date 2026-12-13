import { describe, expect, test } from 'bun:test';
import { customEventBlocker, isCustomEventReminderDue, readCustomEventSettings } from '@kotbo/shared';

const now = new Date('2026-12-11T12:00:00Z');
const inMinutes = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

describe('readCustomEventSettings', () => {
  test('sans réglage : ni limite, ni rappel', () => {
    for (const config of [null, undefined, {}, { maxEntries: 'x', reminderMinutes: 7 }]) {
      expect(readCustomEventSettings(config)).toEqual({ maxEntries: 0, reminderMinutes: 0, teamSize: 1 });
    }
  });

  test('borne les places et garde un délai proposé', () => {
    expect(readCustomEventSettings({ maxEntries: 99999, reminderMinutes: 60 })).toEqual({ maxEntries: 1000, reminderMinutes: 60, teamSize: 1 });
    expect(readCustomEventSettings({ maxEntries: -3 }).maxEntries).toBe(0);
  });
});

test('taille des équipes bornée entre 1 et 10', () => {
  expect([0, 3, 99].map((teamSize) => readCustomEventSettings({ teamSize }).teamSize)).toEqual([1, 3, 10]);
});

describe('customEventBlocker', () => {
  test('la dernière place passe, la suivante est refusée', () => {
    const event = { status: 'PUBLISHED', config: { maxEntries: 2 } };
    expect(customEventBlocker(event, 1)).toBeNull();
    expect(customEventBlocker(event, 2)).toContain('complet');
  });

  test('sans limite, reste ouvert ; terminé, se ferme', () => {
    expect(customEventBlocker({ status: 'PUBLISHED', config: null }, 5000)).toBeNull();
    expect(customEventBlocker({ status: 'COMPLETED', config: null }, 0)).toContain('fermées');
  });
});

describe('isCustomEventReminderDue', () => {
  const config = { reminderMinutes: 30 };
  test('seulement entre le rappel et le début', () => {
    expect(isCustomEventReminderDue(config, inMinutes(31), now)).toBe(false);
    expect(isCustomEventReminderDue(config, inMinutes(30), now)).toBe(true);
    expect(isCustomEventReminderDue(config, inMinutes(0), now)).toBe(false);
  });

  test('jamais sans réglage ni date lisible', () => {
    expect(isCustomEventReminderDue({}, inMinutes(5), now)).toBe(false);
    expect(isCustomEventReminderDue(config, new Date('demain'), now)).toBe(false);
  });
});
