import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { encodeCanvas } from '../../utils/canvasEncode.js';

const SRC = fileURLToPath(new URL('../../', import.meta.url));

describe('encodage des images', () => {
  test('rend l image dans le format demandé, aux bonnes dimensions', async () => {
    for (const format of ['png', 'jpeg', 'webp'] as const) {
      const image = await loadImage(await encodeCanvas(createCanvas(40, 30), format));
      expect([image.width, image.height]).toEqual([40, 30]);
    }
  });

  test('la qualité demandée est appliquée', async () => {
    const canvas = createCanvas(200, 200);
    const ctx = canvas.getContext('2d');
    for (let i = 0; i < 200; i++) {
      ctx.fillStyle = `hsl(${i * 37} 80% 50%)`;
      ctx.fillRect((i * 53) % 200, (i * 31) % 200, 20, 20);
    }
    const [low, high] = [await encodeCanvas(canvas, 'jpeg', 10), await encodeCanvas(canvas, 'jpeg', 95)];
    expect(low.length).toBeLessThan(high.length);
  });

  test('aucun dessin n appelle canvas.encode directement : la toile pourrait être libérée en cours de route', () => {
    const direct = (readdirSync(SRC, { recursive: true }) as string[])
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => file.endsWith('.ts') && !file.startsWith('tests') && file !== 'utils/canvasEncode.ts')
      .filter((file) => /\.encode\(\s*['"](?:png|jpeg|webp|avif)['"]/.test(readFileSync(SRC + file, 'utf8')));
    expect(direct).toEqual([]);
  });
});
