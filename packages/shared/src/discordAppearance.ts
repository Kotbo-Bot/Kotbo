/**
 * Apparence des messages que le bot pose sur Discord, réglée par le staff : couleur,
 * emoji et texte d'un bouton, couleur et image d'un embed.
 *
 * Partagé par les modules qui en proposent (rôles-boutons, loterie) et par le dashboard
 * qui les valide avant l'envoi. Une valeur que Discord refuserait fait échouer tout le
 * message : chaque lecture la rejette au lieu de la laisser passer.
 */

/** Couleurs d'un bouton Discord qui déclenche une action (le style « lien » n'en déclenche pas). */
export const DISCORD_BUTTON_STYLES = ['secondary', 'primary', 'success', 'danger'] as const;
export type DiscordButtonStyle = (typeof DISCORD_BUTTON_STYLES)[number];

/** Limite Discord du texte d'un bouton. */
export const DISCORD_BUTTON_LABEL_MAX = 80;
/** Un emoji Unicode, ou `<:nom:id>` d'un emoji de serveur. */
export const DISCORD_BUTTON_EMOJI_MAX = 64;
export const EMBED_IMAGE_URL_MAX = 500;

/** Apparence d'un bouton ; chaque champ absent garde la valeur par défaut du module. */
export type DiscordButtonLook = {
  label?: string;
  emoji?: string;
  style?: DiscordButtonStyle;
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** La couleur écrite, ou `null` si ce n'en est pas une. */
export function parseDiscordButtonStyle(value: unknown): DiscordButtonStyle | null {
  return DISCORD_BUTTON_STYLES.includes(value as DiscordButtonStyle) ? (value as DiscordButtonStyle) : null;
}

/**
 * Texte facultatif : absent ou vide = `undefined` (valeur par défaut), trop long ou d'un
 * autre type = `null` (invalide).
 */
function optionalText(value: unknown, max: number): string | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  return trimmed.length <= max ? trimmed : null;
}

/**
 * Lit l'apparence d'un bouton. Absente ou vide : `{}`, le bouton garde son apparence par
 * défaut. `null` quand un champ est invalide. Seuls les champs connus sont gardés.
 */
export function readDiscordButtonLook(value: unknown): DiscordButtonLook | null {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;

  const label = optionalText(source.label, DISCORD_BUTTON_LABEL_MAX);
  const emoji = optionalText(source.emoji, DISCORD_BUTTON_EMOJI_MAX);
  if (label === null || emoji === null) return null;
  const style = source.style === undefined || source.style === null || source.style === ''
    ? undefined
    : parseDiscordButtonStyle(source.style);
  if (style === null) return null;

  return {
    ...(label ? { label } : {}),
    ...(emoji ? { emoji } : {}),
    ...(style ? { style } : {}),
  };
}

/** Hexadécimal à six chiffres, rendu en majuscules ; `null` sinon. */
export function readEmbedColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return HEX_COLOR.test(trimmed) ? trimmed.toUpperCase() : null;
}

/** Discord n'affiche une image d'embed qu'en HTTPS ; `null` pour toute autre adresse. */
export function readEmbedImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > EMBED_IMAGE_URL_MAX) return null;
  try {
    return new URL(trimmed).protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}
