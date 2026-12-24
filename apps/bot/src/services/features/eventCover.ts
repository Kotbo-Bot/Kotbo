/** Image de couverture d'un événement planifié Discord. */
import { createCanvas, type Image } from '@napi-rs/canvas';
import { drawImageCover, loadRemoteImage } from '../../utils/remoteImage.js';
import { encodeCanvas } from '../../utils/canvasEncode.js';

/** Format conseillé par Discord pour la couverture d'un événement. */
export const EVENT_COVER_SIZE = { width: 800, height: 320 } as const;
const IMAGE_TIMEOUT_MS = 5_000;

export async function renderEventCover(image: Image): Promise<Buffer> {
  const { width, height } = EVENT_COVER_SIZE;
  const canvas = createCanvas(width, height);
  drawImageCover(canvas.getContext('2d'), image, 0, 0, width, height);
  return encodeCanvas(canvas, 'jpeg', 92);
}

/** Couverture tirée d'une image du CDN Discord ; absente si elle ne se charge pas. */
export async function loadEventCover(url: string | null | undefined): Promise<Buffer | undefined> {
  const image = await loadRemoteImage(url, IMAGE_TIMEOUT_MS);
  return image ? await renderEventCover(image) : undefined;
}
