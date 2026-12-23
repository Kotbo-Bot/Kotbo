/**
 * Images et outils de dessin du livre RPG.
 *
 * Le papier, les décors et les personnages sont imprimés d'avance par
 * `scripts/rpg-grimoire/build.ts` : les tirer en direct prenderait plusieurs secondes par
 * page, bot figé. Il ne reste ici qu'à les poser et à écrire dessus.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts, loadImage, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { ensureCanvasFonts } from '../../../../utils/canvasFonts.js';
import type { FightScene } from './creatures.js';
import { dress, type Figure, type Sprite } from './finery.js';
import { canLetter, letterPath, plainText, splitName, wrapText } from './lettering.js';

const ART_DIR = fileURLToPath(new URL('../../../../../assets/rpg-grimoire/', import.meta.url));
const SERIF_FILE = fileURLToPath(new URL('../../../../../assets/rank-fonts/ptserif.ttf', import.meta.url));
const SERIF = 'Kotbo Grimoire';

export const PAGE = { width: 1200, height: 800 };
export const INK = '#3b2218';
export const RED = '#b0322a';
export const BROWN = '#7a5238';
const PAPER = '#fffaf0';
/** Largeur de plume sous laquelle le gothique se bouche sur un téléphone. */
const MIN_PEN = 2.6;
/** Inclinaison donnée à la police droite pour en faire une cursive. */
const SLANT = -0.16;

export type PageName =
  | FightScene
  | 'hero' | 'beast' | 'quests' | 'map' | 'arena' | 'raid' | 'shelf' | 'dungeon' | 'fish-book' | 'valley' | 'bestiary'
  | 'level' | 'loot' | 'wanted' | 'forge' | 'craft' | 'chapter' | 'altar' | 'guild' | 'hunt'
  | 'talents' | 'heralds' | 'war' | 'gate' | 'counter' | 'relic';
export type IconName = 'heart' | 'star' | 'bolt' | 'sword' | 'shield' | 'boot' | 'ring' | 'lock' | 'skull';
export type Gauge = { current: number; max: number };

/** Images gardées en mémoire. Le livre en compte deux cents : toutes les retenir pèserait 150 Mo. */
const MAX_IMAGES = 48;
/** De la plus anciennement servie à la plus récente. */
const images = new Map<string, Promise<{ image: Figure; sprite: Sprite }>>();

async function load(name: string): Promise<{ image: Figure; sprite: Sprite }> {
  const [figure = name, finery] = name.split('#');
  if (finery) return dress(figure, finery, art);
  const [image, sprite] = await Promise.all([readFile(`${ART_DIR}${figure}.webp`).then((file) => loadImage(file)), spriteOf(figure)]);
  return { image, sprite };
}

/** Image lue une fois puis gardée tant qu'elle sert. Une lecture ratée n'est pas retenue : la suivante réessaie. */
function art(name: string): Promise<{ image: Figure; sprite: Sprite }> {
  const loading = images.get(name) ?? load(name);
  images.delete(name);
  images.set(name, loading);
  if (images.size > MAX_IMAGES) images.delete(images.keys().next().value ?? '');
  loading.catch(() => images.delete(name));
  return loading;
}

let sprites: Promise<Record<string, Sprite>> | null = null;

/** Une page n'a pas de fiche : elle se pose au coin. */
const CORNER: Sprite = { x: 0, y: 0 };

async function spriteOf(name: string): Promise<Sprite> {
  if (name.startsWith('page-')) return CORNER;
  sprites ??= readFile(`${ART_DIR}sprites.json`, 'utf8').then((json) => JSON.parse(json) as Record<string, Sprite>);
  const sprite = (await sprites.catch((err: unknown) => {
    sprites = null;
    throw err;
  }))[name];
  if (!sprite) throw new Error(`Figurine absente du livre RPG : ${name}`);
  return sprite;
}

let fontReady = false;

function ensureSerif(): void {
  ensureCanvasFonts();
  if (fontReady) return;
  GlobalFonts.registerFromPath(SERIF_FILE, SERIF);
  fontReady = true;
}

/** Ouvre le livre à une page vierge. */
export async function openPage(name: PageName): Promise<{ canvas: Canvas; ctx: SKRSContext2D }> {
  ensureSerif();
  const { image: background } = await art(`page-${name}`);
  const canvas = createCanvas(PAGE.width, PAGE.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(background, 0, 0);
  return { canvas, ctx };
}

/** `mirrored` : la figurine regarde de l'autre côté. `shadow` : seule sa forme, dans cette couleur. */
type SpriteOptions = { scale?: number; alpha?: number; mirrored?: boolean; shadow?: string };

/** Morceau d'un décor de combat, repris comme miniature. Pris loin du pli, qui le barrerait d'une ombre. */
export async function drawVignette(ctx: SKRSContext2D, scene: FightScene, x: number, y: number, width: number, height: number): Promise<void> {
  const { image } = await art(`page-${scene}`);
  ctx.drawImage(image, 634, 606 - height, width, height, x, y, width, height);
}

/** Forme pleine d'une figurine, pour ce que le joueur n'a pas encore découvert. */
function silhouette(image: Figure, color: string): Canvas {
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, image.width, image.height);
  return canvas;
}

