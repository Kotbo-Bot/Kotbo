/**
 * Studio : fabrique des emojis à assembler (texte, badge) dans le navigateur.
 *
 * Discord n'a pas d'emoji plus large que carré : un mot ou un badge devient
 * donc une rangée d'emojis collés les uns aux autres, que l'on poste d'un bloc
 * (`<:a_0:1><:a_1:2>`). Le dessin et la découpe se font ici, l'envoi passe par
 * `uploadGuildEmoji`.
 */
/** Côté d'une tuile. Discord réduit à 48 px à l'affichage : 128 reste net sur écran dense. */
export const TILE = 128;
/** Plafond de Discord, redit ici pour que ce module reste pur (guild.ts tire tout le store). */
const EMOJI_MAX_BYTES = 256 * 1024;

/** Même règle que `sanitizeEmojiName` (api/guild.ts) : `\w{2,32}`, accents retirés. */
function cleanName(raw: string): string {
  return raw.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\w]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
}
/** Garde-fou : un badge de plus de 12 emojis ne tient plus sur une ligne de message. */
export const MAX_TILES = 12;

export type BadgeShape = 'pill' | 'rounded' | 'square';

export interface StudioStyle {
  text: string;
  color: string;
  background: string;
  font: string;
  shape: BadgeShape;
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

/** Largeur du badge en tuiles : une tuile de marge de chaque côté du texte. */
export function badgeTileCount(textWidthPx: number): number {
  return Math.min(MAX_TILES, Math.max(2, Math.ceil((textWidthPx + TILE * 0.6) / TILE)));
}

function newCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return [canvas, canvas.getContext('2d')!];
}

function cut(source: HTMLCanvasElement, count: number): HTMLCanvasElement[] {
  return Array.from({ length: count }, (_, i) => {
    const [tile, ctx] = newCanvas(TILE, TILE);
    ctx.drawImage(source, i * TILE, 0, TILE, TILE, 0, 0, TILE, TILE);
    return tile;
  });
}

/** Un caractère par tuile, centré, sur fond transparent ou uni. */
export function renderTextTiles(style: StudioStyle): HTMLCanvasElement[] {
  return textGlyphs(style.text).map((glyph) => {
    const [canvas, ctx] = newCanvas(TILE, TILE);
    if (style.background !== 'transparent') {
      ctx.fillStyle = style.background;
      ctx.fillRect(0, 0, TILE, TILE);
    }
    ctx.fillStyle = style.color;
    ctx.font = `700 ${Math.round(TILE * 0.8)}px ${style.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(glyph, TILE / 2, TILE / 2 + TILE * 0.04);
    return canvas;
  });
}

/** Une pastille dessinée d'un seul tenant, puis découpée : les jonctions restent invisibles. */
export function renderBadgeTiles(style: StudioStyle): HTMLCanvasElement[] {
  const label = style.text.trim();
  const [probe, pctx] = newCanvas(1, 1);
  void probe;
  const fontSize = Math.round(TILE * 0.5);
  pctx.font = `700 ${fontSize}px ${style.font}`;
  const count = badgeTileCount(pctx.measureText(label).width);

  const width = count * TILE;
  const height = Math.round(TILE * 0.74);
  const top = (TILE - height) / 2;
  const [wide, ctx] = newCanvas(width, TILE);

  const radius = style.shape === 'pill' ? height / 2 : style.shape === 'rounded' ? height * 0.22 : 0;
  ctx.fillStyle = style.background;
  ctx.beginPath();
  ctx.roundRect(0, top, width, height, radius);
  ctx.fill();

  ctx.fillStyle = style.color;
  ctx.font = `700 ${fontSize}px ${style.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, width / 2, TILE / 2 + TILE * 0.02, width - TILE * 0.4);
  return cut(wide, count);
}

/** PNG de la tuile, ou une erreur si Discord le refuserait (256 Ko). */
export async function tileToFile(tile: HTMLCanvasElement, name: string): Promise<File> {
  const blob = await new Promise<Blob | null>((resolve) => tile.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('canvas');
  if (blob.size > EMOJI_MAX_BYTES) throw new Error('too-big');
  return new File([blob], `${name}.png`, { type: 'image/png' });
}
