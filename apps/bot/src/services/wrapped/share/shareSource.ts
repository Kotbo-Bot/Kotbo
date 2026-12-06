/**
 * Lecture du sujet d'une image ou d'une page de partage, à partir d'un jeton ou d'un serveur.
 *
 * Passe uniquement par les lectures publiques du Wrapped (`readPublicShared`, `readPublicServer`) : jeton
 * révoqué, verrou fermé, serveur non public ou erreur de lecture finissent tous sur le sujet générique, sans
 * qu'on puisse distinguer les cas depuis l'extérieur.
 */
import type { WrappedPublicResponse, WrappedPublicServerResponse } from '@kotbo/contracts';
import { logger } from '../../../utils/logger.js';
import { GENERIC_SUBJECT, memberSubject, serverSubject, type ShareSubject } from './shareSubject.js';

export type ShareTarget =
  | { type: 'token'; token: string }
  | { type: 'server'; guildId: string };

export interface ShareReaders {
  shared(token: string): Promise<WrappedPublicResponse>;
  server(guildId: string): Promise<WrappedPublicServerResponse>;
}

export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,64}$/;
export const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

/** `/w/<jeton>` (Wrapped membre) ou `/w/s/<serveur>` (Wrapped serveur public), avec `?layout=mosaic` en option. */
export function parseSharePath(raw: string | null | undefined): { target: ShareTarget; mosaic: boolean } | null {
  if (!raw) return null;
  const [pathPart, query = ''] = raw.trim().split('#')[0].split('?');
  const segments = pathPart.split('/').filter(Boolean);
  if (segments[0] !== 'w') return null;
  const mosaic = new URLSearchParams(query).get('layout') === 'mosaic';
  if (segments.length === 2) return { target: { type: 'token', token: segments[1] }, mosaic };
  if (segments.length === 3 && segments[1] === 's') return { target: { type: 'server', guildId: segments[2] }, mosaic };
  return null;
}

/** Ne lève jamais : toute erreur est un sujet générique. */
export async function loadShareSubject(target: ShareTarget, readers: ShareReaders): Promise<ShareSubject> {
  try {
    if (target.type === 'token') {
      if (!TOKEN_PATTERN.test(target.token)) return GENERIC_SUBJECT;
      return memberSubject((await readers.shared(target.token)).snapshot);
    }
    if (!SNOWFLAKE_PATTERN.test(target.guildId)) return GENERIC_SUBJECT;
    const { snapshot } = await readers.server(target.guildId);
    // Parcours « petit serveur » : aucun chiffre à montrer.
    return snapshot.small || snapshot.meta.route === 'small' ? GENERIC_SUBJECT : serverSubject(snapshot);
  } catch (err) {
    // Les 404 attendus (privé, révoqué, inconnu) ne méritent pas de bruit ; le reste, si.
    const status = (err as { status?: number })?.status;
    if (status !== 404 && status !== 403) logger.warn('WrappedShare', 'Lecture du partage impossible :', err);
    return GENERIC_SUBJECT;
  }
}
