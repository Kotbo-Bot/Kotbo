import { describe, expect, test } from 'bun:test';
import { assertEventDates, buildEventUpdate, mergeEventConfig } from '../../services/features/customEventUpdate.js';

const soiree = {
  type: 'CUSTOM' as const,
  triggerType: 'SCHEDULED',
  triggerValue: '2099-12-20T18:00:00.000Z',
  config: { sendEmbed: true, endTime: '2099-12-20T20:00:00.000Z', location: 'Vocal' },
};
const message = (run: () => unknown) => {
  try { run(); } catch (error) { return (error as Error).message; }
  return null;
};

describe('mergeEventConfig', () => {
  test('ne touche qu\'aux réglages fournis et ignore les autres champs', () => {
    const changes = { location: 'Scène', maxEntries: 0, title: 'ignoré' };
    expect(mergeEventConfig(soiree.config, changes)).toEqual({ ...soiree.config, location: 'Scène', maxEntries: 0 });
    expect(mergeEventConfig(null, {})).toEqual({});
  });
});

describe('assertEventDates', () => {
  const now = new Date('2026-12-30T12:00:30Z');

  test('refuse un début passé et une fin avant le début', () => {
    expect(message(() => assertEventDates({ start: '2026-12-29T12:00:00Z' }, {}, now))).toContain('passée');
    expect(message(() => assertEventDates({ start: '2027-01-02T12:00:00Z', end: '2027-01-01T12:00:00Z' }, {}, now))).toContain('date de fin');
  });

  test('accepte la minute en cours et un événement passé dont les dates ne bougent pas', () => {
    expect(message(() => assertEventDates({ start: '2026-12-30T12:00:00Z' }, {}, now))).toBeNull();
    expect(message(() => assertEventDates({ start: '2026-12-01T18:00:00Z' }, { start: '2026-12-01T18:00:42Z' }, now))).toBeNull();
  });
});

describe('buildEventUpdate', () => {
  test('rien à changer : rien à écrire', () => {
    expect(buildEventUpdate(soiree, {})).toEqual({});
  });

  test('nouvelle date : convertie en UTC, publication et rappel repartent', () => {
    expect(buildEventUpdate(soiree, { startTime: '2099-12-20T19:30:00+01:00' })).toEqual({
      triggerType: 'SCHEDULED', triggerValue: '2099-12-20T18:30:00.000Z', triggerStatus: 'PENDING', reminderSentAt: null,
    });
  });

  test('même instant écrit autrement : le rappel n\'est pas renvoyé', () => {
    expect(buildEventUpdate(soiree, { startTime: '2099-12-20T19:00:00+01:00' })).toEqual({});
  });

  test('fin, lieu, places et rappel vont dans les réglages', () => {
    const { config } = buildEventUpdate(soiree, { endTime: '2099-12-20T22:00:00Z', location: 'Scène', maxEntries: 20, reminderMinutes: 60 });
    expect(config).toEqual({ sendEmbed: true, endTime: '2099-12-20T22:00:00.000Z', location: 'Scène', maxEntries: 20, reminderMinutes: 60 });
  });

  test('refuse une date illisible ou une fin avant le début', () => {
    expect(message(() => buildEventUpdate(soiree, { startTime: 'demain' }))).toContain('illisible');
    expect(message(() => buildEventUpdate(soiree, { startTime: '2099-12-21T18:00:00Z' }))).toContain('date de fin');
    expect(message(() => buildEventUpdate(soiree, { endTime: '2099-12-20T17:00:00Z' }))).toContain('date de fin');
  });

  test('refuse les réglages sans effet sur ce type d\'événement', () => {
    expect(message(() => buildEventUpdate({ ...soiree, type: 'QUIZ' }, { location: 'Scène' }))).toContain('personnalisé');
    expect(message(() => buildEventUpdate({ ...soiree, type: 'TOURNAMENT' }, { maxEntries: 8 }))).toContain('tournoi');
    expect(buildEventUpdate({ ...soiree, type: 'TOURNAMENT' }, { location: 'Scène' }).config).toMatchObject({ location: 'Scène' });
  });
});
