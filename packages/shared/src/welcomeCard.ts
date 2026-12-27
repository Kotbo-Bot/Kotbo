/**
 * Cartes d'arrivée, de départ et de boost : un dessin unique, joué par le canvas
 * du bot (envoi) et par celui du navigateur (aperçu de l'éditeur).
 */

export const CARD_WIDTH = 800;
export const CARD_HEIGHT = 300;
export const MAX_CARD_ELEMENTS = 20;
const MAX_TEXT = 100;

export type CardKind = 'welcome' | 'leave' | 'boost';
export type CardBackground = 'KOTBO' | 'LIGHT' | 'DARK' | 'CUSTOM';

/** `x`,`y` : centre de l'avatar et du rectangle ; pour un texte, centre horizontal et ligne de base. */
export type AvatarElement = { id: string; type: 'avatar'; x: number; y: number; size: number; radius: number; ring: string; ringWidth: number };
export type TextElement = { id: string; type: 'text'; x: number; y: number; size: number; color: string; bold: boolean; upper: boolean; text: string };
export type RectElement = { id: string; type: 'rect'; x: number; y: number; width: number; height: number; radius: number; color: string };
export type CardElement = AvatarElement | TextElement | RectElement;

export type CardDesign = {
  background: { from: string; to: string };
  imageOpacity: number;
  border: string;
  glow: string;
  elements: CardElement[];
};

export type CardPalette = { from: string; to: string; title: string; name: string; subtitle: string; border: string; glow: string };

/** Couleurs de la carte selon le fond choisi ; le texte s'adapte à la clarté du fond. */
export function cardPalette(background: CardBackground, customColor: string | null): CardPalette {
  const dark = { title: '#ffffff', name: '#57f287', subtitle: '#b8bcc8' };
  if (background === 'LIGHT') {
    return { from: '#f4f5f7', to: '#e5e7eb', title: '#111827', name: '#047857', subtitle: '#4b5563', border: '#5865f259', glow: '#5865f214' };
  }
  if (background === 'DARK') {
    return { from: '#0b0e14', to: '#0b0e14', ...dark, border: '#ffffff1f', glow: '#00000000' };
  }
  if (background === 'CUSTOM' && customColor) {
    const r = parseInt(customColor.slice(1, 3), 16);
    const g = parseInt(customColor.slice(3, 5), 16);
    const b = parseInt(customColor.slice(5, 7), 16);
    const light = (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
    return light
      ? { from: customColor, to: customColor, title: '#111827', name: '#065f46', subtitle: '#374151', border: '#00000033', glow: '#00000000' }
      : { from: customColor, to: customColor, ...dark, border: '#ffffff33', glow: '#00000000' };
  }
  return { from: '#0b0e14', to: '#161a29', ...dark, border: '#5865f24d', glow: '#5865f226' };
}

/** La carte historique : sans design enregistré, le rendu reste celui-ci. */
export function defaultCardDesign(palette: CardPalette = cardPalette('KOTBO', null)): CardDesign {
  const text = (id: string, y: number, size: number, color: string, bold: boolean, value: string, upper = false): TextElement =>
    ({ id, type: 'text', x: 400, y, size, color, bold, upper, text: value });
  return {
    background: { from: palette.from, to: palette.to },
    imageOpacity: 50,
    border: palette.border,
    glow: palette.glow,
    elements: [
      { id: 'avatar', type: 'avatar', x: 400, y: 85, size: 110, radius: 50, ring: '#5865f2', ringWidth: 3 },
      text('title', 195, 36, palette.title, true, '{title}'),
      text('name', 230, 24, palette.name, true, '{username}', true),
      text('subtitle', 265, 14, palette.subtitle, false, '{subtitle}'),
    ],
  };
}

/** `#rrggbb` ou `#rrggbbaa` : la valeur finit dans un fillStyle de canvas. */
const color = (v: unknown): string | null =>
  typeof v === 'string' && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ? v.toLowerCase() : null;

const num = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v))) : null;

function parseElement(raw: unknown): CardElement | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const id = typeof e.id === 'string' && /^[\w-]{1,24}$/.test(e.id) ? e.id : null;
  const x = num(e.x, 0, CARD_WIDTH);
  const y = num(e.y, 0, CARD_HEIGHT);
  if (id === null || x === null || y === null) return null;
  if (e.type === 'avatar') {
    const size = num(e.size, 24, CARD_HEIGHT);
    const radius = num(e.radius, 0, 50);
    const ring = color(e.ring);
    const ringWidth = num(e.ringWidth, 0, 20);
    if (size === null || radius === null || ring === null || ringWidth === null) return null;
    return { id, type: 'avatar', x, y, size, radius, ring, ringWidth };
  }
  if (e.type === 'text') {
    const size = num(e.size, 8, 96);
    const fill = color(e.color);
    if (size === null || fill === null || typeof e.text !== 'string') return null;
    return { id, type: 'text', x, y, size, color: fill, bold: e.bold === true, upper: e.upper === true, text: e.text.slice(0, MAX_TEXT) };
  }
  if (e.type === 'rect') {
    const width = num(e.width, 1, CARD_WIDTH);
    const height = num(e.height, 1, CARD_HEIGHT);
    const radius = num(e.radius, 0, CARD_HEIGHT / 2);
    const fill = color(e.color);
    if (width === null || height === null || radius === null || fill === null) return null;
    return { id, type: 'rect', x, y, width, height, radius, color: fill };
  }
  return null;
}

