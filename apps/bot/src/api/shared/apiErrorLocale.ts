/**
 * Traduction des erreurs de l'API : dashboard, pages publiques, vérification,
 * connexion, espace membre et facturation.
 *
 * Les routes écrivent leurs refus en français, à plus d'un millier d'endroits.
 * Plutôt que de donner un code à chacun, la réponse est traduite en un seul
 * point, à la sortie : un texte connu du catalogue est remplacé quand le
 * navigateur annonce l'anglais, un texte inconnu passe tel quel.
 *
 * Un nouveau texte d'erreur s'ajoute à `apiErrorCatalogEn.ts` ; le test
 * `apiErrorLocale` échoue tant qu'il n'y est pas.
 */
import type { Context, Next } from 'hono';
import { API_ERROR_PATTERNS_EN, API_ERRORS_EN } from './apiErrorCatalogEn.js';

/** Même clé pour les variantes typographiques d'un même texte. */
const normalize = (text: string): string =>
  text.trim().replace(/’/g, "'").replace(/[\u00a0\u202f]/g, ' ').replace(/\.$/, '');

/** Symbole placé en tête par les messages écrits aussi pour Discord. */
const LEADING_SYMBOL = /^\p{Extended_Pictographic}\uFE0F?\s*/u;

const exact = new Map(Object.entries(API_ERRORS_EN).map(([fr, en]) => [normalize(fr), en]));

const PLACEHOLDER = /\{\d\}/g;

const patterns = Object.entries(API_ERROR_PATTERNS_EN)
  .map(([fr, en]) => ({
    fixedLength: fr.replace(PLACEHOLDER, '').length,
    regex: new RegExp(`^${normalize(fr).split(PLACEHOLDER).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.*?)')}$`, 's'),
    en,
  }))
  // Le plus précis d'abord : « Champ {0} trop long » avant une forme plus large.
  .sort((a, b) => b.fixedLength - a.fixedLength);

/**
 * « Erreur lors de … » : texte de secours d'une route en panne. Seule
 * l'opération est rendue, la page dit déjà sur quoi elle portait.
 */
const FAILED_OPERATIONS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:récupération|lecture|chargement|calcul|recherche|aperçu|prévisualisation|rafraîchissement)/, 'Couldn\'t load the data.'],
  [/^(?:mise à jour|enregistrement|sauvegarde|modification|changement|réordonnancement|renommage)/, 'Couldn\'t save the changes.'],
  [/^(?:création|ajout|duplication|génération)/, 'Couldn\'t create this item.'],
  [/^(?:suppression|effacement|retrait|purge)/, 'Couldn\'t delete this item.'],
  [/^envoi/, 'Couldn\'t send this.'],
  [/^publication/, 'Couldn\'t publish this.'],
  [/^export/, 'The export failed.'],
  [/^import/, 'The import failed.'],
  [/^restauration/, 'The restore failed.'],
];

function translateFailure(text: string): string | undefined {
  // Après un deux-points vient un détail utile : mieux vaut le laisser en français que le perdre.
  if (!/^Erreur\b/.test(text) || text.includes(':')) return undefined;
  const operation = text.replace(/^Erreur (?:lors )?(?:de l'|de la |du |des |de )?/, '');
  const known = FAILED_OPERATIONS.find(([pattern]) => pattern.test(operation));
  return `${known?.[1] ?? 'Something went wrong.'} Try again in a moment.`;
}

/** Texte anglais d'une erreur de l'API, ou `undefined` si elle est inconnue du catalogue. */
export function translateApiError(message: string): string | undefined {
  const symbol = LEADING_SYMBOL.exec(message)?.[0];
  if (symbol) {
    const rest = translateApiError(message.slice(symbol.length));
    return rest && symbol + rest;
  }

  const key = normalize(message);
  const end = message.trim().endsWith('.') ? '.' : '';

  const known = exact.get(key);
  if (known !== undefined) return known + end;

  for (const { regex, en } of patterns) {
    const values = regex.exec(key)?.slice(1);
    if (values) {
      const translated = en.replace(PLACEHOLDER, (slot) => {
        const value = values[Number(slot[1])]!;
        return translateApiError(value) ?? value;
      });
      return translated + end;
    }
  }
  return translateFailure(key);
}

/** Middleware : `error` d'une réponse d'échec, dans la langue annoncée par la page. */
export async function localizeApiErrors(c: Context, next: Next): Promise<void> {
  await next();
  const { res } = c;
  if (res.status < 400 || !/^en\b/i.test(c.req.header('accept-language') ?? '')) return;
  if (!res.headers.get('content-type')?.includes('application/json')) return;

  const body: unknown = await res.clone().json().catch(() => null);
  if (!body || typeof body !== 'object' || !('error' in body) || typeof body.error !== 'string') return;
  const error = translateApiError(body.error);
  if (error === undefined) return;

  const headers = new Headers(res.headers);
  headers.delete('content-length');
  // Hono fusionne les en-têtes de l'ancienne réponse si elle n'est pas d'abord retirée.
  c.res = undefined;
  c.res = new Response(JSON.stringify({ ...body, error }), { status: res.status, headers });
}
