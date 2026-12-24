import { describe, expect, test } from 'bun:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { EVENT_COVER_SIZE, renderEventCover } from '../../services/features/eventCover.js';

describe('couverture d\'un événement Discord', () => {
  test('recadre n\'importe quelle image au format attendu, en JPEG', async () => {
    const square = await loadImage(createCanvas(50, 50).toBuffer('image/png'));
    const buffer = await renderEventCover(square);
    expect(buffer.subarray(0, 2).toString('hex')).toBe('ffd8');
    const cover = await loadImage(buffer);
    expect({ width: cover.width, height: cover.height }).toEqual({ ...EVENT_COVER_SIZE });
  });
});
