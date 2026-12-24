/** Couleur stable d'un module : le nom est du texte libre, la teinte vient donc d'un hachage. */
const PALETTE = ['#b23a2e', '#c2410c', '#7c3aed', '#4338ca', '#a4510a', '#17703c', '#0f766e', '#1d4ed8', '#be185d', '#a16207', '#9333ea', '#4d7c0f', '#475569', '#0e7490', '#0369a1', '#6d28d9'];

export function moduleColor(name: string): string {
  let hash = 0;
  for (const ch of name.trim().toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}
