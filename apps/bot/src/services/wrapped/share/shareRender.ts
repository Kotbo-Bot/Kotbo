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
import { createCanvas, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { WRAPPED_YEAR } from '@kotbo/contracts';
import { logger } from '../../../utils/logger.js';
import {
  UI, drawLogo, ensureFonts, fitText, font, hexToRgba, readableAccent, roundRect, wrapText, type FontRole,
} from '../../system/ogImageService.js';
import { genericSubject, shareTitle, type ShareFigure, type ShareSubject } from './shareSubject.js';
import { shareText, type ShareLocale } from './shareText.js';

/** À incrémenter à chaque changement visible du dessin : l'URL et l'ETag le portent. */
export const SHARE_RENDER_VERSION = 1;

export const POSTER_SIZE = { width: 1200, height: 630 } as const;
export const CARD_SIZE = 1080;
export const SLIDE_SIZE = { width: 1080, height: 1920 } as const;

export const MAX_CONCURRENT_RENDERS = 2;
export const RENDER_TIMEOUT_MS = 8_000;
const IMAGE_TIMEOUT_MS = 2_500;
const MAX_CACHED = 48;

const BG = '#111113';
const CARD = '#1c1c1f';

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

function pill(ctx: SKRSContext2D, label: string, x: number, y: number, accent: string, size = 24, align: 'left' | 'center' = 'left') {
  ctx.font = font(size, 'semibold');
  const width = ctx.measureText(label).width + size * 1.4;
  const left = align === 'center' ? x - width / 2 : x;
  const height = size * 1.9;
  roundRect(ctx, left, y, width, height, height / 2, hexToRgba(accent, 0.16), hexToRgba(accent, 0.4));
  ctx.fillStyle = accent;
  ctx.textAlign = 'left';
  ctx.fillText(label, left + size * 0.7, y + height * 0.66);
}

function canvasFor(width: number, height: number) {
  ensureFonts();
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, width, height);
  return { canvas, ctx };
}

const accentOf = (subject: ShareSubject) => readableAccent(subject.accent);

// ---------------------------------------------------------------------------
// Affiche 1200 x 630
// ---------------------------------------------------------------------------

async function drawPoster(subject: ShareSubject): Promise<Buffer> {
  const { canvas, ctx } = canvasFor(POSTER_SIZE.width, POSTER_SIZE.height);
  const accent = accentOf(subject);
  const t = shareText(subject.locale);

  if (subject.kind === 'generic') {
    drawLogo(ctx, 60, 60, 96);
    text(ctx, `Kotbo Wrapped ${WRAPPED_YEAR}`, 60, 330, 88, 'title', UI.text, 'left', 1080);
    text(ctx, t.private, 62, 400, 40, 'semibold', UI.textMuted);
    text(ctx, t.startYours, 62, 452, 30, 'medium', UI.textFaint);
    return canvas.toBuffer('image/png');
  }

  const [banner, icon] = await Promise.all([
    remoteImage(subject.bannerUrl),
    remoteImage(subject.kind === 'member' ? subject.avatarUrl : subject.guildIconUrl),
  ]);
  if (banner) cover(ctx, banner, 0, 0, 1200, 230);
  else {
    ctx.fillStyle = hexToRgba(accent, 0.16);
    ctx.fillRect(0, 0, 1200, 230);
  }
  const fade = ctx.createLinearGradient(0, 120, 0, 230);
  fade.addColorStop(0, 'rgba(17,17,19,0)');
  fade.addColorStop(1, BG);
  ctx.fillStyle = fade;
  ctx.fillRect(0, 120, 1200, 110);

  roundRect(ctx, 52, 150, 156, 156, 40, BG);
  avatar(ctx, icon, subject.name, 60, 158, 140);
  text(ctx, subject.name, 232, 268, 60, 'title', UI.text, 'left', 760);
  text(
    ctx, subject.kind === 'member' ? `Wrapped ${WRAPPED_YEAR} · ${subject.guildName}` : `Wrapped ${WRAPPED_YEAR}`,
    234, 306, 28, 'semibold', UI.textMuted, 'left', 760,
  );

  if (subject.headline) {
    const size = fitSize(ctx, subject.headline.value, 'title', 190, 640);
    text(ctx, subject.headline.value, 56, 520, size, 'title', accent);
    text(ctx, subject.headline.label, 60, 572, 30, 'semibold', UI.textSecondary, 'left', 660);
  }

  if (subject.archetype) {
    roundRect(ctx, 744, 250, 400, 300, 26, hexToRgba(accent, 0.12), hexToRgba(accent, 0.4));
    text(ctx, t.yourArchetype, 776, 306, 22, 'semibold', accent);
    ctx.font = font(44, 'title');
    ctx.fillStyle = UI.text;
    wrapText(ctx, subject.archetype.label, 336, 2).forEach((line, i) => ctx.fillText(line, 776, 372 + i * 52));
    ctx.font = font(26, 'medium');
    ctx.fillStyle = UI.textMuted;
    wrapText(ctx, subject.archetype.phrase, 336, 3).forEach((line, i) => ctx.fillText(line, 776, 486 + i * 34));
  } else {
    subject.figures.slice(1, 4).forEach((figure, i) => {
      const y = 262 + i * 100;
      roundRect(ctx, 744, y, 400, 84, 20, CARD, UI.border);
      text(ctx, figure.value, 768, y + 56, fitSize(ctx, figure.value, 'title', 40, 190, 24), 'title', accent);
      text(ctx, figure.label, 1124, y + 52, 24, 'medium', UI.textMuted, 'right', 190);
    });
  }
  drawLogo(ctx, 1112, 30, 56);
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
  const accent = accentOf(subject);
  ctx.fillStyle = CARD;
  ctx.fillRect(0, 0, CARD_SIZE, CARD_SIZE);
  const figure: ShareFigure | undefined = subject.figures[index];
  if (!figure) return canvas.toBuffer('image/png');

  // Contenu centré : la galerie de Discord recadre les carrés selon le nombre d'images.
  const icon = await remoteImage(subject.guildIconUrl);
  avatar(ctx, icon, subject.name, 440, 190, 200);
  text(ctx, subject.name, 540, 150, 48, 'semibold', UI.textMuted, 'center', 880);
  text(ctx, figure.value, 540, 690, fitSize(ctx, figure.value, 'title', 260, 900), 'title', accent, 'center');
  text(ctx, figure.label, 540, 800, 64, 'semibold', UI.textSecondary, 'center', 900);
  text(ctx, `Wrapped ${WRAPPED_YEAR}`, 540, 940, 40, 'medium', UI.textFaint, 'center');
  return canvas.toBuffer('image/png');
}

