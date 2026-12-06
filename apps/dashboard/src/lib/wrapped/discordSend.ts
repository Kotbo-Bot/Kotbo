/** Logique pure de « Envoyer sur Discord » : codes d'erreur et motifs de retour OAuth vers des clés de message. */

const ERROR_CODES = ['wrapped_locked', 'confirm_public_required', 'server_not_public', 'wrapped_unavailable', 'target_forbidden', 'duplicate', 'rate_limited', 'dm_closed', 'webhook_disabled', 'invalid_request'];
const REASONS = ['cancelled', 'invalid_state', 'expired', 'locked', 'not_shareable', 'duplicate', 'failed'];

/** Clé `wr_dc_err_*` d'une erreur de l'API (repli : `unknown`). */
export const discordErrorKey = (code: string | undefined | null): string => `wr_dc_err_${code && ERROR_CODES.includes(code) ? code : 'unknown'}`;
export const discordReasonKey = (reason: string | null | undefined): string => `wr_dc_reason_${reason && REASONS.includes(reason) ? reason : 'failed'}`;

/** Lit `?sent=1` ou `?sent=0&reason=…` au retour de l'OAuth ; `null` si la page n'en vient pas. */
export function parseSentReturn(search: string): { ok: boolean; reason: string | null } | null {
  const params = new URLSearchParams(search);
  const sent = params.get('sent');
  if (sent !== '0' && sent !== '1') return null;
  return { ok: sent === '1', reason: sent === '0' ? params.get('reason') : null };
}

/** Le message facultatif, rogné à `max` caractères (le serveur neutralise les mentions). */
export const clampMessage = (text: string, max = 200): string => text.slice(0, max);
