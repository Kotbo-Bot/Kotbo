// Impression d'une figurine détourée : même papier et même encre que la page qui la reçoit.
import type { Canvas } from '@napi-rs/canvas';
import { createCanvas, H, type Sheet, vn, W } from './ink.ts';

const PAPER = [246, 231, 198];

export type Printed = { canvas: Canvas; left: number; top: number };

/** Tire la planche sur fond transparent, puis la rogne au plus juste. */
export function printSprite(sheet: Sheet): Printed {
  const wash = sheet.c.getImageData(0, 0, W, H).data;
  const ink = sheet.l.getImageData(0, 0, W, H).data;
  const full = createCanvas(W, H);
  const ctx = full.getContext('2d');
  const image = ctx.createImageData(W, H);
  const out = image.data;
  let left = W, top = H, right = 0, bottom = 0;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const washAlpha = wash[i + 3] / 255;
      const inkAlpha = ink[i + 3] / 255;
      const alpha = Math.max(inkAlpha, washAlpha * 0.85);
      if (alpha < 0.01) continue;

      const fine = vn(x / 2.1, y / 2.6);
      const grain = 0.97 - 0.05 * (vn(x / 46, y / 46) - 0.5) + 0.045 * (fine - 0.5);
      const worn = Math.max(0, vn(x / 3.2 + 20, y / 3.2) * 0.55 + vn(x / 60 + 33, y / 60) * 0.75 - 0.92) * 2;
      const pigment = Math.max(0, Math.min(1, washAlpha * (1 - Math.min(0.7, worn)) * (1.06 - 0.3 * vn(x / 62 + 11, y / 62 + 70) - 0.16 * (fine - 0.35))));

      // Sur le calque d'encre, le blanc efface : seul ce qui s'en écarte est du trait.
      const dark = [0, 1, 2].map((k) => 255 - (255 - ink[i + k]) * inkAlpha);
      const line = 1 - Math.min(...dark) / 255;
      const strength = Math.min(1, line * 1.12) * (1 - 0.22 * Math.max(0, fine - 0.6));
      for (let k = 0; k < 3; k++) {
        let value = PAPER[k] * grain * (1 - pigment + (pigment * wash[i + k]) / 255) * 1.03;
        if (line > 0.01) value = value * (1 - strength) + Math.max(0, (dark[k] - (1 - line) * 255) / line) * strength;
        out[i + k] = value;
      }
      out[i + 3] = alpha * 255;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }

  ctx.putImageData(image, 0, 0);
  const canvas = createCanvas(right - left + 1, bottom - top + 1);
  canvas.getContext('2d').drawImage(full, -left, -top);
  return { canvas, left, top };
}

/** Écart entre deux planches, de 0 à 255 par point. */
export function difference(first: Sheet, second: Sheet): Uint8Array {
  const a = first.c.getImageData(0, 0, W, H).data, b = second.c.getImageData(0, 0, W, H).data;
  const zone = new Uint8Array(W * H);
  for (let i = 0; i < zone.length; i++) zone[i] = Math.min(255, Math.abs(a[i * 4 + 2]! - b[i * 4 + 2]!) * 1.35);
  return zone;
}

/** Masque d'une pose : l'étoffe à gauche, le blason à droite. */
export function printMask(cloth: Uint8Array, crest: Uint8Array): Printed {
  let left = W, top = H, right = 0, bottom = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (cloth[y * W + x]! + crest[y * W + x]! < 8) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  const [width, height] = [right - left + 1, bottom - top + 1];
  const canvas = createCanvas(width * 2, height), ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width * 2, height);
  image.data.fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (top + y) * W + left + x;
      image.data[(y * width * 2 + x) * 4 + 3] = cloth[i]!;
      image.data[(y * width * 2 + width + x) * 4 + 3] = crest[i]!;
    }
  }
  ctx.putImageData(image, 0, 0);
  return { canvas, left, top };
}