// ---------------------------------------------------------------------------
// Slides 1080 x 1920 et récap
// ---------------------------------------------------------------------------

function frame(ctx: SKRSContext2D, subject: ShareSubject, accent: string) {
  const glow = ctx.createLinearGradient(0, 0, 0, 900);
  glow.addColorStop(0, hexToRgba(accent, 0.22));
  glow.addColorStop(1, hexToRgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, SLIDE_SIZE.width, 900);
  drawLogo(ctx, 90, 250, 88);
  text(ctx, `Kotbo Wrapped ${WRAPPED_YEAR}`, 200, 312, 44, 'title', UI.text);
  if (subject.kind === 'generic') return;
  text(ctx, subject.guildName || subject.name, 90, 1690, 40, 'semibold', UI.textMuted, 'left', 900);
  text(ctx, subject.kind === 'member' ? subject.name : shareText(subject.locale).serverIn2026, 90, 1744, 34, 'medium', UI.textFaint, 'left', 900);
}

async function drawSlide(subject: ShareSubject, which: number | 'recap'): Promise<Buffer> {
  const { canvas, ctx } = canvasFor(SLIDE_SIZE.width, SLIDE_SIZE.height);
  const accent = accentOf(subject);
  frame(ctx, subject, accent);
  const W = SLIDE_SIZE.width;
  const t = shareText(subject.locale);

  if (subject.kind === 'generic') {
    text(ctx, t.private, W / 2, 940, 72, 'title', UI.text, 'center', 900);
    text(ctx, t.startYours, W / 2, 1030, 40, 'medium', UI.textMuted, 'center', 900);
    return canvas.toBuffer('image/png');
  }

  if (which === 'recap') {
    pill(ctx, t.recap, W / 2, 520, accent, 30, 'center');
    text(ctx, subject.kind === 'member' ? subject.name : subject.guildName, W / 2, 700, 84, 'title', UI.text, 'center', 900);
    const items: ShareFigure[] = subject.kind === 'member'
      ? subject.slides.slice(0, 4).map((s) => ({ value: s.big, label: s.label }))
      : subject.figures.slice(0, 4);
    items.forEach((item, i) => {
      const x = 90 + (i % 2) * 450;
      const y = 800 + Math.floor(i / 2) * 330;
      roundRect(ctx, x, y, 420, 290, 32, CARD, UI.border);
      text(ctx, item.value, x + 36, y + 150, fitSize(ctx, item.value, 'title', 84, 350, 32), 'title', accent);
      ctx.font = font(30, 'medium');
      ctx.fillStyle = UI.textMuted;
      wrapText(ctx, item.label, 350, 2).forEach((line, j) => ctx.fillText(line, x + 36, y + 206 + j * 38));
    });
    return canvas.toBuffer('image/png');
  }

  const slide = subject.slides[which];
  if (!slide) return canvas.toBuffer('image/png');
  pill(ctx, slide.kicker, W / 2, 520, accent, 30, 'center');
  text(ctx, slide.big, W / 2, 940, fitSize(ctx, slide.big, 'title', 240, 900, 48), 'title', accent, 'center');
  ctx.font = font(54, 'semibold');
  ctx.fillStyle = UI.text;
  ctx.textAlign = 'center';
  wrapText(ctx, slide.label, 900, 2).forEach((line, i) => ctx.fillText(line, W / 2, 1040 + i * 66));
  ctx.font = font(44, 'medium');
  ctx.fillStyle = UI.textMuted;
  slide.lines.slice(0, 3).forEach((line, i) => ctx.fillText(fitText(ctx, line, 900), W / 2, 1230 + i * 66));
  ctx.textAlign = 'left';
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

export function clearShareImageCache(): void {
  cache.clear();
}

/** L'image générique : sert de repli à toute erreur, sans jamais dépendre de la base. */
export const renderGenericPoster = (lang?: ShareLocale): Promise<Buffer | null> => renderShareImage(genericSubject(lang), { type: 'poster' });

export { shareTitle };
