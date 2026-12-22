import type { Canvas } from '@napi-rs/canvas';

/** Toiles en cours d'encodage. Les retenir ici empêche le ramasse-miettes de les libérer. */
const encoding = new Set<Canvas>();

/**
 * Encode une toile hors du fil principal, sans risque pour le processus.
 *
 * `canvas.encode` ne retient pas la toile qu'il lit depuis un autre fil. Si plus rien d'autre ne
 * la référence, comme dans `return canvas.encode('png')`, elle peut être libérée en cours de
 * route : erreur de segmentation, et tout le bot s'arrête.
 */
export async function encodeCanvas(canvas: Canvas, format: 'png' | 'jpeg' | 'webp', quality?: number): Promise<Buffer> {
  encoding.add(canvas);
  try {
    return await (format === 'png' ? canvas.encode('png') : canvas.encode(format, quality));
  } finally {
    encoding.delete(canvas);
  }
}
