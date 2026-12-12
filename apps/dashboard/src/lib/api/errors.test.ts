import { describe, test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DashboardApiError, messageForApiCode, messageForNotice, publicErrorText, TRANSLATED_API_CODES, TRANSLATED_NOTICE_CODES, usableServerMessage } from './errors';
import { m } from '../i18n';
import {
  LOTTERY_APPEARANCE_ERRORS,
  LOTTERY_DETAILS_ERRORS,
  LOTTERY_OFFER_ERRORS,
  LOTTERY_PRIZE_ERRORS,
  LOTTERY_PUBLISH_BLOCKERS,
  lotteryErrorCode,
} from '@kotbo/shared';

/**
 * Table code -> message des erreurs de la route vocale (`tv_*`) : le dashboard
 * traduit le code AVANT de montrer le texte français du serveur.
 */
const ROUTE = join(import.meta.dir, '..', '..', '..', '..', 'bot', 'src', 'api', 'routes', 'dashboard', 'modules', 'channels-management.ts');
const STICKY_SERVICE = join(import.meta.dir, '..', '..', '..', '..', 'bot', 'src', 'services', 'features', 'stickyMessageService.ts');
const routeSource = [ROUTE, STICKY_SERVICE].map((file) => readFileSync(file, 'utf-8')).join('\n');
const messages = (lang: 'fr' | 'en') =>
  JSON.parse(readFileSync(join(import.meta.dir, '..', '..', '..', 'messages', `${lang}.json`), 'utf-8')) as Record<string, string>;

/** Tous les codes `tv_*` que la route émet (littéraux entre apostrophes). */
const emitted = [...new Set([...routeSource.matchAll(/'(tv_[a-z_]+)'/g)].map((x) => x[1]))];

describe('codes d\'erreur de la route vocale', () => {
  test('la route émet bien des codes (garde contre un motif de recherche cassé)', () => {
    expect(emitted.length).toBeGreaterThanOrEqual(25);
  });

  test('chaque code émis par la route a son entrée dans la table du dashboard', () => {
    const manquants = emitted.filter((code) => !TRANSLATED_API_CODES.includes(code));
    expect(manquants).toEqual([]);
  });

  test('chaque entrée `tv_` de la table correspond à un code que la route émet encore', () => {
    expect(TRANSLATED_API_CODES.filter((code) => code.startsWith('tv_') && !emitted.includes(code))).toEqual([]);
  });

  test('chaque code a sa clé api_err_<code> en français ET en anglais', () => {
    for (const lang of ['fr', 'en'] as const) {
      const dict = messages(lang);
      expect(emitted.filter((code) => !dict[`api_err_${code}`])).toEqual([]);
    }
  });

  test('un code connu remplace le texte du serveur', () => {
    const error = new DashboardApiError({
      kind: 'not_found',
      status: 404,
      code: 'tv_channel_not_found',
      serverMessage: 'Salon introuvable',
    });
    expect(error.message).toBe(m.api_err_tv_channel_not_found());
    expect(error.message).not.toBe('Salon introuvable');
    expect(error.userMessage).toBe(m.api_err_tv_channel_not_found());
  });

  test('les paramètres du corps de réponse sont insérés dans le message', () => {
    const error = new DashboardApiError({
      kind: 'client',
      status: 400,
      code: 'tv_setting_invalid_range',
      data: { code: 'tv_setting_invalid_range', params: { field: 'denyCooldownMinutes', value: '0', min: 1, max: 1440 } },
      serverMessage: 'repli',
    });
    expect(error.message).toContain('denyCooldownMinutes');
    expect(error.message).toContain('1440');
    expect(error.message).not.toBe('repli');
  });

  test('un code inconnu, un code absent ou un nom du prototype gardent le message du serveur', () => {
    for (const code of ['tv_inconnu', undefined, 'constructor', '__proto__', 'internal_error']) {
      const error = new DashboardApiError({ kind: 'client', status: 400, code, serverMessage: 'Texte du serveur' });
      expect(error.message).toBe('Texte du serveur');
      expect(messageForApiCode(code)).toBeUndefined();
    }
  });

  test('sans code ni message, le texte de la catégorie reste le repli', () => {
    expect(new DashboardApiError({ kind: 'not_found', status: 404 }).message).toBe(m.api_err_not_found());
  });
});

