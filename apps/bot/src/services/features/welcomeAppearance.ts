/**
 * Apparence du message de bienvenue : tirage du texte, boutons, fond de la carte.
 * La palette et le dessin de la carte vivent dans `@kotbo/shared/welcomeCard`.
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

export { cardPalette, type CardPalette } from '@kotbo/shared/welcomeCard';
