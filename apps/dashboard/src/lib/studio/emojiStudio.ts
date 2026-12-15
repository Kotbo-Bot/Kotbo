/**
 * Studio : fabrique des emojis à assembler (texte, badge).
 *
 * Discord n'a pas d'emoji plus large que carré : un mot ou un badge devient
 * donc une rangée d'emojis collés les uns aux autres, que l'on poste d'un bloc
 * (`<:a_0:1><:a_1:2>`). Ce module ne fait que du calcul et du SVG, sans DOM :
 * le dessin en PNG et la découpe sont dans render.ts, l'envoi passe par
 * `uploadGuildEmoji`.
 */
import { escapeXml, gradientDef, paint, solid, type FillSpec, type IconSet } from './roleIcon';

/** Côté d'une tuile. Discord réduit à 48 px à l'affichage : 128 reste net sur écran dense. */
export const TILE = 128;
/** Garde-fou : un badge de plus de 12 emojis ne tient plus sur une ligne de message. */
export const MAX_TILES = 12;

/** Même règle que `sanitizeEmojiName` (api/guild.ts) : `\w{2,32}`, accents retirés. */
function cleanName(raw: string): string {
  return raw.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\w]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
}

/** Une tuile par caractère visible : les espaces ne consomment pas d'emplacement. */
export function textGlyphs(text: string): string[] {
  return [...text.trim()].filter((c) => c.trim() !== '').slice(0, MAX_TILES);
}

/** `prefix_0`, `prefix_1`… : l'ordre se lit dans le nom, comme dans la référence. */
export function tileNames(prefix: string, count: number): string[] {
  const base = cleanName(prefix) || 'studio';
  // Discord limite le nom à 32 caractères : on garde de la place pour « _11 ».
  return Array.from({ length: count }, (_, i) => `${base.slice(0, 28)}_${i}`);
}

/** Le bloc à coller : les mentions bout à bout, sans espace. */
export function mentionBlock(created: Array<{ id: string; name: string; animated?: boolean }>): string {
  return created.map((e) => `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`).join('');
}

/** Largeur du contenu en tuiles, bornée. */
export function badgeTileCount(contentWidthPx: number): number {
  return Math.min(MAX_TILES, Math.max(2, Math.ceil(contentWidthPx / TILE)));
}

// --- Réglages -----------------------------------------------------------------

export type Cap = 'round' | 'chevron' | 'arrow' | 'notch' | 'zigzag' | 'ticket';
export type IconPosition = 'left' | 'right' | 'both';

interface TextLook {
  text: string;
  font: string;
  weight: 400 | 700 | 900;
  italic: boolean;
  fill: FillSpec;
  shadow: boolean;
}

export interface BadgeStyle extends TextLook {
  uppercase: boolean;
  /** Espacement des lettres, en px d'une tuile de 128. */
  letterSpacing: number;
  bgFill: FillSpec;
  /** Rayon des coins en % de la demi-hauteur (forme « round ») : 0 carré, 100 pastille. */
  radius: number;
  cap: Cap;
  /** Hauteur du badge en % de la tuile. */
  heightPct: number;
  borderColor: string;
  borderWidth: number;
  icon: { enabled: boolean; name: string; fill: FillSpec; position: IconPosition; filled: boolean };
}

export interface GlyphStyle extends TextLook {
  /** Contour de la lettre. */
  outlineColor: string;
  outlineWidth: number;
  /** Fond uni derrière chaque lettre ; sinon transparent. */
  bgEnabled: boolean;
  bgFill: FillSpec;
  /** Taille de la lettre en % de la tuile. */
  sizePct: number;
}

export function defaultBadge(): BadgeStyle {
  return {
    text: 'Kotbo.fr',
    font: 'Arial, sans-serif',
    weight: 700,
    italic: false,
    fill: solid('#ffffff'),
    shadow: false,
    uppercase: false,
    letterSpacing: 0,
    bgFill: solid('#5865f2'),
    radius: 100,
    cap: 'round',
    heightPct: 74,
    borderColor: '#ffffff',
    borderWidth: 0,
    icon: { enabled: true, name: 'badge-check', fill: solid('#ffffff'), position: 'left', filled: false },
  };
}

/** Style « tag de serveur » : petite pastille sombre, icône colorée, quatre lettres. */
export function tagBadge(): BadgeStyle {
  return {
    ...defaultBadge(),
    text: 'JAAJ',
    uppercase: true,
    radius: 30,
    bgFill: solid('#1f2330'),
    fill: solid('#ffffff'),
    icon: { enabled: true, name: 'gem', fill: solid('#5b8cff'), position: 'left', filled: true },
  };
}

