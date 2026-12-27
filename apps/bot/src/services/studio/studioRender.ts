/** Rendu serveur du Studio : mêmes SVG que le dashboard, dessinés par @napi-rs/canvas. */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts, loadImage, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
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
  type BadgeStyle,
  type FillSpec,
  type GlyphStyle,
  type IconPosition,
  type IconSet,
  type ShadowSpec,
  type ShapeSpec,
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
  icon_color?: string;
  icon_color2?: string;
  icon_filled?: boolean;
  /** Graisse et italique simulés : les polices embarquées n'ont qu'un style. */
  heavy?: boolean;
  italic?: boolean;
  /** Angle du dégradé du texte, et du fond. */
  angle?: number;
  background_angle?: number;
  shadow?: Partial<ShadowSpec>;
  /** Badges et tags. */
  uppercase?: boolean;
  letter_spacing?: number;
  radius?: number;
  height?: number;
  border_color?: string;
  border_width?: number;
  /** Lettres. */
  outline_color?: string;
  outline_width?: number;
  size?: number;
}

const fill = (a: string, b?: string, angle = 0): FillSpec => (b ? { mode: 'gradient', a, b, angle } : solid(a));

/** Réglages communs aux badges et aux lettres. */
function applyText(style: BadgeStyle | GlyphStyle, o: StudioOptions, font: StudioFont): void {
  style.text = o.text;
  style.font = family(font);
  if (o.color) style.fill = fill(o.color, o.color2, o.angle);
  else if (o.angle !== undefined) style.fill.angle = o.angle;
}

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

function fakeStyles(svg: string, o: StudioOptions): string {
  return svg.replace(/<text x="([\d.]+)" y="([\d.]+)"([^>]*?) fill="([^"]*)"/g, (_, x, y, middle, paint) => {
    // Penché autour de la ligne du texte, pour qu'il reste centré.
    const slant = o.italic ? ` transform="matrix(1 0 -0.2 1 ${Number(y) * 0.2} 0)"` : '';
    const bold = o.heavy ? ` stroke="${paint}" stroke-width="3" stroke-linejoin="round"` : '';
    return `<text x="${x}" y="${y}"${middle}${slant} fill="${paint}"${bold}`;
  });
}

async function badgeTiles(o: StudioOptions, font: StudioFont): Promise<Canvas[]> {
  const style = o.style === 'tag' ? tagBadge() : defaultBadge();
  applyText(style, o, font);
  if (o.background) style.bgFill = fill(o.background, o.background2, o.background_angle);
  if (o.shape) style.cap = o.shape;
  if (o.uppercase !== undefined) style.uppercase = o.uppercase;
  if (o.letter_spacing !== undefined) style.letterSpacing = o.letter_spacing;
  if (o.radius !== undefined) style.radius = o.radius;
  if (o.height !== undefined) style.heightPct = o.height;
  if (o.border_color) style.borderColor = o.border_color;
  if (o.border_width !== undefined) style.borderWidth = o.border_width;
  if (o.icon === 'none') style.icon.enabled = false;
  else if (o.icon) style.icon.name = o.icon;
  if (o.icon_position) style.icon.position = o.icon_position;
  if (o.icon_color) style.icon.fill = fill(o.icon_color, o.icon_color2);
  if (o.icon_filled !== undefined) style.icon.filled = o.icon_filled;

  const measure = createCanvas(1, 1).getContext('2d');
  measure.font = `${style.weight} ${badgeMetrics(style.heightPct).fontSize}px "${style.font}"`;
  const label = style.uppercase ? style.text.toUpperCase() : style.text;
  const width = measure.measureText(label).width + style.letterSpacing * [...label].length;
  const { svg, count } = buildBadgeSvg(style, width, studioIcons());
  const strip = createCanvas(count * TILE, TILE);
  const ctx = strip.getContext('2d');
  setShadow(ctx, o.shadow);
  ctx.drawImage(await svgImage(fakeStyles(svg, o)), 0, 0);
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
  applyText(style, o, font);
  if (o.background) {
    style.bgEnabled = true;
    style.bgFill = fill(o.background, o.background2, o.background_angle);
  }
  if (o.outline_color) style.outlineColor = o.outline_color;
  if (o.outline_width !== undefined) style.outlineWidth = o.outline_width;
  if (o.size !== undefined) style.sizePct = o.size;
  return Promise.all(
    buildGlyphSvgs(style).map(async (svg) => {
      const tile = createCanvas(TILE, TILE);
      const ctx = tile.getContext('2d');
      ctx.drawImage(await svgImage(svg.replace(/<text[\s\S]*<\/text>/, '')), 0, 0);
      // L'ombre ne porte que sur la lettre, pas sur son fond.
      // Avec un contour, le très gras ferait doublon : le contour épaissit déjà.
      const letter = fakeStyles(svg.replace(/<rect [^>]*\/>/, ''), { ...o, heavy: o.heavy && !style.outlineWidth });
      setShadow(ctx, o.shadow);
      ctx.drawImage(await svgImage(letter), 0, 0);
      // Le contour d'abord, la lettre par-dessus, sans compter sur `paint-order`.
      if (style.outlineWidth > 0) {
        setShadow(ctx, { opacity: 0 });
        ctx.drawImage(await svgImage(letter.replace(/ stroke="[^"]*" stroke-width="[^"]*"/, '')), 0, 0);
      }
      return tile;
    }),
  );
}

