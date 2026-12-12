/**
 * spam/publicMessage.ts - Message public posté dans le salon quand l'anti-spam sanctionne.
 *
 * Variables : {user} (mention), {sanction}, {raison}, {duree}. Une variable
 * inconnue est laissée telle quelle, pour que la faute de frappe se voie.
 */

import * as m from '../../../lib/paraglide/messages.js';
import type { BotLocale } from '../../../utils/i18n.js';
import type { SpamAction } from './types.js';

export const SPAM_PUBLIC_MESSAGE_MAX = 500;

export type SpamPublicVars = { user: string; sanction: string; raison: string; duree: string };

/** « 90 » → « 1 h 30 », « 45 » → « 45 min ». */
export function formatSanctionMinutes(minutes: number, locale: BotLocale): string {
  const total = Math.max(1, Math.round(minutes));
  const h = Math.floor(total / 60);
  const min = total % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(m.spam_pub_duration_hours({ count: h }, { locale }));
  if (min > 0 || h === 0) parts.push(m.spam_pub_duration_minutes({ count: min }, { locale }));
  return parts.join(' ');
}

export function sanctionLabel(action: SpamAction, timeoutMinutes: number, locale: BotLocale): string {
  if (action === 'BAN') return m.spam_pub_sanction_ban({}, { locale });
  if (action === 'TIMEOUT') {
    return m.spam_pub_sanction_timeout({ duree: formatSanctionMinutes(timeoutMinutes, locale) }, { locale });
  }
  return m.spam_pub_sanction_delete({}, { locale });
}

export function renderSpamPublicMessage(template: string | null | undefined, vars: SpamPublicVars, locale: BotLocale): string {
  const text = template?.trim() ? template : m.spam_pub_default({ user: '{user}', sanction: '{sanction}' }, { locale });
  return text
    .replace(/\{(user|sanction|raison|duree)\}/g, (_, key: keyof SpamPublicVars) => vars[key])
    .slice(0, 2000);
}