/** Codes de la route des saisons (`sea_*`) : même table, mêmes garanties. */
describe('codes d\'erreur de la route des saisons', () => {
  const seasonsRoute = readFileSync(join(import.meta.dir, '..', '..', '..', '..', 'bot', 'src', 'api', 'routes', 'dashboard', 'seasons.ts'), 'utf-8');
  const emittedSeason = [...new Set([...seasonsRoute.matchAll(/'(sea_[a-z_]+)'/g)].map((x) => x[1]))];

  test('la route émet bien des codes', () => {
    expect(emittedSeason.length).toBeGreaterThanOrEqual(15);
  });

  test('chaque code émis est traduit, chaque entrée `sea_` est encore émise', () => {
    expect(emittedSeason.filter((code) => !TRANSLATED_API_CODES.includes(code))).toEqual([]);
    expect(TRANSLATED_API_CODES.filter((code) => code.startsWith('sea_') && !emittedSeason.includes(code))).toEqual([]);
  });

  test('un code de saison remplace le texte français du serveur', () => {
    const error = new DashboardApiError({ kind: 'conflict', status: 409, code: 'sea_another_active', serverMessage: 'Une saison est déjà en cours' });
    expect(error.message).toBe(m.api_err_sea_another_active());
  });
});

/** Codes de la route des anniversaires (`bday_*`) : même table, mêmes garanties. */
describe('codes d\'erreur de la route des anniversaires', () => {
  const birthdaysRoute = readFileSync(join(import.meta.dir, '..', '..', '..', '..', 'bot', 'src', 'api', 'routes', 'dashboard', 'birthdays.ts'), 'utf-8');
  const emittedBirthday = [...new Set([...birthdaysRoute.matchAll(/'(bday_[a-z_]+)'/g)].map((x) => x[1]))];

  test('la route émet bien des codes', () => {
    expect(emittedBirthday.length).toBeGreaterThanOrEqual(20);
  });

  test('chaque code émis est traduit, chaque entrée `bday_` est encore émise', () => {
    expect(emittedBirthday.filter((code) => !TRANSLATED_API_CODES.includes(code))).toEqual([]);
    expect(TRANSLATED_API_CODES.filter((code) => code.startsWith('bday_') && !emittedBirthday.includes(code))).toEqual([]);
  });

  test('un code d\'anniversaire remplace le texte français du serveur, paramètres compris', () => {
    const error = new DashboardApiError({
      kind: 'rate_limited',
      status: 429,
      code: 'bday_role_cooldown',
      serverMessage: 'Le rôle a déjà été créé par Ana. Réessayez dans 3 min.',
      data: { code: 'bday_role_cooldown', params: { by: 'Ana', minutes: 3 } },
    });
    expect(error.message).toBe(m.api_err_bday_role_cooldown({ by: 'Ana', minutes: '3' }));
  });
});

/**
 * Codes de la route des loteries (`lot_*`) : les littéraux de la route, plus les codes
 * qu'elle dérive des listes d'erreurs de `@kotbo/shared` et des refus de publication.
 */
describe('codes d\'erreur de la route des loteries', () => {
  const lotteriesRoute = readFileSync(join(import.meta.dir, '..', '..', '..', '..', 'bot', 'src', 'api', 'routes', 'dashboard', 'lotteries.ts'), 'utf-8');
  const emittedLottery = [...new Set([
    ...[...lotteriesRoute.matchAll(/'(lot_[a-z_]+)'/g)].map((x) => x[1]),
    ...[...LOTTERY_APPEARANCE_ERRORS, ...LOTTERY_DETAILS_ERRORS, ...LOTTERY_OFFER_ERRORS, ...LOTTERY_PRIZE_ERRORS, ...LOTTERY_PUBLISH_BLOCKERS, 'NOT_DRAFT', 'CHANNEL_UNAVAILABLE']
      .map((error) => lotteryErrorCode(error)),
  ])];

  test('la route émet bien des codes littéraux', () => {
    expect([...lotteriesRoute.matchAll(/'(lot_[a-z_]+)'/g)].length).toBeGreaterThanOrEqual(9);
  });

  test('chaque code émis est traduit, chaque entrée `lot_` est encore émise', () => {
    expect(emittedLottery.filter((code) => !TRANSLATED_API_CODES.includes(code))).toEqual([]);
    expect(TRANSLATED_API_CODES.filter((code) => code.startsWith('lot_') && !emittedLottery.includes(code))).toEqual([]);
  });

  test('un code de loterie remplace le texte français du serveur', () => {
    const error = new DashboardApiError({ kind: 'conflict', status: 409, code: 'lot_not_deletable', serverMessage: 'Seul un brouillon se supprime' });
    expect(error.message).toBe(m.api_err_lot_not_deletable());
  });
});