export interface RoleLayer {
  type: 'icon' | 'text' | 'image';
  icon?: string;
  text?: string;
  /** Image déjà chargée, pour `image`. */
  image?: Image;
  font?: StudioFont;
  color?: string;
  color2?: string;
  angle?: number;
  size?: number;
  x?: number;
  y?: number;
  rotation?: number;
  opacity?: number;
  flip?: boolean;
  stroke_width?: number;
  filled?: boolean;
  shadow?: Partial<ShadowSpec>;
}

export interface RoleIconOptions {
  shape?: Partial<Omit<ShapeSpec, 'fill'>>;
  /** Fond de la forme. */
  background?: string;
  background2?: string;
  background_angle?: number;
  /** Du fond vers le dessus ; une couronne quand rien n'est donné. */
  layers?: RoleLayer[];
}

async function svgImage(svg: string): Promise<Image> {
  return loadImage(Buffer.from(centerText(svg)));
}

/** Les icônes illustrées sont des PNG embarqués, que le moteur SVG ne dessine pas. */
export const embeddedImage = (markup: string): string | undefined => /<image[^>]*href="(data:image\/[^"]+)"/.exec(markup)?.[1];

// shortcut: le moteur SVG ignore feDropShadow et <image>, d'où l'ombre et les images posées au canvas.
function setShadow(ctx: SKRSContext2D, shadow: RoleLayer['shadow']): void {
  if (!shadow) return;
  const { color = '#000000', opacity = 45, blur = 8, x = 0, y = 8 } = shadow;
  ctx.shadowColor = color + Math.round((opacity / 100) * 255).toString(16).padStart(2, '0');
  ctx.shadowBlur = blur * 2;
  ctx.shadowOffsetX = x;
  ctx.shadowOffsetY = y;
}

export async function renderRoleIcon(o: RoleIconOptions): Promise<Canvas> {
  registerFonts();
  const shape = { ...defaultShape(), ...o.shape };
  if (o.background) shape.fill = { ...fill(o.background, o.background2), angle: o.background_angle ?? 45 };
  else if (o.background_angle !== undefined) shape.fill.angle = o.background_angle;

  const canvas = createCanvas(ICON_SIZE, ICON_SIZE);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(await svgImage(buildRoleIconSvg(shape, [], {})), 0, 0);

  for (const l of o.layers ?? [{ type: 'icon' as const }]) {
    // Sans forme derrière, le motif occupe tout le cadre.
    const size = l.size ?? (shape.type === 'none' ? 220 : 130);
    const icon = l.icon ?? 'crown';
    const embedded = l.type === 'icon' ? embeddedImage(studioIcons()[icon] ?? '') : undefined;
    const image = l.type === 'image' ? l.image : embedded ? await loadImage(embedded) : undefined;
    ctx.save();
    setShadow(ctx, l.shadow);
    if (image) {
      const k = size / Math.max(image.width, image.height);
      ctx.globalAlpha = (l.opacity ?? 100) / 100;
      ctx.translate(ICON_SIZE / 2 + (l.x ?? 0), ICON_SIZE / 2 + (l.y ?? 0));
      ctx.rotate(((l.rotation ?? 0) * Math.PI) / 180);
      ctx.scale(l.flip ? -1 : 1, 1);
      ctx.drawImage(image, (-image.width * k) / 2, (-image.height * k) / 2, image.width * k, image.height * k);
    } else if (l.type !== 'image') {
      const layer = newLayer(l.type, {
        name: icon,
        text: l.text ?? '',
        font: family(l.font ?? 'poppins'),
        size,
        x: l.x ?? 0,
        y: l.y ?? 0,
        rotation: l.rotation ?? 0,
        opacity: l.opacity ?? 100,
        flipX: !!l.flip,
        strokeWidth: l.stroke_width ?? 2,
        filled: !!l.filled,
        ...(l.color ? { fill: { ...fill(l.color, l.color2), angle: l.angle ?? 0 } } : {}),
      });
      ctx.drawImage(await svgImage(buildRoleIconSvg({ ...shape, type: 'none' }, [layer], studioIcons())), 0, 0);
    }
    ctx.restore();
  }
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
