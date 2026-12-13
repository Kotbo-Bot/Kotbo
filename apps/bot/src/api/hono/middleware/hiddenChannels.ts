import type { MiddlewareHandler } from 'hono';
import * as m from '../../../lib/paraglide/messages.js';
import { HIDDEN_CHANNEL_NAME } from '../../../utils/hiddenChannel.js';
import { normalizeLocale } from '../../../utils/i18n.js';

/**
 * Remplace le nom des salons masqués par un libellé lisible dans les réponses
 * JSON, à un seul endroit plutôt que dans chaque liste de salons.
 * Les fichiers téléchargés gardent la valeur brute : la restauration d'une
 * sauvegarde s'en sert.
 */
export const labelHiddenChannels: MiddlewareHandler = async (c, next) => {
  await next();
  const { headers, status } = c.res;
  if (!headers.get('content-type')?.includes('application/json') || headers.has('content-disposition')) return;

  const body = await c.res.clone().text();
  if (!body.includes(HIDDEN_CHANNEL_NAME)) return;

  const locale = normalizeLocale(c.req.header('accept-language')) ?? 'fr';
  // Échappé comme un contenu de chaîne JSON : le nom est toujours dans une chaîne.
  const label = JSON.stringify(m.channel_hidden_label({}, { locale })).slice(1, -1);
  const relabeled = new Headers(headers);
  relabeled.delete('content-length');
  c.res = undefined;
  c.res = new Response(body.replaceAll(HIDDEN_CHANNEL_NAME, label), { status, headers: relabeled });
};
