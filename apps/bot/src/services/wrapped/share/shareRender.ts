/**
 * Rendu des images de partage du Wrapped avec @napi-rs/canvas.
 *
 * - Affiche 1200 x 630 (concept A), cartes carrées 1080 (mosaïque, concept B), image 1080 x 1920 par slide et
 *   carte récap (téléchargement).
 * - Déterministe : mêmes entrées, mêmes octets (pas d'horloge, pas de hasard), polices du dépôt (ogImageService).
 * - Seules données lues : le `ShareSubject`, déjà réduit à des chiffres. Les images distantes (avatar, icône,
 *   bannière) ne sont chargées que depuis le CDN Discord, avec un délai court ; sinon une initiale les remplace.
 * - Bornes : deux rendus à la fois, 8 s par rendu (Discord abandonne à ~10 s), cache LRU en mémoire.
 */
import { createCanvas, loadImage, Path2D, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { WRAPPED_FLAT, WRAPPED_INK, WRAPPED_YEAR, drawPearl, drawWrappedLogo } from '@kotbo/contracts';
import { logger } from '../../../utils/logger.js';
import {
  UI, ensureFonts, fitText, font, roundRect, wrapText, type FontRole,
} from '../../system/ogImageService.js';
import { genericSubject, shareTitle, type ShareFigure, type ShareSubject } from './shareSubject.js';
import { shareText, type ShareLocale } from './shareText.js';

/** À incrémenter à chaque changement visible du dessin : l'URL et l'ETag le portent. */
export const SHARE_RENDER_VERSION = 2;

export const POSTER_SIZE = { width: 1200, height: 630 } as const;
export const CARD_SIZE = 1080;
export const SLIDE_SIZE = { width: 1080, height: 1920 } as const;

export const MAX_CONCURRENT_RENDERS = 2;
export const RENDER_TIMEOUT_MS = 8_000;
const IMAGE_TIMEOUT_MS = 2_500;
const MAX_CACHED = 48;

const BG = '#0f0f10';
/** Ordre des aplats d'une image à la suivante. */
const CYCLE = ['violet', 'blue', 'orange', 'green', 'rose', 'cyan'] as const;

// ---------------------------------------------------------------------------
// Images distantes
// ---------------------------------------------------------------------------

/** Seul le CDN Discord est contacté : l'URL vient d'un snapshot, pas de l'appelant, mais on ne s'y fie pas. */
export function isAllowedImageUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && /(^|\.)(discordapp\.com|discordapp\.net|discord\.com)$/.test(url.hostname);
  } catch {
    return false;
  }
}

async function remoteImage(url: string | null): Promise<Image | null> {
  if (!isAllowedImageUrl(url)) return null;
  try {
    return await Promise.race([
      loadImage(url),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), IMAGE_TIMEOUT_MS)),
    ]);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Aides de dessin
// ---------------------------------------------------------------------------

function cover(ctx: SKRSContext2D, img: Image, x: number, y: number, w: number, h: number, radius = 0) {
  const scale = Math.max(w / img.width, h / img.height);
  const iw = img.width * scale;
  const ih = img.height * scale;
  ctx.save();
  ctx.beginPath();
  if (radius) roundRect(ctx, x, y, w, h, radius);
  else ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  ctx.restore();
}

/** Avatar ou icône arrondi ; à défaut, l'initiale sur une tuile neutre. */
function avatar(ctx: SKRSContext2D, img: Image | null, label: string, x: number, y: number, size: number) {
  if (img) {
    cover(ctx, img, x, y, size, size, size * 0.26);
    return;
  }
  roundRect(ctx, x, y, size, size, size * 0.26, UI.cardRaised);
  ctx.fillStyle = UI.textSecondary;
  ctx.font = font(Math.round(size * 0.45), 'semibold');
  ctx.textAlign = 'center';
  ctx.fillText((label.trim()[0] ?? 'K').toUpperCase(), x + size / 2, y + size * 0.66);
  ctx.textAlign = 'left';
}

function text(
  ctx: SKRSContext2D, value: string, x: number, y: number, size: number, role: FontRole, color: string,
  align: CanvasTextAlign = 'left', maxWidth?: number,
) {
  ctx.font = font(size, role);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(maxWidth ? fitText(ctx, value, maxWidth) : value, x, y);
  ctx.textAlign = 'left';
}