/** Pose une figurine, ses pieds en `(x, y)`. */
export async function drawSprite(
  ctx: SKRSContext2D,
  name: string,
  x: number,
  y: number,
  { scale = 1, alpha = 1, mirrored = false, shadow }: SpriteOptions = {},
): Promise<void> {
  const { image, sprite } = await art(name);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.scale(mirrored ? -scale : scale, scale);
  ctx.drawImage(shadow ? silhouette(image, shadow) : image, sprite.x, sprite.y);
  ctx.restore();
}

/** Portrait d'une figurine dans un médaillon rond. */
export async function drawHead(ctx: SKRSContext2D, name: string, x: number, y: number, radius: number, options: Omit<SpriteOptions, 'scale'> = {}): Promise<void> {
  const { sprite: { head } } = await art(name);
  if (!head) return;
  const scale = radius / head[2];
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.clip();
  await drawSprite(ctx, name, x - head[0] * scale * (options.mirrored ? -1 : 1), y - head[1] * scale, { ...options, scale });
  ctx.restore();
}

export const drawIcon = (ctx: SKRSContext2D, name: IconName, x: number, y: number, scale = 1): Promise<void> =>
  drawSprite(ctx, `icon-${name}`, x, y, { scale });

/** `whole` : réduire autant qu'il faut plutôt que de couper. Un nombre coupé est un nombre faux. */
type TextOptions = { color?: string; align?: 'left' | 'center' | 'right'; maxWidth?: number; whole?: boolean };

const startOf = (x: number, width: number, align: TextOptions['align']): number =>
  align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;

const serif = (px: number): string => `${px}px "${SERIF}", "Kotbo Canvas", "DejaVu Sans", sans-serif`;

/** Réduit la taille pour tenir dans la largeur, puis coupe le texte s'il est vraiment trop long. */
function fitSerif(ctx: SKRSContext2D, text: string, size: number, maxWidth: number, whole: boolean): { text: string; size: number; width: number } {
  ctx.font = serif(size);
  let width = ctx.measureText(text).width;
  if (width <= maxWidth) return { text, size, width };

  const reduced = Math.max(whole ? 0 : size * 0.6, (size * maxWidth) / width);
  ctx.font = serif(reduced);
  width = ctx.measureText(text).width;
  let shown = text;
  const chars = [...text];
  while (!whole && width > maxWidth + 0.5 && chars.length > 1) {
    chars.pop();
    shown = `${chars.join('').trimEnd()}…`;
    width = ctx.measureText(shown).width;
  }
  return { text: shown, size: reduced, width };
}

/** Écrit à la main, en italique, dans l'encre de la page. */
export function writeHand(ctx: SKRSContext2D, raw: string, x: number, y: number, size: number, options: TextOptions = {}): number {
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const { text, width } = fitSerif(ctx, plainText(raw), size, options.maxWidth ?? Infinity, options.whole ?? false);
  ctx.fillStyle = options.color ?? INK;
  ctx.translate(startOf(x, width, options.align), y);
  ctx.transform(1, 0, SLANT, 1, 0, 0);
  ctx.fillText(text, 0, 0);
  ctx.restore();
  return width;
}

/** Paragraphe écrit à la main, ligne sous ligne. `indent` : place laissée à une lettrine sur les deux premières. */
export function writeParagraph(
  ctx: SKRSContext2D,
  raw: string,
  x: number,
  y: number,
  size: number,
  { maxWidth, step, maxLines, indent = 0, color }: { maxWidth: number; step: number; maxLines: number; indent?: number; color?: string },
): void {
  const start = (line: number) => (line < 2 ? indent : 0);
  const wrapAt = (px: number): string[] => {
    ctx.font = serif(px);
    return wrapText(plainText(raw), (line) => maxWidth - start(line), (text) => ctx.measureText(text).width);
  };
  // Un texte un peu long s'écrit plus petit d'un bout à l'autre ; au-delà, il s'interrompt.
  let written = size;
  let lines = wrapAt(written);
  while (lines.length > maxLines && written > size * 0.82) lines = wrapAt(--written);
  const shown = lines.length > maxLines ? [...lines.slice(0, maxLines - 1), `${lines[maxLines - 1]}...`] : lines;
  for (const [i, line] of shown.entries()) writeHand(ctx, line, x + start(i), y + i * step, written, { color, maxWidth: maxWidth - start(i) });
}

/** `halo` : épaisseur du papier laissé autour des lettres, pour les textes posés sur un dessin. */
type TitleOptions = TextOptions & { halo?: number };

/**
 * Écrit en lettres gothiques. `pen` est la largeur de plume : une capitale en fait sept de haut.
 *
 * Un pseudo dans un autre alphabet s'écrit dans la police ordinaire, plutôt qu'avec des trous.
 */
