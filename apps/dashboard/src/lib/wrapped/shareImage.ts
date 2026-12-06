/**
 * Repli de dessin pour les images à partager (PNG 1080×1920) : canvas, sans dépendance. Le rendu normal vient des
 * routes serveur `/api/og/wrapped/...` (voir `shareImages.ts`) ; on ne dessine ici que si le lien n'est pas public,
 * si la slide n'a pas d'image serveur ou si la route répond une erreur. Carte typographique aux couleurs de la slide,
 * pas une capture pixel à pixel.
 */
import type { StoryAccent } from './stories';

export interface CardSpec {
  accent: StoryAccent;
  dark: boolean;
  kicker: string;
  /** Phrases d'introduction, au-dessus du chiffre. */
  lead: string[];
  /** Le chiffre ou le mot géant. */
  hero: string;
  /** Détails, une ligne chacun : « libellé : valeur ». */
  lines: Array<[string, string]>;
  /** Illustration (data: URI) dessinée sous le héros. */
  art?: string;
  footer: string;
}

const PALETTE: Record<StoryAccent, { light: [string, string, string, string]; dark: [string, string, string, string] }> = {
  // [fond haut, fond bas, texte, accent]
  violet: { light: ['#ede9fe', '#ddd6fe', '#2e1065', '#5b21b6'], dark: ['#4c1d95', '#160b2e', '#ffffff', '#c4b5fd'] },
  blue: { light: ['#dbeafe', '#bfdbfe', '#172554', '#1e40af'], dark: ['#1e3a8a', '#08122e', '#ffffff', '#93c5fd'] },
  green: { light: ['#d1fae5', '#a7f3d0', '#022c22', '#065f46'], dark: ['#064e3b', '#021a14', '#ffffff', '#6ee7b7'] },
  rose: { light: ['#ffe4e6', '#fecdd3', '#4c0519', '#9f1239'], dark: ['#881337', '#24050f', '#ffffff', '#fda4af'] },
  orange: { light: ['#ffedd5', '#fed7aa', '#431407', '#9a3412'], dark: ['#7c2d12', '#220b03', '#ffffff', '#fdba74'] },
  cyan: { light: ['#cffafe', '#a5f3fc', '#083344', '#155e75'], dark: ['#164e63', '#031c24', '#ffffff', '#67e8f9'] },
};

const W = 1080;
const H = 1920;
const FONT = '"SN Pro", Inter, system-ui, sans-serif';

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) { lines.push(line); line = word; } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image'));
    img.src = src;
  });
}

/** Réduit la taille de police jusqu'à ce que le texte tienne sur la largeur. */
function fit(ctx: CanvasRenderingContext2D, text: string, weight: number, start: number, maxWidth: number): number {
  let size = start;
  ctx.font = `${weight} ${size}px ${FONT}`;
  while (size > 60 && ctx.measureText(text).width > maxWidth) { size -= 6; ctx.font = `${weight} ${size}px ${FONT}`; }
  return size;
}

export async function renderCard(spec: CardSpec): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  const [bg1, bg2, ink, hi] = PALETTE[spec.accent][spec.dark ? 'dark' : 'light'];

  const gradient = ctx.createLinearGradient(0, 0, W * 0.35, H);
  gradient.addColorStop(0, bg1);
  gradient.addColorStop(1, bg2);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.92, 0, 0, W * 0.92, 0, W * 0.9);
  glow.addColorStop(0, `${hi}44`);
  glow.addColorStop(1, `${hi}00`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const pad = 96;
  const inner = W - pad * 2;
  ctx.textBaseline = 'alphabetic';
  let y = 200;

  ctx.fillStyle = ink;
  ctx.globalAlpha = 0.75;
  ctx.font = `600 40px ${FONT}`;
  ctx.fillText(spec.kicker, pad, y);
  ctx.globalAlpha = 1;
  y += 110;

  ctx.font = `700 70px ${FONT}`;
  for (const text of spec.lead) for (const line of wrap(ctx, text, inner)) { ctx.fillText(line, pad, y); y += 84; }
  y += 40;

  const size = fit(ctx, spec.hero, 800, 300, inner);
  ctx.fillStyle = hi;
  if (ctx.measureText(spec.hero).width > inner * 0.98) {
    ctx.font = `800 ${Math.round(size * 0.66)}px ${FONT}`;
    for (const line of wrap(ctx, spec.hero, inner)) { y += Math.round(size * 0.7); ctx.fillText(line, pad, y); }
  } else { y += size * 0.85; ctx.fillText(spec.hero, pad, y); }
  y += 90;

  if (spec.art) {
    try {
      const img = await loadImage(spec.art);
      const w = inner;
      const h = (img.height / img.width) * w;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(pad, y, w, h, 40);
      ctx.clip();
      ctx.drawImage(img, pad, y, w, h);
      ctx.restore();
      y += h + 70;
    } catch { /* l'illustration est facultative */ }
  }

  ctx.fillStyle = ink;
  for (const [label, value] of spec.lines) {
    if (y > H - 260) break;
    ctx.globalAlpha = 0.8;
    ctx.font = `500 40px ${FONT}`;
    ctx.fillText(label, pad, y);
    ctx.globalAlpha = 1;
    ctx.font = `800 52px ${FONT}`;
    ctx.fillText(value, W - pad - ctx.measureText(value).width, y);
    ctx.globalAlpha = 0.18;
    ctx.fillRect(pad, y + 28, inner, 2);
    ctx.globalAlpha = 1;
    y += 98;
  }

  ctx.fillStyle = ink;
  ctx.globalAlpha = 0.7;
  ctx.font = `600 38px ${FONT}`;
  ctx.fillText(spec.footer, pad, H - 110);
  ctx.globalAlpha = 1;

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('png'))), 'image/png'));
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  // Sans attribut `download` (anciens navigateurs mobiles), on ouvre l'image : appui long pour l'enregistrer.
  if (!('download' in HTMLAnchorElement.prototype)) {
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Texte d'une slide affichée : phrases d'intro, chiffre géant et détails, lus dans le DOM de la slide. */
export function readSlideText(root: Element | null): Pick<CardSpec, 'lead' | 'hero' | 'lines'> {
  const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!root) return { lead: [], hero: '', lines: [] };
  const lead = [...root.querySelectorAll('.lead')].map(text).filter(Boolean).slice(0, 3);
  const hero = [...root.querySelectorAll('.hero')].map(text).filter(Boolean).slice(0, 1).join(' ');
  const lines = [...root.querySelectorAll('.foot > span')].map((el): [string, string] => {
    const value = el.querySelector('b');
    return [text(el).replace(text(value ?? el), '').trim(), value ? text(value) : ''];
  }).filter(([, v]) => v);
  return { lead, hero, lines };
}
