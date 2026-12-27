/** GIF, stickers, bannières et affiches du Studio, dessinés côté serveur. */
import { createCanvas, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { BANNER_SIZES, fitFontSize, GIF_SIZE, marqueeFrames, marqueeX, posterDays, type BannerSize } from '@kotbo/shared/studio';
import { encodeCanvas } from '../../utils/canvasEncode.js';
import { assertWebhookUrlReachable } from '../integrations/outgoingWebhookSecurity.js';
import { registerFonts, family, type StudioFont } from './studioRender.js';

const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

/** Image publique en https : aucune redirection suivie, elle pourrait mener à une adresse interne. */
export async function fetchStudioImage(url: string): Promise<Image> {
  const res = await fetch(await assertWebhookUrlReachable(url), { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (!res.ok || Number(res.headers.get('content-length') ?? 0) > IMAGE_MAX_BYTES) throw new Error('Image illisible ou trop lourde.');
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > IMAGE_MAX_BYTES) throw new Error('Image illisible ou trop lourde.');
  return loadImage(bytes);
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

export async function renderSticker(o: { text?: string; color: string; outline: string; font?: StudioFont; image?: Image }): Promise<Buffer> {
  registerFonts();
  const size = 320;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  if (o.image) {
    const k = Math.min(size / o.image.width, size / o.image.height);
    ctx.drawImage(o.image, (size - o.image.width * k) / 2, (size - o.image.height * k) / 2, o.image.width * k, o.image.height * k);
  }
  const text = o.text?.trim();
  if (text) {
    const face = family(o.font ?? 'poppins');
    const fontSize = fitFontSize(text, size * 0.86, o.image ? 72 : 130, (t) => {
      ctx.font = `100px "${face}"`;
      return ctx.measureText(t).width;
    });
    ctx.font = `${fontSize}px "${face}"`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = fontSize * 0.18;
    ctx.strokeStyle = o.outline;
    ctx.fillStyle = o.color;
    // Sous une image, le texte descend en légende.
    const y = o.image ? size - fontSize * 0.7 : size / 2;
    ctx.strokeText(text, size / 2, y);
    ctx.fillText(text, size / 2, y);
  }
  return encodeCanvas(canvas, 'png');
}

export async function renderBanner(o: {
  size: BannerSize; title: string; subtitle?: string; from: string; to: string;
  color: string; align: 'left' | 'center'; font?: StudioFont; image?: Image;
}): Promise<Buffer> {
  registerFonts();
  const { width, height } = BANNER_SIZES[o.size];
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (o.image) {
    cover(ctx, o.image, width, height);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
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
export async function renderPoster(o: { month: Date; title: string; events: PosterEntry[]; locale: string; timeZone: string }): Promise<Buffer> {
  registerFonts();
  const [W, PAD, TOP, ROW, GAP] = [1400, 32, 184, 170, 6];
  const days = posterDays(o.month);
  const cell = (W - 2 * PAD - 6 * GAP) / 7;
  const canvas = createCanvas(W, TOP + (days.length / 7) * (ROW + GAP) + PAD);
  const ctx = canvas.getContext('2d');
  const face = family('poppins');
  const text = (value: string, x: number, y: number, size: number, color = '#f2f3f5', max = Infinity) => {
    ctx.font = `${size}px "${face}"`;
    ctx.fillStyle = color;
    let label = value;
    while (label.length > 1 && ctx.measureText(label).width > max) label = `${label.slice(0, -2)}…`;
    ctx.fillText(label, x, y);
  };
  ctx.fillStyle = '#1e1f22';
  ctx.fillRect(0, 0, W, canvas.height);
  text(o.title, PAD, 90, 52, '#ffffff', W - 2 * PAD);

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
    ctx.fillStyle = inMonth ? '#2b2d31' : '#232428';
    ctx.fillRect(x, y, cell, ROW);
    text(String(day.getDate()), x + 8, y + 26, 19, inMonth ? '#f2f3f5' : '#6d6f78');
    if (!inMonth) return;
    const id = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
    // Une fin à minuit pile n'ouvre pas le jour suivant.
    const today = events.filter((e) => key.format(e.start) <= id && id <= key.format(e.end && e.end > e.start ? new Date(e.end.getTime() - 1) : e.start));
    const shown = today.length > 4 ? today.slice(0, 3) : today;
    shown.forEach((e, n) => {
      const top = y + 36 + n * 30;
      ctx.fillStyle = e.giveaway ? '#c026d3' : '#5865f2';
      ctx.fillRect(x + 6, top, cell - 12, 26);
      text(key.format(e.start) === id ? `${time.format(e.start)} ${e.title}` : e.title, x + 12, top + 18, 14, '#ffffff', cell - 24);
    });
    if (shown.length < today.length) text(`+${today.length - shown.length}`, x + 10, y + 36 + shown.length * 30 + 16, 13);
  });
  return encodeCanvas(canvas, 'png');
}
