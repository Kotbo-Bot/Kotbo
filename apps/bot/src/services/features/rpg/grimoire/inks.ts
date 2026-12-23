/** Clarté au-delà de laquelle une encre ne se lit plus sur le parchemin. */
const MAX_LUMINANCE = 0.14;

/** Le rouge baisse moins vite : un or foncé à parts égales vire à l'olive, ici il devient bronze. */
const DARKEN = [0.965, 0.925, 0.93];

const linear = (channel: number): number => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);

/** Couleur choisie par un serveur, foncée au besoin pour rester lisible. `fallback` si elle est invalide. */
export function readableInk(color: string, fallback: string): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return fallback;

  let channels = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const luminance = ([r, g, b]: number[]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  while (luminance(channels) > MAX_LUMINANCE) channels = channels.map((channel, i) => channel * DARKEN[i]);

  return `#${channels.map((channel) => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`;
}
