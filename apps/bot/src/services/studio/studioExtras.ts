/** GIF, stickers, bannières et affiches du Studio, dessinés côté serveur. */
import { createCanvas, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { BANNER_SIZES, fitFontSize, GIF_SIZE, marqueeFrames, marqueeX, posterDays, type BannerSize } from '@kotbo/shared/studio';
import { encodeCanvas } from '../../utils/canvasEncode.js';
import https from 'node:https';
import { assertWebhookUrlReachable, guardedLookup } from '../integrations/outgoingWebhookSecurity.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { registerFonts, family, type StudioFont } from './studioRender.js';

const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

const IMAGE_MAX_PIXELS = 4096 * 4096;

/** Ce qu'un appel d'outil peut charger en tout, quel que soit son nombre d'images. */
export const imageBudget = () => ({ bytes: 3 * IMAGE_MAX_BYTES, pixels: 3 * IMAGE_MAX_PIXELS });
export type ImageBudget = ReturnType<typeof imageBudget>;

const unreadable = () => new UserFacingError('Image illisible ou trop lourde.');

/**
 * La connexion se fait sur l'adresse que `guardedLookup` vient de juger, aucune
 * redirection n'est suivie, et la lecture s'arrête dès la limite dépassée.
 */
export function download(url: string, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { lookup: guardedLookup as never, signal: AbortSignal.timeout(15_000) }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const fail = () => { reject(unreadable()); req.destroy(); };
      if (res.statusCode !== 200) return fail();
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) return fail();
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

/** Fichier d'une adresse https publique : ni réseau interne, ni fichier local. */
export async function downloadPublicFile(url: string, maxBytes: number): Promise<Buffer> {
  return download(await assertWebhookUrlReachable(url), maxBytes);
}

/** Image publique en https. */
export async function fetchStudioImage(url: string, budget: ImageBudget = imageBudget()): Promise<Image> {
  const bytes = await downloadPublicFile(url, Math.min(IMAGE_MAX_BYTES, budget.bytes));
  budget.bytes -= bytes.length;
  const image = await loadImage(bytes);
  // shortcut: dimensions lues après décodage ; lire l'en-tête si la mémoire du bot s'en ressent.
  const pixels = image.width * image.height;
  if (pixels > Math.min(IMAGE_MAX_PIXELS, budget.pixels)) throw new UserFacingError('Image trop grande (4096 × 4096 au plus).');
  budget.pixels -= pixels;
  return image;
}

export function renderGif(o: { text: string; color: string; background: string; speed: number; font?: StudioFont }): Buffer {
  registerFonts();
  const canvas = createCanvas(GIF_SIZE, GIF_SIZE);
  const ctx = canvas.getContext('2d');
  ctx.font = `84px "${family(o.font ?? 'poppins')}"`;
  ctx.textBaseline = 'middle';
  const width = ctx.measureText(o.text).width;
  const frames = marqueeFrames(width, o.speed);
  const gif = GIFEncoder();
  for (let i = 0; i < frames; i++) {
    ctx.fillStyle = o.background;
    ctx.fillRect(0, 0, GIF_SIZE, GIF_SIZE);
    ctx.fillStyle = o.color;
    ctx.fillText(o.text, marqueeX(i, frames, width), GIF_SIZE / 2);
    const { data } = ctx.getImageData(0, 0, GIF_SIZE, GIF_SIZE);
    const palette = quantize(data, 32);
    gif.writeFrame(applyPalette(data, palette), GIF_SIZE, GIF_SIZE, { palette, delay: 60 });
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

function cover(ctx: SKRSContext2D, image: Image, width: number, height: number): void {
  const k = Math.max(width / image.width, height / image.height);
  ctx.drawImage(image, (width - image.width * k) / 2, (height - image.height * k) / 2, image.width * k, image.height * k);
}

export interface StickerInput {
  type: 'text' | 'image';
  text?: string;
  image?: Image;
  font?: StudioFont;
  color?: string;
  color2?: string;
  outline?: string;
  /** Corps du texte, ou plus grand côté de l'image, en px sur 320. */
  size?: number;
  x?: number;
  y?: number;
  rotation?: number;
  opacity?: number;
  shadow?: string;
  blur?: number;
}

/** Le premier calque est le plus bas, comme dans l'éditeur du dashboard. */
export async function renderSticker(layers: StickerInput[]): Promise<Buffer> {
  registerFonts();
  const canvas = createCanvas(320, 320);
  const ctx = canvas.getContext('2d');
  for (const l of layers) {
    ctx.save();
    ctx.translate(l.x ?? 160, l.y ?? 160);
    ctx.rotate(((l.rotation ?? 0) * Math.PI) / 180);
    ctx.globalAlpha = (l.opacity ?? 100) / 100;
    if (l.blur) ctx.filter = `blur(${l.blur}px)`;
    if (l.shadow) {
      ctx.shadowColor = `${l.shadow}cc`;
      ctx.shadowBlur = 8;
      ctx.shadowOffsetX = ctx.shadowOffsetY = 4;
    }
    if (l.type === 'image' && l.image) {
      const k = (l.size ?? 240) / Math.max(l.image.width, l.image.height);
      ctx.drawImage(l.image, (-l.image.width * k) / 2, (-l.image.height * k) / 2, l.image.width * k, l.image.height * k);
    } else if (l.text?.trim()) {
      const size = l.size ?? 90;
      ctx.font = `${size}px "${family(l.font ?? 'poppins')}"`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = size * 0.18;
      ctx.strokeStyle = l.outline ?? '#111827';
      let paint: string | ReturnType<SKRSContext2D['createLinearGradient']> = l.color ?? '#ffffff';
      if (l.color2) {
        paint = ctx.createLinearGradient(0, -size / 2, 0, size / 2);
        paint.addColorStop(0, l.color ?? '#ffffff');
        paint.addColorStop(1, l.color2);
      }
      ctx.fillStyle = paint;
      ctx.strokeText(l.text.trim(), 0, 0);
      // L'ombre suit le contour : la reposer sur le remplissage le salirait.
      ctx.shadowColor = 'transparent';
      ctx.fillText(l.text.trim(), 0, 0);
    }
    ctx.restore();
  }
  return encodeCanvas(canvas, 'png');
}

export async function renderBanner(o: {
  size: BannerSize; title: string; subtitle?: string; from: string; to: string;
  color: string; align: 'left' | 'center'; font?: StudioFont; image?: Image;
  /** Voile noir sur l'image, en %. */
  shade?: number;
}): Promise<Buffer> {
  registerFonts();
  const { width, height } = BANNER_SIZES[o.size];
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (o.image) {
    cover(ctx, o.image, width, height);
    ctx.fillStyle = `rgba(0,0,0,${(o.shade ?? 45) / 100})`;
  } else {
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, o.from);
    gradient.addColorStop(1, o.to);
    ctx.fillStyle = gradient;
  }
  ctx.fillRect(0, 0, width, height);
  const face = family(o.font ?? 'poppins');
  const measure = (t: string) => {
    ctx.font = `100px "${face}"`;
    return ctx.measureText(t).width;
  };
  const subtitle = o.subtitle?.trim() ?? '';
  const titleSize = fitFontSize(o.title, width * 0.86, height * 0.24, measure);
  const subtitleSize = fitFontSize(subtitle, width * 0.86, height * 0.1, measure);
  const x = o.align === 'center' ? width / 2 : width * 0.07;
  const y = height / 2 + titleSize * 0.35 - (subtitle ? subtitleSize * 0.8 : 0);
  ctx.textAlign = o.align;
  ctx.fillStyle = o.color;
  ctx.font = `${titleSize}px "${face}"`;
  ctx.fillText(o.title, x, y);
  if (subtitle) {
    ctx.font = `${subtitleSize}px "${face}"`;
    ctx.fillText(subtitle, x, y + subtitleSize * 1.7);
  }
  return encodeCanvas(canvas, 'png');
}

export interface PosterEntry { title: string; giveaway: boolean; start: Date; end: Date | null }

/** shortcut: grille redessinée au canvas, sans le CSS libre du dashboard (il faudrait un navigateur). */
export async function renderPoster(o: {
  month: Date; title: string; events: PosterEntry[]; locale: string; timeZone: string;
  banner?: Image; background?: Image;
  colors?: { background?: string; text?: string; event?: string; giveaway?: string };
}): Promise<Buffer> {
  registerFonts();
  const [W, PAD, ROW, GAP] = [1400, 32, 170, 6];
  const header = o.banner ? 320 : 140;
  const TOP = header + 44;
  const ink = o.colors?.text ?? '#f2f3f5';
  const days = posterDays(o.month);
  const cell = (W - 2 * PAD - 6 * GAP) / 7;
  const canvas = createCanvas(W, TOP + (days.length / 7) * (ROW + GAP) + PAD);
  const ctx = canvas.getContext('2d');
  const face = family('poppins');
  const text = (value: string, x: number, y: number, size: number, color = ink, max = Infinity) => {
    ctx.font = `${size}px "${face}"`;
    ctx.fillStyle = color;
    let label = value;
    while (label.length > 1 && ctx.measureText(label).width > max) label = `${label.slice(0, -2)}…`;
    ctx.fillText(label, x, y);
  };
  ctx.fillStyle = o.colors?.background ?? '#1e1f22';
  ctx.fillRect(0, 0, W, canvas.height);
  if (o.background) cover(ctx, o.background, W, canvas.height);
  if (o.banner) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, header);
    ctx.clip();
    cover(ctx, o.banner, W, header);
    ctx.restore();
  }
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = o.banner || o.background ? 12 : 0;
  text(o.title, PAD, header - (o.banner ? 32 : 50), 52, o.colors?.text ?? '#ffffff', W - 2 * PAD);
  ctx.shadowBlur = 0;

  const key = new Intl.DateTimeFormat('en-CA', { timeZone: o.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const time = new Intl.DateTimeFormat(o.locale, { timeZone: o.timeZone, hour: '2-digit', minute: '2-digit' });
  const weekday = new Intl.DateTimeFormat(o.locale, { weekday: 'short' });
  const events = [...o.events].sort((a, b) => a.start.getTime() - b.start.getTime());
  const pad = (n: number) => String(n).padStart(2, '0');
  days.forEach((day, i) => {
    const x = PAD + (i % 7) * (cell + GAP);
    const y = TOP + Math.floor(i / 7) * (ROW + GAP);
    const inMonth = day.getMonth() === o.month.getMonth();
    if (i < 7) text(weekday.format(day).toUpperCase(), x + 8, TOP - 16, 17);
    // Translucide : l'image de fond reste visible sous la grille.
    ctx.fillStyle = inMonth ? 'rgba(43,45,49,0.85)' : 'rgba(35,36,40,0.55)';
    ctx.fillRect(x, y, cell, ROW);
    text(String(day.getDate()), x + 8, y + 26, 19, inMonth ? ink : '#6d6f78');
    if (!inMonth) return;
    const id = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
    // Une fin à minuit pile n'ouvre pas le jour suivant.
    const today = events.filter((e) => key.format(e.start) <= id && id <= key.format(e.end && e.end > e.start ? new Date(e.end.getTime() - 1) : e.start));
    const shown = today.length > 4 ? today.slice(0, 3) : today;
    shown.forEach((e, n) => {
      const top = y + 36 + n * 30;
      ctx.fillStyle = e.giveaway ? (o.colors?.giveaway ?? '#c026d3') : (o.colors?.event ?? '#5865f2');
      ctx.fillRect(x + 6, top, cell - 12, 26);
      text(key.format(e.start) === id ? `${time.format(e.start)} ${e.title}` : e.title, x + 12, top + 18, 14, '#ffffff', cell - 24);
    });
    if (shown.length < today.length) text(`+${today.length - shown.length}`, x + 10, y + 36 + shown.length * 30 + 16, 13);
  });
  return encodeCanvas(canvas, 'png');
}
