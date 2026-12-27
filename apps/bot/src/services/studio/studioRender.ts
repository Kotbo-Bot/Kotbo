/** Rendu serveur du Studio : mêmes SVG que le dashboard, dessinés par @napi-rs/canvas. */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts, loadImage, type Canvas } from '@napi-rs/canvas';
import {
  badgeMetrics,
  buildBadgeSvg,
  buildGlyphSvgs,
  buildRoleIconSvg,
  defaultBadge,
  defaultGlyph,
  defaultShape,
  ICON_SIZE,
  newLayer,
  solid,
  tagBadge,
  TILE,
  type Cap,
  type FillSpec,
  type IconPosition,
  type IconSet,
  type RoleShape,
} from '@kotbo/shared/studio';
import { encodeCanvas } from '../../utils/canvasEncode.js';

// Polices embarquées : l'image Docker n'a ni Arial ni Impact.
export const STUDIO_FONTS = ['poppins', 'kanit', 'lato', 'barlow', 'arvo', 'ptserif', 'spacemono'] as const;
export type StudioFont = (typeof STUDIO_FONTS)[number];

const FONT_DIR = fileURLToPath(new URL('../../../assets/rank-fonts/', import.meta.url));
export const family = (font: StudioFont) => `Studio ${font}`;
let fontsReady = false;

export function registerFonts(): void {
  if (fontsReady) return;
  for (const font of STUDIO_FONTS) GlobalFonts.registerFromPath(`${FONT_DIR}${font}.ttf`, family(font));
  fontsReady = true;
}

let icons: IconSet | null = null;
export function studioIcons(): IconSet {
  return (icons ??= createRequire(import.meta.url)('@kotbo/shared/studio/icons.json') as IconSet);
}

export interface StudioOptions {
  style: 'badge' | 'tag' | 'text';
  text: string;
  font?: StudioFont;
  color?: string;
  color2?: string;
  background?: string;
  background2?: string;
  shape?: Cap;
  /** Nom Lucide, ou `none` pour un badge sans icône. */
  icon?: string;
  icon_position?: IconPosition;
}

const fill = (a: string, b?: string): FillSpec => (b ? { mode: 'gradient', a, b, angle: 0 } : solid(a));

/**
 * Le moteur SVG de Skia ignore `dominant-baseline` : sans cette reprise, le
 * texte est posé sur sa ligne de base, donc trop haut.
 */
export function centerText(svg: string): string {
  return svg.replace(
    /(?:y="([\d.]+)" )?text-anchor="middle" dominant-baseline="central"([^>]*?)font-size="([\d.]+)"/g,
    (_, y, between, size) => `y="${Number(y ?? 0) + Number(size) * 0.35}" text-anchor="middle"${between}font-size="${size}"`,
  );
}

async function draw(svg: string, width: number): Promise<Canvas> {
  const canvas = createCanvas(width, TILE);
  canvas.getContext('2d').drawImage(await loadImage(Buffer.from(centerText(svg))), 0, 0, width, TILE);
  return canvas;
}

async function badgeTiles(o: StudioOptions, font: StudioFont): Promise<Canvas[]> {
  const style = o.style === 'tag' ? tagBadge() : defaultBadge();
  style.text = o.text;
  style.font = family(font);
  if (o.color) style.fill = fill(o.color, o.color2);
  if (o.background) style.bgFill = fill(o.background, o.background2);
  if (o.shape) style.cap = o.shape;
  if (o.icon === 'none') style.icon.enabled = false;
  else if (o.icon) style.icon.name = o.icon;
  if (o.icon_position) style.icon.position = o.icon_position;

  const measure = createCanvas(1, 1).getContext('2d');
  measure.font = `${style.weight} ${badgeMetrics(style.heightPct).fontSize}px "${style.font}"`;
  const label = style.uppercase ? style.text.toUpperCase() : style.text;
  const { svg, count } = buildBadgeSvg(style, measure.measureText(label).width, studioIcons());
  const strip = await draw(svg, count * TILE);
  return Array.from({ length: count }, (_, i) => {
    const tile = createCanvas(TILE, TILE);
    tile.getContext('2d').drawImage(strip, i * TILE, 0, TILE, TILE, 0, 0, TILE, TILE);
    return tile;
  });
}

/** Les tuiles carrées, de gauche à droite : un emoji chacune. */
export async function renderStudioTiles(o: StudioOptions): Promise<Canvas[]> {
  registerFonts();
  const font = o.font ?? 'poppins';
  if (o.style !== 'text') return badgeTiles(o, font);
  const style = defaultGlyph();
  style.text = o.text;
  style.font = family(font);
  if (o.color) style.fill = fill(o.color, o.color2);
  if (o.background) {
    style.bgEnabled = true;
    style.bgFill = fill(o.background, o.background2);
  }
  return Promise.all(buildGlyphSvgs(style).map((svg) => draw(svg, TILE)));
}

export interface RoleIconOptions {
  shape?: RoleShape;
  /** Fond de la forme. */
  background?: string;
  background2?: string;
  /** Couleur de l'icône ou du texte. */
  color?: string;
  color2?: string;
  /** Nom Lucide, ou `none`. */
  icon?: string;
  text?: string;
  font?: StudioFont;
}

/** Une forme et un seul calque : le texte s'il y en a un, sinon l'icône. */
export async function renderRoleIcon(o: RoleIconOptions): Promise<Canvas> {
  registerFonts();
  const shape = defaultShape();
  if (o.shape) shape.type = o.shape;
  if (o.background) shape.fill = fill(o.background, o.background2);
  // Sans forme derrière, le motif occupe tout le cadre.
  const size = shape.type === 'none' ? 220 : 130;
  const patch = { size, ...(o.color ? { fill: fill(o.color, o.color2) } : {}) };
  const layer = o.text
    ? newLayer('text', { ...patch, text: o.text, font: family(o.font ?? 'poppins') })
    : o.icon === 'none'
      ? null
      : newLayer('icon', { ...patch, name: o.icon ?? 'crown' });
  const svg = buildRoleIconSvg(shape, layer ? [layer] : [], studioIcons());
  const canvas = createCanvas(ICON_SIZE, ICON_SIZE);
  canvas.getContext('2d').drawImage(await loadImage(Buffer.from(centerText(svg))), 0, 0);
  return canvas;
}

/** La rangée collée, telle que Discord l'affichera : sert d'aperçu. */
export async function previewStrip(tiles: Canvas[]): Promise<Buffer> {
  const strip = createCanvas(tiles.length * TILE, TILE);
  const ctx = strip.getContext('2d');
  ctx.fillStyle = '#313338';
  ctx.fillRect(0, 0, strip.width, TILE);
  tiles.forEach((tile, i) => ctx.drawImage(tile, i * TILE, 0));
  return encodeCanvas(strip, 'png');
}
