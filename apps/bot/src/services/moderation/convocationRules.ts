/**
 * Regles et textes des convocations. Fichier sans dependance : la commande
 * /convoquer le charge au demarrage sans tirer le service (qui depend des
 * sanctions, donc indirectement du registre des commandes).
 */

import * as m from '../../lib/paraglide/messages.js';
import type { BotLocale } from '../../utils/i18n.js';

export const EXPIRY_ACTIONS = ['ALERT', 'WARN', 'TIMEOUT', 'NONE'] as const;
export type ExpiryAction = (typeof EXPIRY_ACTIONS)[number];

/** Ce qui arrive sans reponse, en pied du message. Null quand rien n'arrive. */
export function expiryNotice(action: string, hours: number, locale: BotLocale = 'fr'): string | null {
  const o = { locale };
  const consequence: Record<string, string> = {
    ALERT: m.x7_convocation_expiry_alert({}, o),
    WARN: m.x7_convocation_expiry_warn({}, o),
    TIMEOUT: m.x7_convocation_expiry_timeout({}, o),
  };
  return consequence[action] ? m.x7_convocation_expiry_notice({ hours, consequence: consequence[action] }, o) : null;
}

/** Ligne « Accusé de réception » du message de convocation. */
export function ackLine(c: { status: string; acknowledgedAt: Date | null }, locale: BotLocale = 'fr'): string {
  const o = { locale };
  if (c.status === 'CLOSED') return m.x7_convocation_ack_closed({}, o);
  if (c.acknowledgedAt) return m.x7_convocation_ack_received({ time: Math.floor(c.acknowledgedAt.getTime() / 1000) }, o);
  if (c.status === 'EXPIRED') return m.x7_convocation_ack_expired({}, o);
  return m.x7_convocation_ack_pending({}, o);
}