/** Design issu d'un JSON non fiable ; `null` dès qu'une valeur est invalide. */
export function parseCardDesign(raw: unknown): CardDesign | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const bg = (d.background ?? {}) as Record<string, unknown>;
  const from = color(bg.from);
  const to = color(bg.to);
  const border = color(d.border);
  const glow = color(d.glow);
  const imageOpacity = num(d.imageOpacity, 0, 100);
  if (from === null || to === null || border === null || glow === null || imageOpacity === null) return null;
  if (!Array.isArray(d.elements) || d.elements.length > MAX_CARD_ELEMENTS) return null;
  const elements = d.elements.map(parseElement);
  if (elements.some((e) => e === null)) return null;
  return { background: { from, to }, imageOpacity, border, glow, elements: elements as CardElement[] };
}

export type CardAssets = {
  /** Image déjà chargée (navigateur ou @napi-rs/canvas), ou `null`. */
  avatar: unknown;
  background: { width: number; height: number } | null;
  /** Remplace `{title}`, `{username}`, etc. */
  text: (template: string) => string;
  font: (size: number, weight: 'normal' | 'bold') => string;
};

function roundRectPath(ctx: CanvasContext, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/** Contour de l'avatar : cercle à 50 %, carré arrondi en dessous. */
function avatarPath(ctx: CanvasContext, e: AvatarElement, grow: number): void {
  const size = e.size + grow * 2;
  ctx.beginPath();
  if (e.radius >= 50) {
    ctx.arc(e.x, e.y, size / 2, 0, Math.PI * 2);
    ctx.closePath();
    return;
  }
  roundRectPath(ctx, e.x - size / 2, e.y - size / 2, size, size, (size * e.radius) / 100);
}

// Le bot et le navigateur ont chacun leur type de contexte 2D, incompatibles entre eux.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CanvasContext = any;

export function drawCard(ctx: CanvasContext, design: CardDesign, assets: CardAssets): void {
  const W = CARD_WIDTH, H = CARD_HEIGHT;
  ctx.clearRect(0, 0, W, H);

  const gradient = ctx.createLinearGradient(0, 0, W, H);
  gradient.addColorStop(0, design.background.from);
  gradient.addColorStop(1, design.background.to);
  roundRectPath(ctx, 0, 0, W, H, 16);
  ctx.fillStyle = gradient;
  ctx.fill();

  if (assets.background && design.imageOpacity > 0) {
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 16);
    ctx.clip();
    const scale = Math.max(W / assets.background.width, H / assets.background.height);
    const width = assets.background.width * scale;
    const height = assets.background.height * scale;
    ctx.globalAlpha = design.imageOpacity / 100;
    ctx.drawImage(assets.background, (W - width) / 2, (H - height) / 2, width, height);
    ctx.restore();
  }

  ctx.strokeStyle = design.border;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, W - 2, H - 2);

  const glow = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, 350);
  glow.addColorStop(0, design.glow);
  glow.addColorStop(1, '#00000000');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  for (const e of design.elements) {
    if (e.type === 'rect') {
      roundRectPath(ctx, e.x - e.width / 2, e.y - e.height / 2, e.width, e.height, e.radius);
      ctx.fillStyle = e.color;
      ctx.fill();
    } else if (e.type === 'avatar') {
      ctx.save();
      avatarPath(ctx, e, 0);
      if (assets.avatar) {
        ctx.clip();
        ctx.drawImage(assets.avatar, e.x - e.size / 2, e.y - e.size / 2, e.size, e.size);
      } else {
        ctx.fillStyle = '#5865f2';
        ctx.fill();
      }
      ctx.restore();
      if (e.ringWidth > 0) {
        avatarPath(ctx, e, 1);
        ctx.strokeStyle = e.ring;
        ctx.lineWidth = e.ringWidth;
        ctx.stroke();
      }
    } else {
      const value = assets.text(e.text);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = e.color;
      ctx.font = assets.font(e.size, e.bold ? 'bold' : 'normal');
      ctx.fillText(e.upper ? value.toUpperCase() : value, e.x, e.y);
    }
  }
  ctx.textAlign = 'left';
}
