import { getLocale } from '../paraglide/runtime.js';

/**
 * Requête hors `authorizedFetch` : page publique, ou jeton facultatif. Le bot rend ses
 * erreurs dans la langue annoncée : celle choisie sur la page, et non celle du
 * navigateur.
 */
export function publicFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Accept-Language', getLocale());
  return fetch(url, { ...init, headers });
}
