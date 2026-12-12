/**
 * Apparence du message de bienvenue : tirage du texte, boutons, fond de la carte.
 *
 * Fonctions pures, sans discord.js ni base : testables directement.
 */

export const WELCOME_LAYOUTS = ['TEXT', 'EMBED', 'V2'] as const;
export type WelcomeLayout = (typeof WELCOME_LAYOUTS)[number];

export const CARD_BACKGROUNDS = ['KOTBO', 'LIGHT', 'DARK', 'CUSTOM'] as const;
export type CardBackground = (typeof CARD_BACKGROUNDS)[number];

export const MAX_WELCOME_TEXTS = 10;
export const MAX_WELCOME_BUTTONS = 5;

export type WelcomeButton = { label: string; url: string; emoji: string | null };

export function normalizeLayout(value: unknown): WelcomeLayout {
  return WELCOME_LAYOUTS.includes(value as WelcomeLayout) ? (value as WelcomeLayout) : 'TEXT';
}

export function normalizeCardBackground(value: unknown): CardBackground {
  return CARD_BACKGROUNDS.includes(value as CardBackground) ? (value as CardBackground) : 'KOTBO';
}

/** `#rrggbb` uniquement : la valeur finit dans un fillStyle de canvas. */
export function normalizeHexColor(value: unknown): string | null {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : null;
}

/**
 * Texte de bienvenue tiré au hasard parmi le texte principal et les variantes.
 * Les textes vides sont écartés ; `''` si aucun ne reste (carte seule).
 */
export function pickWelcomeText(primary: string, extras: readonly string[], rand: () => number = Math.random): string {
  const pool = [primary, ...extras].map((text) => text.trim()).filter((text) => text.length > 0);
  if (pool.length === 0) return '';
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))];
}

/** Emoji Unicode ou personnalisé `<:nom:id>` / `<a:nom:id>` ; tout le reste est refusé. */
export function normalizeButtonEmoji(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^<a?:\w{2,32}:\d{17,20}>$/.test(trimmed)) return trimmed;
  // Au plus quelques points de code : un emoji, pas un mot.
  return /\p{Extended_Pictographic}/u.test(trimmed) && [...trimmed].length <= 8 ? trimmed : null;
}

/** Boutons lien du message de bienvenue, issus d'un JSON non fiable. */
export function parseWelcomeButtons(raw: unknown): WelcomeButton[] {
  if (!Array.isArray(raw)) return [];
  const out: WelcomeButton[] = [];
  for (const item of raw) {
    if (out.length >= MAX_WELCOME_BUTTONS) break;
    if (!item || typeof item !== 'object') continue;
    const { label, url, emoji } = item as Record<string, unknown>;
    if (typeof label !== 'string' || typeof url !== 'string') continue;
    const cleanLabel = label.trim().slice(0, 80);
    const cleanUrl = url.trim();
    if (!cleanLabel || !/^https?:\/\/\S+$/i.test(cleanUrl) || cleanUrl.length > 512) continue;
    out.push({ label: cleanLabel, url: cleanUrl, emoji: normalizeButtonEmoji(emoji) });
  }
  return out;
}

export type CardPalette = { from: string; to: string; title: string; name: string; subtitle: string; border: string; glow: string };

/** Couleurs de la carte selon le fond choisi ; le texte s'adapte à la clarté du fond. */
export function cardPalette(background: CardBackground, customColor: string | null): CardPalette {
  const dark = { title: '#ffffff', name: '#57f287', subtitle: '#b8bcc8' };
  if (background === 'LIGHT') {
    return { from: '#f4f5f7', to: '#e5e7eb', title: '#111827', name: '#047857', subtitle: '#4b5563', border: 'rgba(88, 101, 242, 0.35)', glow: 'rgba(88, 101, 242, 0.08)' };
  }
  if (background === 'DARK') {
    return { from: '#0b0e14', to: '#0b0e14', ...dark, border: 'rgba(255, 255, 255, 0.12)', glow: 'rgba(0, 0, 0, 0)' };
  }
  if (background === 'CUSTOM' && customColor) {
    const r = parseInt(customColor.slice(1, 3), 16);
    const g = parseInt(customColor.slice(3, 5), 16);
    const b = parseInt(customColor.slice(5, 7), 16);
    const light = (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
    return light
      ? { from: customColor, to: customColor, title: '#111827', name: '#065f46', subtitle: '#374151', border: 'rgba(0, 0, 0, 0.2)', glow: 'rgba(0, 0, 0, 0)' }
      : { from: customColor, to: customColor, ...dark, border: 'rgba(255, 255, 255, 0.2)', glow: 'rgba(0, 0, 0, 0)' };
  }
  return { from: '#0b0e14', to: '#161a29', ...dark, border: 'rgba(88, 101, 242, 0.3)', glow: 'rgba(88, 101, 242, 0.15)' };
}
