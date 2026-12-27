/** Mesures du Studio communes au dashboard et au rendu serveur (MCP). */

export const BANNER_SIZES = {
  embed: { width: 1200, height: 400 },
  event: { width: 1600, height: 640 },
  server: { width: 960, height: 540 },
  icon: { width: 512, height: 512 },
  splash: { width: 1920, height: 1080 },
} as const;
export type BannerSize = keyof typeof BANNER_SIZES;

/** Plus grande taille de police qui fait tenir le texte dans `maxWidth`. `measure` donne la largeur à 100 px. */
export function fitFontSize(text: string, maxWidth: number, maxSize: number, measure: (text: string) => number): number {
  const at100 = measure(text);
  return at100 > 0 ? Math.min(maxSize, Math.floor((maxWidth / at100) * 100)) : maxSize;
}

export const GIF_SIZE = 128;

/** Décalage de l'image `i` sur `frames` : entre par la droite, sort par la gauche, et boucle. */
export const marqueeX = (i: number, frames: number, textWidth: number): number =>
  GIF_SIZE - ((GIF_SIZE + textWidth) * i) / frames;

/** Plafonné pour rester sous les 256 Ko de Discord. */
export const marqueeFrames = (textWidth: number, speed: number): number =>
  Math.min(60, Math.max(12, Math.round((GIF_SIZE + textWidth) / speed)));

/** Semaines (lundi en tête) couvrant le mois. */
export function posterDays(month: Date): Date[] {
  const year = month.getFullYear();
  const index = month.getMonth();
  const offset = (new Date(year, index, 1).getDay() + 6) % 7;
  const count = Math.ceil((offset + new Date(year, index + 1, 0).getDate()) / 7) * 7;
  return Array.from({ length: count }, (_, i) => new Date(year, index, 1 - offset + i));
}