export function writeTitle(ctx: SKRSContext2D, raw: string, x: number, y: number, pen: number, options: TitleOptions = {}): number {
  const text = plainText(raw);
  const maxWidth = options.maxWidth ?? Infinity;
  const natural = canLetter(text) ? letterPath(text, 1).width : Infinity;
  const fitted = Math.min(pen, maxWidth / Math.max(natural, 1));
  if (fitted < MIN_PEN && fitted < pen) return writeHand(ctx, text, x, y, pen * 6.4, options);

  const { path, width } = letterPath(text, fitted);
  ctx.save();
  ctx.translate(startOf(x, width, options.align), y);
  ctx.lineJoin = 'round';
  if (options.halo) {
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = options.halo;
    ctx.stroke(path);
  }
  ctx.fillStyle = options.color ?? INK;
  ctx.strokeStyle = options.color ?? INK;
  ctx.lineWidth = 0.8;
  ctx.fill(path);
  ctx.stroke(path);
  ctx.restore();
  return width;
}

/**
 * Écrit un nom sur une ligne, ou sur deux quand il faudrait trop le réduire pour qu'il tienne.
 * `y` est la ligne du bas : un nom coupé monte, sans descendre sur ce qui suit.
 */
export function writeName(ctx: SKRSContext2D, raw: string, x: number, y: number, pen: number, options: TitleOptions & { maxWidth: number }): void {
  const text = plainText(raw);
  const lines = letterPath(text, pen).width > options.maxWidth * 1.25 ? splitName(text) : [text];
  const size = lines.length > 1 ? pen * 0.86 : pen;
  for (const [i, line] of lines.entries()) writeTitle(ctx, line, x, y - (lines.length - 1 - i) * size * 9, size, options);
}

/** Chiffre de dégâts peint en rouge, cerné d'encre puis de papier. */
export function paintNumber(ctx: SKRSContext2D, text: string, x: number, y: number, pen: number, color = '#d42a1e'): void {
  const { path, width } = letterPath(text, pen);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.07);
  ctx.translate(-width / 2, 0);
  ctx.lineJoin = 'round';
  for (const [outline, thickness] of [[PAPER, pen * 1.8], [INK, pen * 0.75]] as const) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = thickness;
    ctx.stroke(path);
  }
  ctx.fillStyle = color;
  ctx.fill(path);
  ctx.restore();
}

/** Part remplie d'une jauge. Un maximum nul, sur un profil incohérent, la laisse vide. */
export const fillRatio = ({ current, max }: Gauge): number => (max > 0 ? Math.min(1, Math.max(0, current / max)) : 0);

/** Jauge gravée : fond de parchemin, lavis hachuré dans l'ombre, et le compte écrit dedans. */
export function drawGauge(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  gauge: Gauge,
  color: string,
  { fromRight = false, label }: { fromRight?: boolean; label: string },
): void {
  const filled = width * fillRatio(gauge);
  const start = fromRight ? x + width - filled : x;

  ctx.save();
  ctx.fillStyle = '#dcc596';
  ctx.fillRect(x, y, width, height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(start, y, filled, height);
  ctx.clip();
  ctx.fillStyle = color;
  ctx.fillRect(start, y, filled, height);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  for (let offset = -height; offset < filled + height; offset += 6) {
    ctx.moveTo(start + offset, y + height);
    ctx.lineTo(start + offset + height * 0.45, y + height * 0.6);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 244, 214, 0.75)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(start + 6, y + height * 0.2);
  ctx.lineTo(start + filled - 6, y + height * 0.2);
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.6;
  ctx.strokeRect(x, y, width, height);
  ctx.restore();

  const pen = height * 0.1;
  writeTitle(ctx, label, x + width / 2, y + height / 2 + pen * 3.4, pen, { align: 'center', halo: 9, maxWidth: width - 20 });
}

/** Anneau d'or d'un médaillon. */
export function drawRing(ctx: SKRSContext2D, x: number, y: number, radius: number): void {
  const gold = ctx.createLinearGradient(x - radius, y - radius, x + radius, y + radius);
  for (const [stop, color] of [[0, '#c98f30'], [0.3, '#fff0a6'], [0.55, '#e2ac42'], [0.75, '#f7d679'], [1, '#b98329']] as const) {
    gold.addColorStop(stop, color);
  }
  ctx.save();
  for (const [style, offset, thickness] of [[gold, 0, 8], [INK, 5, 2], [INK, -5, 2]] as const) {
    ctx.strokeStyle = style;
    ctx.lineWidth = thickness;
    ctx.beginPath();
    ctx.arc(x, y, radius + offset, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/** Étiquette de papier collée sur la carte. */
export function drawLabel(ctx: SKRSContext2D, x: number, y: number, width: number, height: number, highlighted = false): void {
  ctx.save();
  ctx.fillStyle = highlighted ? '#fbe0a0' : '#fff4d6';
  ctx.strokeStyle = highlighted ? RED : INK;
  ctx.lineWidth = highlighted ? 3.4 : 2;
  ctx.beginPath();
  ctx.roundRect(x - width / 2, y, width, height, 6);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