/** Plus grande taille (≤ `max`) pour laquelle le texte tient dans `width`. */
function fitSize(ctx: SKRSContext2D, value: string, role: FontRole, max: number, width: number, min = 28): number {
  let size = max;
  ctx.font = font(size, role);
  while (size > min && ctx.measureText(value).width > width) {
    size -= 4;
    ctx.font = font(size, role);
  }
  return size;
}

/** Aplat arrondi des pochettes, avec son « 26 » coupé en haut à droite. */
function flat(ctx: SKRSContext2D, color: string, x: number, y: number, w: number, h: number, radius: number, mark = 0, image: Image | null = null) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.clip();
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  if (image) {
    cover(ctx, image, x, y, w, h);
    ctx.globalAlpha = 0.84;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
  }
  if (mark) text(ctx, '26', x + w + mark * 0.06, y + mark * 0.55, mark, 'title', 'rgba(255,255,255,0.14)', 'right');
  ctx.restore();
}

const logo = (ctx: SKRSContext2D, x: number, y: number, height: number) => drawWrappedLogo(ctx, Path2D, x, y, height);
/** Logo centré sur `cx`. */
const logoAt = (ctx: SKRSContext2D, cx: number, y: number, height: number) => logo(ctx, cx - (height * 176) / 276, y, height);

function canvasFor(width: number, height: number) {
  ensureFonts();
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, width, height);
  return { canvas, ctx };
}

const colorOf = (subject: ShareSubject) => (subject.kind === 'server' ? WRAPPED_FLAT.green : WRAPPED_FLAT.violet);

// ---------------------------------------------------------------------------
// Affiche 1200 x 630
// ---------------------------------------------------------------------------

async function drawPoster(subject: ShareSubject): Promise<Buffer> {
  const { canvas, ctx } = canvasFor(POSTER_SIZE.width, POSTER_SIZE.height);
  const t = shareText(subject.locale);

  if (subject.kind === 'generic') {
    drawPearl(ctx, 32, 32, 1136, 566, 44);
    logoAt(ctx, 600, 80, 220);
    text(ctx, `Kotbo Wrapped ${WRAPPED_YEAR}`, 600, 420, 72, 'title', WRAPPED_INK, 'center', 1040);
    text(ctx, t.private, 600, 480, 36, 'semibold', WRAPPED_INK, 'center', 1040);
    text(ctx, t.startYours, 600, 534, 28, 'medium', WRAPPED_INK, 'center', 1040);
    return canvas.toBuffer('image/png');
  }

  const [banner, icon] = await Promise.all([
    remoteImage(subject.bannerUrl),
    remoteImage(subject.kind === 'member' ? subject.avatarUrl : subject.guildIconUrl),
  ]);

  drawPearl(ctx, 32, 32, 420, 566, 44);
  logoAt(ctx, 242, 76, 210);
  avatar(ctx, icon, subject.name, 186, 332, 112);
  text(ctx, subject.name, 242, 510, fitSize(ctx, subject.name, 'title', 46, 370, 30), 'title', WRAPPED_INK, 'center', 370);
  text(ctx, subject.kind === 'member' ? subject.guildName : `Wrapped ${WRAPPED_YEAR}`, 242, 556, 26, 'semibold', WRAPPED_INK, 'center', 370);

  flat(ctx, colorOf(subject), 476, 32, 692, 330, 36, 300, banner);
  if (subject.headline) {
    text(ctx, subject.headline.label, 516, 92, 30, 'semibold', '#fff', 'left', 612);
    text(ctx, subject.headline.value, 512, 316, fitSize(ctx, subject.headline.value, 'title', 190, 610), 'title', '#fff');
  }

  if (subject.archetype) {
    flat(ctx, WRAPPED_FLAT.rose, 476, 386, 692, 212, 36);
    text(ctx, t.yourArchetype, 516, 436, 22, 'semibold', '#fff');
    text(ctx, subject.archetype.label, 516, 502, fitSize(ctx, subject.archetype.label, 'title', 52, 610, 32), 'title', '#fff', 'left', 610);
    ctx.font = font(24, 'medium');
    ctx.fillStyle = '#fff';
    wrapText(ctx, subject.archetype.phrase, 610, 2).forEach((line, i) => ctx.fillText(line, 516, 544 + i * 32));
  } else {
    subject.figures.slice(1, 3).forEach((figure, i) => {
      const x = 476 + i * 358;
      flat(ctx, i ? WRAPPED_FLAT.orange : WRAPPED_FLAT.blue, x, 386, 334, 212, 36);
      text(ctx, figure.label, x + 32, 436, 24, 'semibold', '#fff', 'left', 270);
      text(ctx, figure.value, x + 32, 560, fitSize(ctx, figure.value, 'title', 96, 270, 32), 'title', '#fff');
    });
  }
  return canvas.toBuffer('image/png');
}