export function defaultGlyph(): GlyphStyle {
  return {
    text: 'Kotbo',
    font: 'Arial, sans-serif',
    weight: 900,
    italic: false,
    fill: { mode: 'gradient', a: '#5865f2', b: '#eb459e', angle: 90 },
    shadow: false,
    outlineColor: '#000000',
    outlineWidth: 0,
    bgEnabled: false,
    bgFill: solid('#1e1f22'),
    sizePct: 80,
  };
}

// --- Dessin -------------------------------------------------------------------

const textAttrs = (s: TextLook, size: number) =>
  `font-family="${escapeXml(s.font)}" font-weight="${s.weight}" font-style="${s.italic ? 'italic' : 'normal'}" font-size="${size}"`;

const shadowFilter = (id: string) =>
  `<filter id="${id}" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#000" flood-opacity="0.5"/></filter>`;

/** Contour du badge sur [0,w]×[top,top+h], selon la forme des extrémités. */
export function badgeBodyPath(cap: Cap, w: number, top: number, h: number, radius: number): string {
  const bot = top + h;
  const mid = top + h / 2;
  const n = h * 0.4;
  switch (cap) {
    case 'chevron':
      return `M${n} ${top}H${w - n}L${w} ${mid}L${w - n} ${bot}H${n}L0 ${mid}Z`;
    case 'arrow':
      return `M0 ${top}H${w - n}L${w} ${mid}L${w - n} ${bot}H0Z`;
    case 'notch':
      return `M0 ${top}H${w}L${w - n} ${mid}L${w} ${bot}H0L${n} ${mid}Z`;
    case 'zigzag': {
      const teeth = 4;
      const step = h / teeth;
      const depth = h * 0.12;
      const right = Array.from({ length: teeth }, (_, i) => `L${w - depth} ${top + step * i + step / 2}L${w} ${top + step * (i + 1)}`).join('');
      const left = Array.from({ length: teeth }, (_, i) => `L${depth} ${bot - step * i - step / 2}L0 ${bot - step * (i + 1)}`).join('');
      return `M0 ${top}H${w}${right}H0${left}Z`;
    }
    case 'ticket': {
      const r = h / 2;
      return `M0 ${top}H${w}A${r} ${r} 0 0 0 ${w} ${bot}H0A${r} ${r} 0 0 0 0 ${top}Z`;
    }
    case 'round': {
      const rx = (h / 2) * (Math.min(100, Math.max(0, radius)) / 100);
      return `M${rx} ${top}H${w - rx}A${rx} ${rx} 0 0 1 ${w} ${top + rx}V${bot - rx}A${rx} ${rx} 0 0 1 ${w - rx} ${bot}H${rx}A${rx} ${rx} 0 0 1 0 ${bot - rx}V${top + rx}A${rx} ${rx} 0 0 1 ${rx} ${top}Z`;
    }
  }
}

/** Hauteur du badge et corps du texte : la mesure du texte (render.ts) doit utiliser le même corps. */
export function badgeMetrics(heightPct: number): { h: number; fontSize: number } {
  const h = Math.round((TILE * Math.min(100, Math.max(30, heightPct))) / 100);
  return { h, fontSize: Math.round(h * 0.5) };
}

export interface BadgeLayout {
  svg: string;
  count: number;
}

/**
 * Badge d'un seul tenant, prêt à être découpé en `count` tuiles.
 * `textWidth` est la largeur mesurée du texte (voir render.ts) : le calcul reste ici, la mesure dépend du navigateur.
 */
