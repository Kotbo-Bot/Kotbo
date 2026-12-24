/** Rendu navigateur : SVG → PNG, téléchargement. Séparé de roleIcon.ts pour que celui-ci reste testable sans DOM. */
import { ICON_SIZE } from '@kotbo/shared/studio';

/** Discord refuse au-delà de 256 Ko, pour les emojis comme pour les icônes de rôle. */
export const MAX_IMAGE_BYTES = 256 * 1024;

/** `data:` et non `blob:` : la CSP de production (nginx.conf) n'autorise pas les images `blob:`. */
export const svgDataUrl = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Charge une image et la peint sur un canvas. `crossOrigin` évite un canvas illisible avec le CDN Discord. */
export async function imageToCanvas(src: string, width: number, height: number): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(img, 0, 0, width, height);
  return canvas;
}

export const svgToCanvas = (svg: string, width: number, height: number) => imageToCanvas(svgDataUrl(svg), width, height);

export async function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('canvas');
  return blob;
}

export async function svgToPng(svg: string, size = ICON_SIZE): Promise<Blob> {
  return canvasToPng(await svgToCanvas(svg, size, size));
}

/** Coupe une bande en tuiles carrées de `tile` px, de gauche à droite. */
export function sliceTiles(source: HTMLCanvasElement, count: number, tile: number): HTMLCanvasElement[] {
  return Array.from({ length: count }, (_, i) => {
    const part = document.createElement('canvas');
    part.width = tile;
    part.height = tile;
    part.getContext('2d')!.drawImage(source, i * tile, 0, tile, tile, 0, 0, tile, tile);
    return part;
  });
}

/** Largeur d'un texte dans la police et l'espacement du badge. */
export function measureText(text: string, font: string, weight: number, italic: boolean, size: number, letterSpacing: number): number {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${font}`;
  return ctx.measureText(text).width + letterSpacing * [...text].length;
}

/** Une tuile en fichier PNG, ou une erreur `too-big` si Discord la refuserait. */
export async function tileToFile(tile: HTMLCanvasElement, name: string): Promise<File> {
  const blob = await canvasToPng(tile);
  if (blob.size > MAX_IMAGE_BYTES) throw new Error('too-big');
  return new File([blob], `${name}.png`, { type: 'image/png' });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function readImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('read'));
    reader.readAsDataURL(file);
  });
}
