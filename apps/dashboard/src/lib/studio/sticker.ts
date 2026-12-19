/** Stickers du Studio : image et texte sur un carré transparent, à la taille qu'attend Discord. */
import { escapeXml } from '@kotbo/shared/studio';
import { BANNER_FONT } from './banner';

export const STICKER_SIZE = 320;
export const STICKER_MAX_BYTES = 512 * 1024;

export type StickerStyle = {
  text: string;
  /** Data URL, vide pour un sticker de texte seul. */
  image: string;
  color: string;
  outline: string;
};

export function buildStickerSvg(style: StickerStyle, fontSize: number): string {
  const size = STICKER_SIZE;
  const text = style.text.trim();
  // Avec une image, le texte se place en bas et lui laisse le reste.
  const imageHeight = text ? size - fontSize * 1.2 : size;
  const y = style.image ? size - fontSize * 0.3 : size / 2 + fontSize * 0.35;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    (style.image
      ? `<image href="${escapeXml(style.image)}" width="${size}" height="${imageHeight}" preserveAspectRatio="xMidYMid meet"/>`
      : '') +
    (text
      ? `<text x="${size / 2}" y="${y}" text-anchor="middle" font-family="${BANNER_FONT}" font-size="${fontSize}" font-weight="800" ` +
        `fill="${escapeXml(style.color)}" stroke="${escapeXml(style.outline)}" stroke-width="${fontSize * 0.18}" stroke-linejoin="round" paint-order="stroke">${escapeXml(text)}</text>`
      : '') +
    `</svg>`
  );
}
