/** Stickers du Studio : calques (images, textes) posés librement sur un carré transparent, à la taille qu'attend Discord. */
import { escapeXml } from '@kotbo/shared/studio';
import { BANNER_FONT } from './banner';

export const STICKER_SIZE = 320;
export const STICKER_MAX_BYTES = 512 * 1024;
export const STICKER_MAX_LAYERS = 20;

export type StickerLayer = {
  id: string;
  kind: 'text' | 'image';
  /** Centre du calque, en px sur le carré de 320. */
  x: number;
  y: number;
  /** Degrés, sens horaire. */
  rot: number;
  opacity: number;
  hidden: boolean;
  /** Texte : contenu, couleurs et corps de police. */
  text: string;
  color: string;
  outline: string;
  size: number;
  /** Texte : seconde couleur d'un dégradé vertical, vide pour une couleur unie. */
  color2: string;
  /** Ombre portée (couleur, vide = aucune) et flou en px, pour tous les calques. */
  shadow: string;
  blur: number;
  /** Image : data URL et dimensions affichées. */
  src: string;
  w: number;
  h: number;
};

let counter = 0;

export function newStickerLayer(kind: StickerLayer['kind'], patch: Partial<StickerLayer> = {}): StickerLayer {
  return {
    id: `l${Date.now().toString(36)}${counter++}`,
    kind,
    x: STICKER_SIZE / 2,
    y: STICKER_SIZE / 2,
    rot: 0,
    opacity: 1,
    hidden: false,
    text: '',
    color: '#ffffff',
    outline: '#111827',
    size: 90,
    color2: '',
    shadow: '',
    blur: 0,
    src: '',
    w: 0,
    h: 0,
    ...patch,
  };
}

/** Un calque sans contenu n'est pas dessiné (texte vide, image absente, masqué). */
export const isDrawable = (l: StickerLayer): boolean => !l.hidden && (l.kind === 'text' ? l.text.trim() !== '' : l.src !== '');

/** Définitions SVG (dégradé, filtre) d'un calque ; l'id vient du calque pour rester unique. */
function layerDefs(l: StickerLayer): string {
  let defs = '';
  if (l.kind === 'text' && l.color2) {
    defs += `<linearGradient id="g-${l.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${escapeXml(l.color)}"/><stop offset="1" stop-color="${escapeXml(l.color2)}"/></linearGradient>`;
  }
  if (l.blur > 0 || l.shadow) {
    defs +=
      `<filter id="f-${l.id}" x="-40%" y="-40%" width="180%" height="180%">` +
      (l.blur > 0 ? `<feGaussianBlur stdDeviation="${l.blur}"/>` : '') +
      (l.shadow ? `<feDropShadow dx="4" dy="4" stdDeviation="4" flood-color="${escapeXml(l.shadow)}" flood-opacity="0.8"/>` : '') +
      `</filter>`;
  }
  return defs;
}

function layerSvg(l: StickerLayer): string {
  const filter = l.blur > 0 || l.shadow ? ` filter="url(#f-${l.id})"` : '';
  const transform = l.rot ? ` transform="rotate(${l.rot} ${l.x} ${l.y})"` : '';
  const opacity = l.opacity < 1 ? ` opacity="${l.opacity}"` : '';
  if (l.kind === 'image') {
    return `<image href="${escapeXml(l.src)}" x="${l.x - l.w / 2}" y="${l.y - l.h / 2}" width="${l.w}" height="${l.h}" preserveAspectRatio="none"${transform}${opacity}${filter}/>`;
  }
  return (
    `<text x="${l.x}" y="${l.y + l.size * 0.35}" text-anchor="middle" font-family="${BANNER_FONT}" font-size="${l.size}" font-weight="800" ` +
    `fill="${l.color2 ? `url(#g-${l.id})` : escapeXml(l.color)}" stroke="${escapeXml(l.outline)}" stroke-width="${l.size * 0.18}" stroke-linejoin="round" paint-order="stroke"${transform}${opacity}${filter}>${escapeXml(l.text.trim())}</text>`
  );
}

/** Le premier calque de la liste est le plus bas, le dernier est au-dessus. */
export function buildStickerSvg(layers: StickerLayer[]): string {
  const size = STICKER_SIZE;
  const drawn = layers.filter(isDrawable);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<defs>${drawn.map(layerDefs).join('')}</defs>` +
    drawn.map(layerSvg).join('') +
    `</svg>`
  );
}
