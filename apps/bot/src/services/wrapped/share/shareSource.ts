/**
 * Lecture du sujet d'une image ou d'une page de partage, à partir d'un jeton ou d'un serveur.
 *
 * Passe uniquement par les lectures publiques du Wrapped (`readPublicShared`, `readPublicServer`) : jeton
 * révoqué, verrou fermé, serveur non public ou erreur de lecture finissent tous sur le sujet générique, sans
 * qu'on puisse distinguer les cas depuis l'extérieur.
 */
import type { WrappedPublicResponse, WrappedPublicServerResponse } from '@kotbo/contracts';
import { logger } from '../../../utils/logger.js';
import { genericSubject, memberSubject, serverSubject, type ShareSubject } from './shareSubject.js';
import { DEFAULT_SHARE_LOCALE, parseShareLang, type ShareLocale } from './shareText.js';

export type ShareTarget =
  | { type: 'token'; token: string }
  | { type: 'server'; guildId: string };

export interface ShareReaders {
  shared(token: string): Promise<WrappedPublicResponse>;
  server(guildId: string): Promise<WrappedPublicServerResponse>;
  /** Langue du serveur, utilisée quand l'appelant ne force pas `?lang=`. Absent : français. */
  locale?(guildId: string): Promise<ShareLocale>;
}

export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,64}$/;
export const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

/** `/w/<jeton>` (Wrapped membre) ou `/w/s/<serveur>` (Wrapped serveur public), avec `?layout=mosaic` en option. */
export function parseSharePath(raw: string | null | undefined): { target: ShareTarget; mosaic: boolean; lang?: ShareLocale } | null {
  if (!raw) return null;
  const [pathPart, query = ''] = raw.trim().split('#')[0].split('?');
  const segments = pathPart.split('/').filter(Boolean);
  if (segments[0] !== 'w') return null;
  const params = new URLSearchParams(query);
  const mosaic = params.get('layout') === 'mosaic';
  const lang = parseShareLang(params.get('lang'));
  if (segments.length === 2) return { target: { type: 'token', token: segments[1] }, mosaic, lang };
  if (segments.length === 3 && segments[1] === 's') return { target: { type: 'server', guildId: segments[2] }, mosaic, lang };
  return null;
}

/**
 * Ne lève jamais : toute erreur est un sujet générique. La langue : `lang` s'il est donné (`?lang=`), sinon celle du
 * serveur ; le sujet générique n'utilise QUE `lang` (français par défaut), jamais la langue d'un serveur, sinon sa
 * langue révélerait qu'un serveur ou un jeton existe.
 */
export async function loadShareSubject(target: ShareTarget, readers: ShareReaders, lang?: ShareLocale): Promise<ShareSubject> {
  const generic = genericSubject(lang ?? DEFAULT_SHARE_LOCALE);
  const localeOf = async (guildId: string): Promise<ShareLocale> => lang ?? (await readers.locale?.(guildId).catch(() => undefined)) ?? DEFAULT_SHARE_LOCALE;
  try {
    if (target.type === 'token') {
      if (!TOKEN_PATTERN.test(target.token)) return generic;
      const { snapshot } = await readers.shared(target.token);
      return memberSubject(snapshot, await localeOf(snapshot.guild.id));
    }
    if (!SNOWFLAKE_PATTERN.test(target.guildId)) return generic;
    const { snapshot } = await readers.server(target.guildId);
    // Parcours « petit serveur » : aucun chiffre à montrer.
    return snapshot.small || snapshot.meta.route === 'small' ? generic : serverSubject(snapshot, await localeOf(target.guildId));
  } catch (err) {
    // Les 404 attendus (privé, révoqué, inconnu) ne méritent pas de bruit ; le reste, si.
    const status = (err as { status?: number })?.status;
    if (status !== 404 && status !== 403) logger.warn('WrappedShare', 'Lecture du partage impossible :', err);
    return generic;
  }
}
