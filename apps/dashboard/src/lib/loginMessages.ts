/**
 * Textes de la page de connexion, lus dans les mêmes JSON que Paraglide. Le bloc
 * compilé réunit tous les messages : en importer un seul le chargeait en entier.
 * Les imports nommés ne gardent dans le build que les clés citées ici.
 */
import * as fr from '../../messages/fr.json';
import * as en from '../../messages/en.json';
import { getLocale } from './paraglide/runtime.js';

const pick = (french: string, english: string) => (getLocale() === 'fr' ? french : english);
const text = (french: string, english: string) => () => pick(french, english);

export const m = {
  d1_cookies_link: text(fr.d1_cookies_link, en.d1_cookies_link),
  d1_gdpr_link: text(fr.d1_gdpr_link, en.d1_gdpr_link),
  d1_privacy_default_text: text(fr.d1_privacy_default_text, en.d1_privacy_default_text),
  d1_privacy_link: text(fr.d1_privacy_link, en.d1_privacy_link),
  login_api_config_invalid: text(fr.login_api_config_invalid, en.login_api_config_invalid),
  login_api_config_invalid_url: ({ url }: { url: string }) => pick(fr.login_api_config_invalid_url, en.login_api_config_invalid_url).replace('{url}', url),
  login_api_unreachable: text(fr.login_api_unreachable, en.login_api_unreachable),
  login_api_unreachable_url: ({ url }: { url: string }) => pick(fr.login_api_unreachable_url, en.login_api_unreachable_url).replace('{url}', url),
  login_auth_failed: text(fr.login_auth_failed, en.login_auth_failed),
  login_error_heading: text(fr.login_error_heading, en.login_error_heading),
  login_no_code: text(fr.login_no_code, en.login_no_code),
  login_oauth_invalid: ({ missing }: { missing: string }) => pick(fr.login_oauth_invalid, en.login_oauth_invalid).replace('{missing}', missing),
  login_pitch_lead: text(fr.login_pitch_lead, en.login_pitch_lead),
  login_pitch_note: text(fr.login_pitch_note, en.login_pitch_note),
  login_pitch_struck: text(fr.login_pitch_struck, en.login_pitch_struck),
  login_pitch_tail: text(fr.login_pitch_tail, en.login_pitch_tail),
  login_preview_caption: text(fr.login_preview_caption, en.login_preview_caption),
  login_privacy_notice: text(fr.login_privacy_notice, en.login_privacy_notice),
  login_redirecting: text(fr.login_redirecting, en.login_redirecting),
  login_retry: text(fr.login_retry, en.login_retry),
  login_sketch_analytics: text(fr.login_sketch_analytics, en.login_sketch_analytics),
  login_sketch_logs: text(fr.login_sketch_logs, en.login_sketch_logs),
  login_sketch_servers: text(fr.login_sketch_servers, en.login_sketch_servers),
  login_subtitle: text(fr.login_subtitle, en.login_subtitle),
  login_title: text(fr.login_title, en.login_title),
  login_unexpected_error: text(fr.login_unexpected_error, en.login_unexpected_error),
  login_with_discord: text(fr.login_with_discord, en.login_with_discord),
};
