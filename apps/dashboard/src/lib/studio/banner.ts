/** Bannières du Studio : un SVG autonome, testable sans DOM. */
import { escapeXml } from '@kotbo/shared/studio';

export const BANNER_SIZES = {
  embed: { width: 1200, height: 400 },
  event: { width: 1600, height: 640 },
  server: { width: 960, height: 540 },
  icon: { width: 512, height: 512 },
  splash: { width: 1920, height: 1080 },
} as const;
export type BannerSize = keyof typeof BANNER_SIZES;

export type BannerStyle = {
  size: BannerSize;
  title: string;
  subtitle: string;
  from: string;
  to: string;
  textColor: string;
  align: 'left' | 'center';
  /** Data URL de l'image de fond, vide pour le dégradé seul. */
  image: string;
  /** Voile noir sur l'image, en %, pour garder le texte lisible. */
  shade: number;
};

export const BANNER_FONT = "'Trebuchet MS', Arial, sans-serif";

/** Plus grande taille de police qui fait tenir le texte dans `maxWidth`. `measure` donne la largeur à 100 px. */
export function fitFontSize(text: string, maxWidth: number, maxSize: number, measure: (text: string) => number): number {
  const at100 = measure(text);
  return at100 > 0 ? Math.min(maxSize, Math.floor((maxWidth / at100) * 100)) : maxSize;
}

export function buildBannerSvg(style: BannerStyle, titleSize: number, subtitleSize: number): string {
  const { width, height } = BANNER_SIZES[style.size];
  const x = style.align === 'center' ? width / 2 : width * 0.07;
  const anchor = style.align === 'center' ? 'middle' : 'start';
  const subtitle = style.subtitle.trim();
  const titleY = height / 2 + titleSize * 0.35 - (subtitle ? subtitleSize * 0.8 : 0);
  const text = (value: string, y: number, size: number, weight: number) =>
    `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="${BANNER_FONT}" font-size="${size}" font-weight="${weight}" fill="${escapeXml(style.textColor)}">${escapeXml(value)}</text>`;
  const background = style.image
    ? `<image href="${escapeXml(style.image)}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>` +
      `<rect width="${width}" height="${height}" fill="#000" opacity="${style.shade / 100}"/>`
    : `<rect width="${width}" height="${height}" fill="url(#bg)"/>`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${escapeXml(style.from)}"/><stop offset="1" stop-color="${escapeXml(style.to)}"/></linearGradient></defs>` +
    background +
    text(style.title, titleY, titleSize, 800) +
    (subtitle ? text(subtitle, titleY + subtitleSize * 1.7, subtitleSize, 400) : '') +
    `</svg>`
  );
}