export function buildBadgeSvg(style: BadgeStyle, textWidth: number, icons: IconSet): BadgeLayout {
  const { h, fontSize } = badgeMetrics(style.heightPct);
  const top = (TILE - h) / 2;
  const pad = h * 0.4;
  const iconSize = h * 0.52;
  const gap = h * 0.2;
  const hasIcon = style.icon.enabled && !!icons[style.icon.name];
  const iconCount = hasIcon ? (style.icon.position === 'both' ? 2 : 1) : 0;
  const content = textWidth + iconCount * (iconSize + gap);
  const count = badgeTileCount(content + pad * 2);
  const w = count * TILE;

  // Le contenu (icônes + texte) est centré en bloc dans le badge.
  let x = (w - content) / 2;
  const items: string[] = [];
  const icon = (at: number) => {
    const k = iconSize / 24;
    return `<g transform="translate(${at} ${TILE / 2 - iconSize / 2}) scale(${k})" fill="${style.icon.filled ? paint('icon-fill', style.icon.fill) : 'none'}" stroke="${paint('icon-fill', style.icon.fill)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icons[style.icon.name]}</g>`;
  };
  if (hasIcon && style.icon.position !== 'right') {
    items.push(icon(x));
    x += iconSize + gap;
  }
  const label = style.uppercase ? style.text.toUpperCase() : style.text;
  items.push(
    `<text x="${x + textWidth / 2}" y="${TILE / 2}" text-anchor="middle" dominant-baseline="central" ${textAttrs(style, fontSize)} letter-spacing="${style.letterSpacing}" fill="${paint('text-fill', style.fill)}">${escapeXml(label)}</text>`,
  );
  x += textWidth;
  if (hasIcon && style.icon.position !== 'left') {
    x += gap;
    items.push(icon(x));
  }

  const defs = gradientDef('bg-fill', style.bgFill) + gradientDef('text-fill', style.fill) + gradientDef('icon-fill', style.icon.fill) + (style.shadow ? shadowFilter('shadow') : '');
  const stroke = style.borderWidth > 0 ? `stroke="${escapeXml(style.borderColor)}" stroke-width="${style.borderWidth}" stroke-linejoin="round"` : '';
  // La bordure est dessinée dedans : une bordure qui déborde serait rognée à la coupe des tuiles.
  const inset = style.borderWidth / 2;
  const body = `<path d="${badgeBodyPath(style.cap, w - inset * 2, top + inset, h - inset * 2, style.radius)}" transform="translate(${inset} 0)" fill="${paint('bg-fill', style.bgFill)}" ${stroke}/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${TILE}" viewBox="0 0 ${w} ${TILE}"><defs>${defs}</defs><g${style.shadow ? ' filter="url(#shadow)"' : ''}>${body}${items.join('')}</g></svg>`;
  return { svg, count };
}

/** Une lettre par tuile, centrée. */
export function buildGlyphSvgs(style: GlyphStyle): string[] {
  const defs = gradientDef('text-fill', style.fill) + gradientDef('bg-fill', style.bgFill) + (style.shadow ? shadowFilter('shadow') : '');
  const size = Math.round((TILE * Math.min(100, Math.max(30, style.sizePct))) / 100);
  return textGlyphs(style.text).map((glyph) => {
    const bg = style.bgEnabled ? `<rect width="${TILE}" height="${TILE}" fill="${paint('bg-fill', style.bgFill)}"/>` : '';
    const outline = style.outlineWidth > 0 ? ` stroke="${escapeXml(style.outlineColor)}" stroke-width="${style.outlineWidth}" paint-order="stroke" stroke-linejoin="round"` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}" viewBox="0 0 ${TILE} ${TILE}"><defs>${defs}</defs>${bg}<text x="${TILE / 2}" y="${TILE / 2 + TILE * 0.03}" text-anchor="middle" dominant-baseline="central" ${textAttrs(style, size)} fill="${paint('text-fill', style.fill)}"${outline}${style.shadow ? ' filter="url(#shadow)"' : ''}>${escapeXml(glyph)}</text></svg>`;
  });
}

// --- Bibliothèque --------------------------------------------------------------

export interface LibraryEmoji {
  id: string;
  name: string;
  animated: boolean;
  url: string;
  mention: string;
}

/**
 * Regroupe `prefixe_0`, `prefixe_1`… (deux tuiles ou plus, indices consécutifs
 * depuis 0) en un bloc que l'on recopie d'un geste ; le reste reste isolé.
 */
export function groupEmojis(emojis: LibraryEmoji[]): { groups: Array<{ prefix: string; tiles: LibraryEmoji[] }>; singles: LibraryEmoji[] } {
  const byPrefix = new Map<string, Array<{ index: number; emoji: LibraryEmoji }>>();
  const loose: LibraryEmoji[] = [];
  for (const emoji of emojis) {
    const hit = emoji.name.match(/^(.+)_(\d{1,2})$/);
    if (!hit) {
      loose.push(emoji);
      continue;
    }
    const list = byPrefix.get(hit[1]) ?? [];
    list.push({ index: Number(hit[2]), emoji });
    byPrefix.set(hit[1], list);
  }
  const groups: Array<{ prefix: string; tiles: LibraryEmoji[] }> = [];
  const singles = [...loose];
  for (const [prefix, list] of byPrefix) {
    list.sort((a, b) => a.index - b.index);
    const consecutive = list.length >= 2 && list.every((item, i) => item.index === i);
    if (consecutive) groups.push({ prefix, tiles: list.map((item) => item.emoji) });
    else singles.push(...list.map((item) => item.emoji));
  }
  return { groups, singles };
}
