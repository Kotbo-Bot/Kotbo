/**
 * Calendrier des anniversaires : validation de la date saisie, jour fêté selon
 * l'année, et date du jour lue dans le fuseau du serveur.
 */
import { describe, expect, test } from 'bun:test';
import { daysUntilBirthday, isValidBirthday, localDateIn, monthsToScan, storedDatesCelebratedOn } from '../../services/features/birthdayCalendar';

describe('isValidBirthday', () => {
  test('accepte une date ordinaire', () => {
    expect(isValidBirthday(14, 7)).toBe(true);
  });

  test('accepte le 29 février, fêté même les années non bissextiles', () => {
    expect(isValidBirthday(29, 2)).toBe(true);
  });

  test('refuse un jour qui n\'existe pas dans le mois', () => {
    expect(isValidBirthday(30, 2)).toBe(false);
    expect(isValidBirthday(31, 4)).toBe(false);
  });

  test('refuse les valeurs hors bornes ou non entières', () => {
    expect(isValidBirthday(0, 5)).toBe(false);
    expect(isValidBirthday(5, 0)).toBe(false);
    expect(isValidBirthday(5, 13)).toBe(false);
    expect(isValidBirthday(1.5, 5)).toBe(false);
  });
});

describe('storedDatesCelebratedOn', () => {
  test('un jour ordinaire ne fête que sa propre date', () => {
    expect(storedDatesCelebratedOn({ year: 2027, month: 7, day: 14 })).toEqual([{ day: 14, month: 7 }]);
  });

  test('le 1er mars d\'une année non bissextile fête aussi le 29 février', () => {
    expect(storedDatesCelebratedOn({ year: 2027, month: 3, day: 1 })).toEqual([
      { day: 1, month: 3 },
      { day: 29, month: 2 },
    ]);
  });

  test('le 1er mars d\'une année bissextile ne fête que le 1er mars', () => {
    expect(storedDatesCelebratedOn({ year: 2028, month: 3, day: 1 })).toEqual([{ day: 1, month: 3 }]);
  });

  test('le 29 février d\'une année bissextile se fête le jour même', () => {
    expect(storedDatesCelebratedOn({ year: 2028, month: 2, day: 29 })).toEqual([{ day: 29, month: 2 }]);
  });

  test('les années séculaires suivent la règle grégorienne', () => {
    expect(storedDatesCelebratedOn({ year: 2100, month: 3, day: 1 })).toContainEqual({ day: 29, month: 2 });
    expect(storedDatesCelebratedOn({ year: 2000, month: 3, day: 1 })).toEqual([{ day: 1, month: 3 }]);
  });
});

describe('localDateIn', () => {
  // 30 novembre 2026, 23 h 30 UTC : déjà le 1er décembre à Paris, encore le 30 à Montréal.
  const instant = new Date(Date.UTC(2026, 10, 30, 23, 30));

  test('lit la date dans le fuseau donné', () => {
    expect(localDateIn(instant, 'Europe/Paris')).toEqual({ year: 2026, month: 12, day: 1 });
    expect(localDateIn(instant, 'America/Montreal')).toEqual({ year: 2026, month: 11, day: 30 });
  });

  test('change d\'année au passage du 31 décembre', () => {
    expect(localDateIn(new Date(Date.UTC(2026, 11, 31, 23, 30)), 'Europe/Paris')).toEqual({ year: 2027, month: 1, day: 1 });
  });
});

describe('daysUntilBirthday', () => {
  test('le jour même vaut zéro', () => {
    expect(daysUntilBirthday({ day: 14, month: 7 }, { year: 2027, month: 7, day: 14 })).toBe(0);
  });

  test('compte les jours jusqu\'à la date de cette année', () => {
    expect(daysUntilBirthday({ day: 20, month: 7 }, { year: 2027, month: 7, day: 14 })).toBe(6);
  });

  test('une date passée renvoie à l\'année suivante', () => {
    expect(daysUntilBirthday({ day: 13, month: 7 }, { year: 2027, month: 7, day: 14 })).toBe(365);
  });

  test('le 29 février compte jusqu\'au 1er mars les années non bissextiles', () => {
    expect(daysUntilBirthday({ day: 29, month: 2 }, { year: 2027, month: 2, day: 27 })).toBe(2);
    expect(daysUntilBirthday({ day: 29, month: 2 }, { year: 2028, month: 2, day: 27 })).toBe(2);
    expect(daysUntilBirthday({ day: 29, month: 2 }, { year: 2028, month: 2, day: 28 })).toBe(1);
  });

  test('le 29 février déjà passé vise l\'année suivante', () => {
    // 2028 est bissextile : le prochain est le 29 février 2028.
    expect(daysUntilBirthday({ day: 29, month: 2 }, { year: 2027, month: 3, day: 2 })).toBe(364);
  });
});

describe('monthsToScan', () => {
  test('trente jours lus sur le mois en cours et les deux suivants', () => {
    expect(monthsToScan({ year: 2027, month: 7, day: 14 }, 30)).toEqual([7, 8, 9]);
  });

  test('passe de décembre à janvier', () => {
    expect(monthsToScan({ year: 2027, month: 12, day: 20 }, 30)).toEqual([12, 1, 2]);
  });

  test('ne dépasse jamais douze mois', () => {
    expect(monthsToScan({ year: 2027, month: 7, day: 14 }, 400)).toHaveLength(12);
  });

  test('février est lu avec mars : le 29 février se fête le 1er mars', () => {
    expect(monthsToScan({ year: 2027, month: 3, day: 1 }, 30)).toContain(2);
  });
});
