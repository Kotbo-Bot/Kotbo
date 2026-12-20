import { franc } from 'franc-min';
import type { BotLocale } from './i18n.js';
import * as m from '../lib/paraglide/messages.js';

const FRANC_TO_DEEPL: Record<string, string> = {
  fra: 'FR',
  eng: 'EN',
  deu: 'DE',
  spa: 'ES',
  ita: 'IT',
  por: 'PT',
  nld: 'NL',
  pol: 'PL',
  rus: 'RU',
  jpn: 'JA',
  zho: 'ZH',
};

const LANG_NAMES: Record<string, (locale: BotLocale) => string> = {
  FR: (locale) => m.x11_language_fr({}, { locale }),
  EN: (locale) => m.x11_language_en({}, { locale }),
  DE: (locale) => m.x11_language_de({}, { locale }),
  ES: (locale) => m.x11_language_es({}, { locale }),
  IT: (locale) => m.x11_language_it({}, { locale }),
  PT: (locale) => m.x11_language_pt({}, { locale }),
  NL: (locale) => m.x11_language_nl({}, { locale }),
  PL: (locale) => m.x11_language_pl({}, { locale }),
  RU: (locale) => m.x11_language_ru({}, { locale }),
  JA: (locale) => m.x11_language_ja({}, { locale }),
  ZH: (locale) => m.x11_language_zh({}, { locale }),
};

export function detectLanguage(text: string): string | null {
  if (!text || text.trim().length < 20) return null;
  const code = franc(text, { minLength: 10 });
  if (code === 'und') return null;
  return FRANC_TO_DEEPL[code] ?? null;
}

export function getLangName(code: string, locale: BotLocale = 'fr'): string {
  return LANG_NAMES[code.toUpperCase()]?.(locale) ?? code;
}