/** Affiche d'invitation du lien `/wrapped` : aucune donnée, elle donne envie de lancer le sien. */
function drawLaunch(locale: ShareLocale): Buffer {
  const { canvas, ctx } = canvasFor(POSTER_SIZE.width, POSTER_SIZE.height);
  const t = shareText(locale);
  drawPearl(ctx, 758, 32, 410, 566, 44);
  logoAt(ctx, 963, 165, 300);
  t.launch.title.forEach((line, i) => text(ctx, line, 36, 132 + i * 96, fitSize(ctx, line, 'title', 90, 690, 44), 'title', '#fff'));
  text(ctx, t.launch.sub, 40, 306, 30, 'medium', '#d4d4d8', 'left', 690);
  t.launch.tiles.forEach((label, i) => {
    const x = 32 + i * 237;
    flat(ctx, WRAPPED_FLAT[(['violet', 'blue', 'orange'] as const)[i]], x, 356, 224, 242, 32, 170);
    text(ctx, label, x + 24, 566, fitSize(ctx, label, 'title', 34, 180, 22), 'title', '#fff', 'left', 180);
  });
  return canvas.toBuffer('image/png');
}

// ---------------------------------------------------------------------------
// Cartes carrées de la mosaïque
// ---------------------------------------------------------------------------

/** La mosaïque exige quatre chiffres : en dessous, on s'en tient à l'affiche. */
export const MOSAIC_CARDS = 4;
export const hasMosaic = (subject: ShareSubject): boolean => subject.kind === 'server' && subject.figures.length >= MOSAIC_CARDS;

async function drawMosaicCard(subject: ShareSubject, index: number): Promise<Buffer> {
  const { canvas, ctx } = canvasFor(CARD_SIZE, CARD_SIZE);
  flat(ctx, WRAPPED_FLAT[CYCLE[index % CYCLE.length]], 0, 0, CARD_SIZE, CARD_SIZE, 0, 620);
  const figure: ShareFigure | undefined = subject.figures[index];
  if (!figure) return canvas.toBuffer('image/png');

  // Contenu centré : la galerie de Discord recadre les carrés selon le nombre d'images.
  const icon = await remoteImage(subject.guildIconUrl);
  avatar(ctx, icon, subject.name, 450, 110, 180);
  text(ctx, subject.name, 540, 370, 48, 'semibold', '#fff', 'center', 880);
  text(ctx, figure.value, 540, 660, fitSize(ctx, figure.value, 'title', 260, 900), 'title', '#fff', 'center');
  text(ctx, figure.label, 540, 760, 60, 'semibold', '#fff', 'center', 900);
  logoAt(ctx, 540, 850, 170);
  return canvas.toBuffer('image/png');
}

// ---------------------------------------------------------------------------
// Slides 1080 x 1920 et récap
// ---------------------------------------------------------------------------

