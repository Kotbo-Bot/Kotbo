/** Texte défilant en GIF, à la taille d'un emoji. */
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { GIF_SIZE, marqueeFrames, marqueeX } from '@kotbo/shared/studio';

export { GIF_SIZE, marqueeFrames, marqueeX };
export type MarqueeStyle = { text: string; color: string; background: string; speed: number };

export function renderMarquee(style: MarqueeStyle): Uint8Array {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = GIF_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const font = "800 84px 'Trebuchet MS', Arial, sans-serif";
  ctx.font = font;
  const textWidth = ctx.measureText(style.text).width;
  const frames = marqueeFrames(textWidth, style.speed);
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
