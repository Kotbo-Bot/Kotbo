/** Texte défilant en GIF, à la taille d'un emoji. */
import { GIFEncoder, applyPalette, quantize } from 'gifenc';

export const GIF_SIZE = 128;
export type MarqueeStyle = { text: string; color: string; background: string; speed: number };

/** Décalage de l'image `i` sur `frames` : entre par la droite, sort par la gauche, et boucle. */
export const marqueeX = (i: number, frames: number, textWidth: number): number =>
  GIF_SIZE - ((GIF_SIZE + textWidth) * i) / frames;

export function renderMarquee(style: MarqueeStyle): Uint8Array {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = GIF_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const font = "800 84px 'Trebuchet MS', Arial, sans-serif";
  ctx.font = font;
  const textWidth = ctx.measureText(style.text).width;
  // Plafonné pour rester sous les 256 Ko de Discord.
  const frames = Math.min(60, Math.max(12, Math.round((GIF_SIZE + textWidth) / style.speed)));
  const gif = GIFEncoder();
  for (let i = 0; i < frames; i++) {
    ctx.fillStyle = style.background;
    ctx.fillRect(0, 0, GIF_SIZE, GIF_SIZE);
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = style.color;
    ctx.fillText(style.text, marqueeX(i, frames, textWidth), GIF_SIZE / 2);
    const { data } = ctx.getImageData(0, 0, GIF_SIZE, GIF_SIZE);
    const palette = quantize(data, 32);
    gif.writeFrame(applyPalette(data, palette), GIF_SIZE, GIF_SIZE, { palette, delay: 60 });
  }
  gif.finish();
  return gif.bytes();
}
