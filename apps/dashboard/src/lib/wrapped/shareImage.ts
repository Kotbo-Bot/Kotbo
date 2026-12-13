/**
 * Repli de dessin pour les images à partager (PNG 1080×1920) : canvas, sans dépendance. Le rendu normal vient des
 * routes serveur `/api/og/wrapped/...` (voir `shareImages.ts`) ; on ne dessine ici que si le lien n'est pas public,
 * si la slide n'a pas d'image serveur ou si la route répond une erreur. Même DA que le Wrapped (aplat, logo, nacre),
 * pas une capture pixel à pixel.
 */
import { isCustomEmoji } from './format';
import { WRAPPED_FLAT, WRAPPED_INK, WRAPPED_YEAR, drawHoloFlat, drawPearl, drawWrappedLogo } from '@kotbo/contracts';
import type { StoryAccent } from './stories';
import type { RecapTile } from './recap';
import { fetchShareImage, shareImageUrl, type ShareSource } from './shareImages';
import { API_BASE_URL } from '../api/client';

/** Les trois formats du sélecteur de partage. */
export type ShareLayout = 'portrait' | 'wide' | 'list';
export const LAYOUT_SIZE: Record<ShareLayout, { w: number; h: number }> = {
  portrait: { w: 1080, h: 1920 },
  wide: { w: 1920, h: 1080 },
  list: { w: 1080, h: 1080 },
};

export interface CardSpec {
  accent: StoryAccent;
  /** Carte de fin : panneau nacré et chiffres en tuiles, au lieu de l'aplat d'une slide. */
  recap?: boolean;
  kicker: string;
  /** Phrases d'introduction, au-dessus du chiffre. */
  lead: string[];
  /** Le chiffre ou le mot géant. */
  hero: string;
  /** Détails, une ligne chacun : « libellé : valeur ». */
  lines: Array<[string, string]>;
  footer: string;
  layout?: ShareLayout;
}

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

/** Réduit la taille de police jusqu'à ce que le texte tienne sur la largeur. */
function fit(ctx: CanvasRenderingContext2D, text: string, weight: number, start: number, maxWidth: number, min = 60): number {
  let size = start;
  ctx.font = `${weight} ${size}px ${FONT}`;
  while (size > min && ctx.measureText(text).width > maxWidth) { size -= 6; ctx.font = `${weight} ${size}px ${FONT}`; }
  return size;
}

const TILES = ['violet', 'blue', 'orange', 'green', 'rose', 'cyan'] as const;

function drawText(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, weight: number, size: number, maxWidth: number, color: string) {
  fit(ctx, value, weight, size, maxWidth, 24);
  ctx.fillStyle = color;
  ctx.fillText(value, x, y, maxWidth);
}

const BG = '#0b0a14';

function dark(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);
}

/** Portrait 1080×1920 : carte nacrée en haut, tuiles holographiques dessous. */
function drawRecap(ctx: CanvasRenderingContext2D, spec: CardSpec) {
  dark(ctx, W, H);
  drawPearl(ctx, 60, 60, 960, 700, 64);
  drawWrappedLogo(ctx, Path2D, (W - 459) / 2, 130, 360);
  ctx.textAlign = 'center';
  drawText(ctx, spec.hero, W / 2, 600, 900, 96, 860, WRAPPED_INK);
  drawText(ctx, spec.kicker, W / 2, 690, 600, 42, 860, WRAPPED_INK);
  ctx.textAlign = 'left';
  spec.lines.slice(0, 6).forEach(([label, value], i) => {
    const x = 60 + (i % 2) * 492;
    const y = 792 + Math.floor(i / 2) * 340;
    drawHoloFlat(ctx, WRAPPED_FLAT[TILES[i]], x, y, 468, 316, 48);
    drawText(ctx, label, x + 40, y + 80, 700, 38, 388, '#fff');
    drawText(ctx, value, x + 40, y + 260, 900, 120, 388, '#fff');
  });
}

/** Large 1920×1080 : carte nacrée à gauche, six tuiles à droite. */
function drawWide(ctx: CanvasRenderingContext2D, spec: CardSpec) {
  const w = 1920;
  dark(ctx, w, 1080);
  drawPearl(ctx, 60, 60, 660, 960, 64);
  drawWrappedLogo(ctx, Path2D, 60 + (660 - 459) / 2, 150, 360);
  ctx.textAlign = 'center';
  drawText(ctx, spec.hero, 390, 700, 900, 84, 580, WRAPPED_INK);
  drawText(ctx, spec.kicker, 390, 780, 600, 40, 580, WRAPPED_INK);
  drawText(ctx, spec.footer, 390, 960, 600, 32, 580, WRAPPED_INK);
  ctx.textAlign = 'left';
  spec.lines.slice(0, 6).forEach(([label, value], i) => {
    const x = 760 + (i % 3) * 384;
    const y = 60 + Math.floor(i / 3) * 492;
    drawHoloFlat(ctx, WRAPPED_FLAT[TILES[i]], x, y, 360, 468, 48);
    drawText(ctx, label, x + 36, y + 80, 700, 36, 290, '#fff');
    drawText(ctx, value, x + 36, y + 400, 900, 120, 290, '#fff');
  });
}