/** Pannes classées par le bot : chaque code a son texte traduit, sauf `internal_error`. */
describe('codes de panne communs à toutes les routes', () => {
  const failureKind = readFileSync(join(import.meta.dir, '..', '..', '..', '..', 'bot', 'src', 'utils', 'failureKind.ts'), 'utf-8');
  const declared = failureKind.match(/export type FailureCode =([\s\S]*?);/)?.[1] ?? '';
  const codes = [...declared.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);

  test('le type des codes est bien lu', () => {
    expect(codes).toContain('internal_error');
    expect(codes.length).toBeGreaterThanOrEqual(10);
  });

  test('chaque code de panne est traduit, sauf `internal_error` qui décrit l\'opération ratée', () => {
    expect(codes.filter((code) => code !== 'internal_error' && !TRANSLATED_API_CODES.includes(code))).toEqual([]);
    expect(TRANSLATED_API_CODES).not.toContain('internal_error');
  });

  test('`internal_error` garde le texte du serveur en français, pas dans une autre langue', () => {
    expect(usableServerMessage('internal_error', 'fr', 'Erreur lors de la mise à jour')).toBe('Erreur lors de la mise à jour');
    expect(usableServerMessage('internal_error', 'en', 'Erreur lors de la mise à jour')).toBeUndefined();
    expect(usableServerMessage('bday_empty', 'en', 'Aucun champ')).toBe('Aucun champ');
    expect(usableServerMessage(undefined, 'en', '')).toBeUndefined();
  });

  test('une page publique ne montre le texte français du serveur qu’en français', () => {
    expect(publicErrorText('fr', 'Adresse e-mail invalide.', 'Envoi impossible.')).toBe('Adresse e-mail invalide.');
    expect(publicErrorText('en', 'Adresse e-mail invalide.', 'Could not send.')).toBe('Could not send.');
    expect(publicErrorText('fr', undefined, 'Envoi impossible.')).toBe('Envoi impossible.');
  });
});

describe('avis de la route vocale (`notices`)', () => {
  const emisAvis = [...new Set([...routeSource.matchAll(/'(notice_tv_[a-z_]+)'/g)].map((x) => x[1]))];

  test('chaque avis émis par la route a son entrée de table et ses clés fr/en', () => {
    expect(emisAvis.length).toBeGreaterThanOrEqual(6);
    expect(emisAvis.filter((code) => !TRANSLATED_NOTICE_CODES.includes(code))).toEqual([]);
    expect(TRANSLATED_NOTICE_CODES.filter((code) => !emisAvis.includes(code))).toEqual([]);
    for (const lang of ['fr', 'en'] as const) {
      const dict = messages(lang);
      expect(emisAvis.filter((code) => !dict[`api_${code}`])).toEqual([]);
    }
  });

  test('le code et les paramètres donnent le texte du dashboard, pas celui du serveur', () => {
    const texte = messageForNotice({
      code: 'notice_tv_generator_duplicate',
      params: { n: 4, name: '#Créer B', first: 3 },
      message: 'Le générateur n°4 repli français',
    });
    expect(texte).toBe(m.api_notice_tv_generator_duplicate({ n: 4, name: '#Créer B', first: 3 }));
    expect(texte).toContain('#Créer B');
    expect(texte).not.toContain('repli français');
  });

  test('un code inconnu garde le texte du serveur, une chaîne seule passe telle quelle', () => {
    expect(messageForNotice({ code: 'notice_inconnu', params: {}, message: 'Texte du serveur' })).toBe('Texte du serveur');
    expect(messageForNotice({ code: 'constructor', message: 'Repli' })).toBe('Repli');
    expect(messageForNotice('Ancien serveur')).toBe('Ancien serveur');
  });

  test('en anglais, aucune notice ne reste en français', () => {
    const en = messages('en');
    for (const code of TRANSLATED_NOTICE_CODES) expect(en[`api_${code}`]).not.toMatch(/générateur|enregistré/i);
  });
});