async function drawSlide(subject: ShareSubject, which: number | 'recap'): Promise<Buffer> {
  const { canvas, ctx } = canvasFor(SLIDE_SIZE.width, SLIDE_SIZE.height);
  const W = SLIDE_SIZE.width;
  const t = shareText(subject.locale);

  if (subject.kind === 'generic') {
    drawPearl(ctx, 60, 360, 960, 1200, 64);
    logoAt(ctx, W / 2, 500, 400);
    text(ctx, t.private, W / 2, 1140, 64, 'title', WRAPPED_INK, 'center', 860);
    text(ctx, t.startYours, W / 2, 1230, 40, 'medium', WRAPPED_INK, 'center', 860);
    return canvas.toBuffer('image/png');
  }

  const name = subject.kind === 'member' ? subject.name : subject.guildName;
  const icon = await remoteImage(subject.kind === 'member' ? subject.avatarUrl : subject.guildIconUrl);
  const under = subject.kind === 'member' ? subject.guildName : t.serverIn2026;

  if (which === 'recap') {
    drawPearl(ctx, 60, 120, 960, 780, 64);
    logoAt(ctx, W / 2, 180, 320);
    avatar(ctx, icon, name, 465, 540, 150);
    text(ctx, name, W / 2, 780, fitSize(ctx, name, 'title', 84, 860, 40), 'title', WRAPPED_INK, 'center', 860);
    text(ctx, under, W / 2, 846, 34, 'semibold', WRAPPED_INK, 'center', 860);
    const items: ShareFigure[] = subject.kind === 'member'
      ? subject.slides.slice(0, 4).map((s) => ({ value: s.big, label: s.label }))
      : subject.figures.slice(0, 4);
    items.forEach((item, i) => {
      const x = 60 + (i % 2) * 492;
      const y = 932 + Math.floor(i / 2) * 424;
      flat(ctx, WRAPPED_FLAT[CYCLE[i]], x, y, 468, 400, 48);
      ctx.font = font(34, 'semibold');
      ctx.fillStyle = '#fff';
      wrapText(ctx, item.label, 388, 2).forEach((line, j) => ctx.fillText(line, x + 40, y + 76 + j * 44));
      text(ctx, item.value, x + 40, y + 336, fitSize(ctx, item.value, 'title', 140, 388, 40), 'title', '#fff');
    });
    return canvas.toBuffer('image/png');
  }

  const slide = subject.slides[which];
  if (!slide) return canvas.toBuffer('image/png');
  flat(ctx, WRAPPED_FLAT[CYCLE[which % CYCLE.length]], 0, 0, W, SLIDE_SIZE.height, 0, 760);
  logo(ctx, 90, 210, 220);
  text(ctx, slide.kicker, 90, 600, 40, 'semibold', '#fff', 'left', 900);
  text(ctx, slide.big, 86, 950, fitSize(ctx, slide.big, 'title', 300, 900, 48), 'title', '#fff');
  ctx.font = font(64, 'title');
  ctx.fillStyle = '#fff';
  wrapText(ctx, slide.label, 900, 2).forEach((line, i) => ctx.fillText(line, 90, 1070 + i * 78));
  ctx.font = font(40, 'medium');
  slide.lines.slice(0, 3).forEach((line, i) => ctx.fillText(fitText(ctx, line, 900), 90, 1290 + i * 62));

  drawPearl(ctx, 60, 1610, 960, 220, 56);
  avatar(ctx, icon, name, 100, 1650, 140);
  text(ctx, name, 272, 1716, 50, 'title', WRAPPED_INK, 'left', 700);
  text(ctx, under, 272, 1776, 32, 'semibold', WRAPPED_INK, 'left', 700);
  return canvas.toBuffer('image/png');
}

// ---------------------------------------------------------------------------
// Cache, concurrence, délai
// ---------------------------------------------------------------------------

const cache = new Map<string, Buffer>();
let running = 0;
const waiting: Array<() => void> = [];

async function slot<T>(job: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT_RENDERS) await new Promise<void>((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await job();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

export type ShareVariant =
  | { type: 'poster' }
  | { type: 'card'; index: number }
  | { type: 'slide'; index: number | 'recap' };

export const variantKey = (subject: ShareSubject, variant: ShareVariant): string => {
  const suffix = variant.type === 'poster' ? 'poster' : variant.type === 'card' ? `card${variant.index}` : `slide${variant.index}`;
  return `${SHARE_RENDER_VERSION}:${subject.version}:${suffix}`;
};

/** Combien d'images 1080 x 1920 existent pour ce sujet (slides + récap). */
export const slideCount = (subject: ShareSubject): number => (subject.kind === 'generic' ? 0 : subject.slides.length);

/** Rendu mis en cache ; `null` en cas d'échec ou de dépassement du délai (l'appelant sert alors le générique). */
export async function renderShareImage(subject: ShareSubject, variant: ShareVariant): Promise<Buffer | null> {
  const key = variantKey(subject, variant);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  try {
    const buffer = await slot(() => Promise.race([
      variant.type === 'poster' ? drawPoster(subject) : variant.type === 'card' ? drawMosaicCard(subject, variant.index) : drawSlide(subject, variant.index),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Rendu trop long')), RENDER_TIMEOUT_MS)),
    ]));
    cache.set(key, buffer);
    while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
    return buffer;
  } catch (err) {
    logger.warn('WrappedShare', `Rendu impossible (${key}) :`, err);
    return null;
  }
}

const launchCache = new Map<ShareLocale, Buffer>();
export function renderLaunchPoster(lang: ShareLocale = 'fr'): Buffer {
  const hit = launchCache.get(lang) ?? drawLaunch(lang);
  launchCache.set(lang, hit);
  return hit;
}

export function clearShareImageCache(): void {
  cache.clear();
}

/** L'image générique : sert de repli à toute erreur, sans jamais dépendre de la base. */
export const renderGenericPoster = (lang?: ShareLocale): Promise<Buffer | null> => renderShareImage(genericSubject(lang), { type: 'poster' });

export { shareTitle };