/** Liste 1080×1080 : un fond holographique et les chiffres en lignes. */
function drawList(ctx: CanvasRenderingContext2D, spec: CardSpec) {
  const s = 1080;
  dark(ctx, s, s);
  drawHoloFlat(ctx, WRAPPED_FLAT[spec.accent], 0, 0, s, s, 0);
  drawWrappedLogo(ctx, Path2D, 80, 70, 150);
  ctx.textAlign = 'right';
  drawText(ctx, spec.kicker, s - 80, 130, 700, 36, 640, '#fff');
  ctx.textAlign = 'left';
  drawText(ctx, spec.hero, 80, 330, 900, 120, 920, '#fff');
  const rows = spec.lines.slice(0, 6);
  const rowH = Math.min(112, (s - 400 - 140) / Math.max(rows.length, 1));
  rows.forEach(([label, value], i) => {
    const y = 390 + i * (rowH + 14);
    ctx.beginPath();
    ctx.roundRect(80, y, s - 160, rowH, 32);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fill();
    drawText(ctx, label, 120, y + rowH * 0.62, 600, 38, 480, '#fff');
    ctx.textAlign = 'right';
    drawText(ctx, value, s - 120, y + rowH * 0.64, 900, 56, 360, '#fff');
    ctx.textAlign = 'left';
  });
  drawText(ctx, spec.footer, 80, s - 50, 600, 30, 900, 'rgba(255,255,255,0.8)');
}

function drawStory(ctx: CanvasRenderingContext2D, spec: CardSpec) {
  const pad = 96;
  const inner = W - pad * 2;
  drawHoloFlat(ctx, WRAPPED_FLAT[spec.accent], 0, 0, W, H, 0);
  // Le « 26 » coupé des pochettes.
  ctx.font = `900 760px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillText('26', W - ctx.measureText('26').width * 0.9, 420);
  drawWrappedLogo(ctx, Path2D, pad, 110, 200);
  drawText(ctx, spec.kicker, pad, 440, 700, 42, inner, '#fff');
  let y = 580;
  ctx.font = `700 70px ${FONT}`;
  for (const text of spec.lead) for (const line of wrap(ctx, text, inner)) { ctx.fillText(line, pad, y); y += 84; }
  y += 40;
  const size = fit(ctx, spec.hero, 900, 320, inner);
  if (ctx.measureText(spec.hero).width > inner * 0.98) {
    ctx.font = `900 ${Math.round(size * 0.66)}px ${FONT}`;
    for (const line of wrap(ctx, spec.hero, inner)) { y += Math.round(size * 0.7); ctx.fillText(line, pad, y); }
  } else { y += size * 0.85; ctx.fillText(spec.hero, pad, y); }
  y += 130;
  for (const [label, value] of spec.lines) {
    if (y > H - 220) break;
    ctx.font = `800 52px ${FONT}`;
    ctx.fillStyle = '#fff';
    ctx.fillText(value, W - pad - ctx.measureText(value).width, y);
    drawText(ctx, label, pad, y, 500, 40, inner - 300, '#fff');
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(pad, y + 28, inner, 2);
    y += 98;
  }
  drawText(ctx, spec.footer, pad, H - 100, 700, 38, inner, '#fff');
}

export async function renderCard(spec: CardSpec): Promise<Blob> {
  const layout = spec.layout ?? 'portrait';
  const size = LAYOUT_SIZE[layout];
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.textBaseline = 'alphabetic';
  if (!spec.recap) drawStory(ctx, spec);
  else if (layout === 'wide') drawWide(ctx, spec);
  else if (layout === 'list') drawList(ctx, spec);
  else drawRecap(ctx, spec);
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

/** Image de la carte de fin au format choisi : celle du serveur (portrait, lien public) ou le canvas. */
export async function recapBlob(
  source: ShareSource | null,
  card: { kicker: string; title: string; hero: string; tiles: RecapTile[] },
  layout: ShareLayout = 'portrait',
): Promise<Blob> {
  const remote = source && layout === 'portrait' ? await fetchShareImage(shareImageUrl(source, 'recap', API_BASE_URL)).catch(() => null) : null;
  if (remote) return remote;
  const lines = card.tiles.filter((t) => t.value && !isCustomEmoji(t.value)).slice(0, layout === 'list' ? 6 : 8).map((t): [string, string] => [t.label, t.value as string]);
  return renderCard({ accent: 'violet', recap: true, layout, kicker: card.kicker, lead: [card.title], hero: card.hero, lines, footer: 'Kotbo Wrapped 2026' });
}

export async function downloadRecapCard(source: ShareSource | null, card: { kicker: string; title: string; hero: string; tiles: RecapTile[] }): Promise<void> {
  downloadBlob(await recapBlob(source, card), `wrapped-${WRAPPED_YEAR}-recap.png`);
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
