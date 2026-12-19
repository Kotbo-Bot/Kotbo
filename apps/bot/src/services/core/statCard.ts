/**
 * Kit commun des images de statistiques : panneau sombre, en-tête du serveur,
 * lignes à rang et valeur en pastille. Palette et polices des cartes Open Graph.
 */
import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas';
import { OG_ACCENT, UI, drawGuildAvatar, drawLogo, ensureFonts, fitText, font, hexToRgba, roundRect } from '../system/ogImageService.js';

export { OG_ACCENT, UI, fitText, font, hexToRgba, roundRect };

export const STAT_PAD = 32;
export const ROW_H = 52;
export const ROW_GAP = 8;
const SCALE = 2;
const PODIUM = ['#fbbf24', '#d4d4d8', '#d97706'];

export interface StatRow {
  label: string;
  value: string;
  avatarUrl?: string | null;
  /** Avancement 0..1, dessiné en filet sous la ligne. */
  progress?: number;
  badge?: string;
}

/** Toile rendue en 2x : le texte reste net une fois réduit par Discord. */
export function createStatCanvas(width: number, height: number) {
  ensureFonts();
  const canvas = createCanvas(width * SCALE, height * SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  roundRect(ctx, 0, 0, width, height, 24, UI.background);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, width * 0.7);
  glow.addColorStop(0, hexToRgba(OG_ACCENT, 0.14));
  glow.addColorStop(1, hexToRgba(OG_ACCENT, 0));
  roundRect(ctx, 0, 0, width, height, 24, glow);
  roundRect(ctx, 0.5, 0.5, width - 1, height - 1, 24, undefined, UI.border);
  return { canvas, ctx };
}

/** En-tête : icône, titre, sous-titre. Occupe 64 px à partir de STAT_PAD. */
export async function drawStatHeader(ctx: SKRSContext2D, width: number, title: string, subtitle: string, iconUrl?: string | null) {
  if (iconUrl) await drawGuildAvatar(ctx, iconUrl, STAT_PAD, STAT_PAD, 64, title);
  else drawLogo(ctx, STAT_PAD, STAT_PAD, 64);
  const x = STAT_PAD + 80;
  ctx.fillStyle = UI.text;
  ctx.font = font(28, 'title');
  ctx.fillText(fitText(ctx, title, width - x - STAT_PAD), x, STAT_PAD + 29);
  ctx.fillStyle = UI.textMuted;
  ctx.font = font(16, 'medium');
  ctx.fillText(fitText(ctx, subtitle, width - x - STAT_PAD), x, STAT_PAD + 55);
}

export function drawSectionTitle(ctx: SKRSContext2D, label: string, x: number, y: number) {
  roundRect(ctx, x, y - 14, 4, 16, 2, OG_ACCENT);
  ctx.fillStyle = UI.text;
  ctx.font = font(18, 'semibold');
  ctx.fillText(label, x + 14, y);
}

