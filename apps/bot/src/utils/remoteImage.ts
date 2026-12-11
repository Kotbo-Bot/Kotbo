import { loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';

/** Seul le CDN Discord est contacte : on ne se fie pas a l'origine de l'URL. */
export function isAllowedImageUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && /(^|\.)(discordapp\.com|discordapp\.net|discord\.com)$/.test(url.hostname);
  } catch {
    return false;
  }
}

/** Image du CDN Discord, ou `null` (URL refusee, echec, delai depasse) : l'appelant dessine un repli. */
export async function loadRemoteImage(url: string | null | undefined, timeoutMs: number): Promise<Image | null> {
  if (!isAllowedImageUrl(url)) return null;
  try {
    return await Promise.race([
      loadImage(url),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

/** Dessine l'image pour remplir le cadre, centrée ; ce qui dépasse est à la charge de l'appelant (bord ou clip). */
export function drawImageCover(ctx: SKRSContext2D, img: Image, x: number, y: number, w: number, h: number): void {
  const scale = Math.max(w / img.width, h / img.height);
  const iw = img.width * scale;
  const ih = img.height * scale;
  ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}