export async function drawAvatar(ctx: SKRSContext2D, url: string | null, label: string, cx: number, cy: number, r: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = UI.cardRaised;
  ctx.fill();
  ctx.clip();
  const image = url ? await loadImage(url).catch(() => null) : null;
  if (image) ctx.drawImage(image, cx - r, cy - r, r * 2, r * 2);
  else {
    ctx.fillStyle = UI.textSecondary;
    ctx.font = font(Math.round(r * 0.9), 'semibold');
    ctx.textAlign = 'center';
    ctx.fillText((label.replace(/^[@#]/, '')[0] ?? '?').toUpperCase(), cx, cy + r * 0.33);
    ctx.textAlign = 'left';
  }
  ctx.restore();
}

export async function drawStatRow(ctx: SKRSContext2D, row: StatRow, rank: number | null, x: number, y: number, w: number) {
  roundRect(ctx, x, y, w, ROW_H, 12, UI.card);
  let cursor = x + 16;

  if (rank !== null) {
    const color = PODIUM[rank - 1];
    roundRect(ctx, x + 6, y + 6, 40, ROW_H - 12, 9, color ? hexToRgba(color, 0.16) : UI.background);
    ctx.fillStyle = color ?? UI.textMuted;
    ctx.font = font(18, 'title');
    ctx.textAlign = 'center';
    ctx.fillText(String(rank), x + 26, y + 33);
    ctx.textAlign = 'left';
    cursor = x + 58;
  }

  if (row.avatarUrl !== undefined) {
    await drawAvatar(ctx, row.avatarUrl, row.label, cursor + 15, y + ROW_H / 2, 15);
    cursor += 40;
  }

  ctx.font = font(17, 'semibold');
  const pillW = ctx.measureText(row.value).width + 24;
  roundRect(ctx, x + w - pillW - 8, y + 10, pillW, ROW_H - 20, 8, UI.cardRaised);
  ctx.fillStyle = UI.text;
  ctx.fillText(row.value, x + w - pillW + 4, y + 32);

  let right = x + w - pillW - 18;
  if (row.badge) {
    ctx.font = font(12, 'semibold');
    const badgeW = ctx.measureText(row.badge).width + 16;
    right -= badgeW + 8;
    roundRect(ctx, right + 8, y + 15, badgeW, 22, 11, hexToRgba(OG_ACCENT, 0.18));
    ctx.fillStyle = OG_ACCENT;
    ctx.fillText(row.badge, right + 16, y + 30);
  }

  ctx.fillStyle = UI.textSecondary;
  ctx.font = font(17, 'medium');
  ctx.fillText(fitText(ctx, row.label, right - cursor), cursor, y + 32);

  if (row.progress !== undefined) {
    const track = right - cursor;
    roundRect(ctx, cursor, y + 41, track, 4, 2, UI.cardRaised);
    if (row.progress > 0) roundRect(ctx, cursor, y + 41, Math.max(4, track * Math.min(1, row.progress)), 4, 2, OG_ACCENT);
  }
}

/** Colonne de lignes classées ; renvoie la hauteur occupée. */
export async function drawStatList(
  ctx: SKRSContext2D,
  rows: StatRow[],
  x: number,
  y: number,
  w: number,
  emptyLabel: string,
  ranked = true,
): Promise<number> {
  if (rows.length === 0) {
    roundRect(ctx, x, y, w, ROW_H, 12, UI.card);
    ctx.fillStyle = UI.textFaint;
    ctx.font = font(15, 'medium');
    ctx.fillText(fitText(ctx, emptyLabel, w - 32), x + 16, y + 31);
    return ROW_H;
  }
  for (const [index, row] of rows.entries()) {
    await drawStatRow(ctx, row, ranked ? index + 1 : null, x, y + index * (ROW_H + ROW_GAP), w);
  }
  return rows.length * (ROW_H + ROW_GAP) - ROW_GAP;
}

/** Tuile d'un chiffre clé, 92 px de haut. */
export function drawStatTile(ctx: SKRSContext2D, label: string, value: string, x: number, y: number, w: number, h = 92) {
  roundRect(ctx, x, y, w, h, 14, UI.card, UI.border);
  ctx.fillStyle = UI.textMuted;
  ctx.font = font(14, 'medium');
  ctx.fillText(fitText(ctx, label, w - 32), x + 16, y + 30);
  ctx.fillStyle = UI.text;
  ctx.font = font(30, 'title');
  ctx.fillText(fitText(ctx, value, w - 32), x + 16, y + h - 22);
}

export function drawStatFooter(ctx: SKRSContext2D, width: number, height: number, left: string) {
  ctx.fillStyle = UI.textFaint;
  ctx.font = font(13, 'medium');
  ctx.fillText(fitText(ctx, left, width - STAT_PAD * 2 - 110), STAT_PAD, height - 20);
  drawLogo(ctx, width - STAT_PAD - 66, height - 33, 18);
  ctx.fillStyle = UI.textMuted;
  ctx.font = font(13, 'semibold');
  ctx.fillText('Kotbo', width - STAT_PAD - 42, height - 19);
}

/** Courbes pleines avec aire en dégradé, grille et dates. */
export function drawAreaChart(
  ctx: SKRSContext2D,
  series: { label: string; color: string; values: number[] }[],
  dates: string[],
  x: number,
  y: number,
  w: number,
  h: number,
  emptyLabel: string,
) {
  roundRect(ctx, x, y, w, h, 14, UI.card, UI.border);
  if (dates.length === 0) {
    ctx.fillStyle = UI.textFaint;
    ctx.font = font(15, 'medium');
    ctx.textAlign = 'center';
    ctx.fillText(emptyLabel, x + w / 2, y + h / 2);
    ctx.textAlign = 'left';
    return;
  }

  const left = x + 56;
  const top = y + 44;
  const innerW = w - 76;
  const innerH = h - 76;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const px = (i: number) => left + (dates.length === 1 ? innerW / 2 : (i * innerW) / (dates.length - 1));
  const py = (v: number) => top + innerH - (v / max) * innerH;

  ctx.font = font(11, 'medium');
  ctx.textAlign = 'right';
  for (let i = 0; i <= 3; i++) {
    const gy = top + (innerH * i) / 3;
    ctx.fillStyle = UI.border;
    ctx.fillRect(left, gy, innerW, 1);
    ctx.fillStyle = UI.textFaint;
    ctx.fillText(Math.round(max - (max * i) / 3).toLocaleString('fr-FR'), left - 8, gy + 4);
  }

  for (const { color, values } of series) {
    const path = () => {
      ctx.beginPath();
      values.forEach((v, i) => (i === 0 ? ctx.moveTo(px(i), py(v)) : ctx.lineTo(px(i), py(v))));
    };
    const fill = ctx.createLinearGradient(0, top, 0, top + innerH);
    fill.addColorStop(0, hexToRgba(color, 0.28));
    fill.addColorStop(1, hexToRgba(color, 0));
    path();
    ctx.lineTo(px(values.length - 1), top + innerH);
    ctx.lineTo(px(0), top + innerH);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    path();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = UI.textFaint;
  const ticks = Math.min(5, dates.length);
  for (let i = 0; i < ticks; i++) {
    const index = ticks === 1 ? 0 : Math.round((i * (dates.length - 1)) / (ticks - 1));
    const [, month, day] = (dates[index] ?? '').split('-');
    ctx.fillText(`${day}/${month}`, px(index), top + innerH + 20);
  }
  ctx.textAlign = 'left';

  let legendX = x + 16;
  ctx.font = font(13, 'medium');
  for (const { label, color } of series) {
    roundRect(ctx, legendX, y + 16, 10, 10, 3, color);
    ctx.fillStyle = UI.textSecondary;
    ctx.fillText(label, legendX + 16, y + 26);
    legendX += ctx.measureText(label).width + 36;
  }
}
