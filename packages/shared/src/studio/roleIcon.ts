/**
 * Icône de rôle : une forme et des calques (icône, texte, image) assemblés en
 * un seul SVG 256×256. Le même SVG sert à l'aperçu et à l'export PNG, donc ce
 * qu'on voit est exactement ce qui part sur Discord.
 */

export const ICON_SIZE = 256;

export interface FillSpec {
  mode: 'solid' | 'gradient';
  a: string;
  b: string;
  /** Degrés, 0 = de gauche à droite. */
  angle: number;
}

export type RoleShape =
  | 'none' | 'circle' | 'rounded' | 'hexagon' | 'shield' | 'star' | 'diamond' | 'scallop'
  | 'flower' | 'seal' | 'crest' | 'shieldWide' | 'shieldRound' | 'banner' | 'triangle';

export interface ShapeSpec {
  type: RoleShape;
  fill: FillSpec;
  stroke: string;
  strokeWidth: number;
  /** Rayon des coins du carré arrondi, en % de la demi-largeur (0 = carré, 100 = rond). */
  radius: number;
  /** Taille de la forme, en % du cadre. */
  scale: number;
  /** Étirement horizontal et vertical, en % (100 = proportions d'origine). */
  width: number;
  height: number;
  /** Rotation de la forme seule, en degrés. */
  rotation: number;
}

export interface ShadowSpec {
  color: string;
  /** En %. */
  opacity: number;
  blur: number;
  x: number;
  y: number;
}

/** Zone large : un décalage ou un flou poussé à fond ne doit pas être rogné par le filtre. */
export const shadowFilter = (id: string, s: ShadowSpec) =>
  `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="${s.x}" dy="${s.y}" stdDeviation="${s.blur}" flood-color="${escapeXml(s.color)}" flood-opacity="${s.opacity / 100}"/></filter>`;

export interface Layer {
  id: string;
  kind: 'icon' | 'text' | 'image';
  /** Nom Lucide pour `icon`. */
  name: string;
  text: string;
  font: string;
  /** Data URL pour `image`. */
  image: string;
  fill: FillSpec;
  /** Côté de l'icône, en px du cadre 256. */
  size: number;
  /** Décalage du centre, en px du cadre (−128…128). */
  x: number;
  y: number;
  rotation: number;
  /** Épaisseur du trait Lucide. */
  strokeWidth: number;
  filled: boolean;
  shadow: boolean;
  shadowStyle: ShadowSpec;
  flipX: boolean;
  opacity: number;
}

export const solid = (color: string): FillSpec => ({ mode: 'solid', a: color, b: color, angle: 0 });

export function defaultShape(): ShapeSpec {
  return { type: 'circle', fill: { mode: 'gradient', a: '#5865f2', b: '#8b5cf6', angle: 45 }, stroke: '#ffffff', strokeWidth: 0, radius: 30, scale: 94, width: 100, height: 100, rotation: 0 };
}

export function newLayer(kind: Layer['kind'], patch: Partial<Layer> = {}): Layer {
  return {
    id: Math.random().toString(36).slice(2, 8),
    kind,
    name: 'crown',
    text: 'A',
    font: 'Arial, sans-serif',
    image: '',
    fill: solid('#ffffff'),
    size: 120,
    x: 0,
    y: 0,
    rotation: 0,
    strokeWidth: 2,
    filled: false,
    shadow: false,
    shadowStyle: { color: '#000000', opacity: 45, blur: 8, x: 0, y: 8 },
    flipX: false,
    opacity: 100,
    ...patch,
  };
}

export function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}

/** Dégradé SVG ; `null` pour un aplat, que l'on met directement dans l'attribut. */
export function gradientDef(id: string, fill: FillSpec): string {
  if (fill.mode !== 'gradient') return '';
  const rad = (fill.angle * Math.PI) / 180;
  const x = Math.cos(rad) / 2;
  const y = Math.sin(rad) / 2;
  return `<linearGradient id="${id}" x1="${0.5 - x}" y1="${0.5 - y}" x2="${0.5 + x}" y2="${0.5 + y}"><stop offset="0" stop-color="${escapeXml(fill.a)}"/><stop offset="1" stop-color="${escapeXml(fill.b)}"/></linearGradient>`;
}

export const paint = (id: string, fill: FillSpec) => (fill.mode === 'gradient' ? `url(#${id})` : escapeXml(fill.a));

/** Polygone régulier ou étoilé, centré dans le cadre. */
function polygon(points: number, outer: number, inner: number | null, rotation = -90): string {
  const c = ICON_SIZE / 2;
  const total = inner ? points * 2 : points;
  return Array.from({ length: total }, (_, i) => {
    const r = inner && i % 2 === 1 ? inner : outer;
    const a = ((rotation + (360 / total) * i) * Math.PI) / 180;
    return `${(c + r * Math.cos(a)).toFixed(2)},${(c + r * Math.sin(a)).toFixed(2)}`;
  }).join(' ');
}

/** Pastille crantée façon badge vérifié : un cercle dont le rayon ondule. */
function scallopPoints(radius: number): string {
  const c = ICON_SIZE / 2;
  return Array.from({ length: 96 }, (_, i) => {
    const a = (i / 96) * Math.PI * 2;
    const r = radius * (0.93 + 0.07 * Math.cos(a * 10));
    return `${(c + r * Math.cos(a)).toFixed(2)},${(c + r * Math.sin(a)).toFixed(2)}`;
  }).join(' ');
}

/** Contours dessinés dans un cadre de 24, mis à l'échelle de la forme. */
const UNIT_PATHS: Partial<Record<RoleShape, string>> = {
  crest: 'M12 2c1.8 1.4 4.3 2.2 8 2.3v6.2c0 4.6-3.3 8.2-8 11.5C7.3 18.7 4 15.1 4 10.5V4.3C7.7 4.2 10.2 3.4 12 2z',
  shieldWide: 'M12 2.5c3 2 6.5 2.8 10 2.8v7c0 4.2-4.5 7.5-10 9.7C6.5 20 2 16.5 2 12.3v-7C5.5 5.3 9 4.5 12 2.5z',
  shieldRound: 'M12 2c1.6 1.1 3.4 1.8 5.8 1.9 1.3.1 2.2 1 2.2 2.3v6.3c0 4.3-3.4 7.6-8 9.5-4.6-1.9-8-5.2-8-9.5V6.2c0-1.3.9-2.2 2.2-2.3C8.6 3.8 10.4 3.1 12 2z',
  banner: 'M4 3h16v11l-8 7-8-7z',
  triangle: 'M12 3l10 18H2z',
};

/** Cercle dont le rayon ondule : `lobes` bosses de profondeur `depth` (fleur, sceau). */
function wavyPoints(radius: number, lobes: number, depth: number): string {
  const c = ICON_SIZE / 2;
  return Array.from({ length: 160 }, (_, i) => {
    const a = (i / 160) * Math.PI * 2;
    const r = radius * (1 - depth + depth * Math.cos(a * lobes));
    return `${(c + r * Math.sin(a)).toFixed(2)},${(c - r * Math.cos(a)).toFixed(2)}`;
  }).join(' ');
}

export function shapeMarkup(shape: ShapeSpec, fillRef: string): string {
  if (shape.type === 'none') return '';
  const half = (ICON_SIZE / 2) * (Math.min(100, Math.max(10, shape.scale)) / 100);
  const c = ICON_SIZE / 2;
  const attrs = `fill="${fillRef}" stroke="${shape.strokeWidth > 0 ? escapeXml(shape.stroke) : 'none'}" stroke-width="${shape.strokeWidth}" stroke-linejoin="round"`;
  switch (shape.type) {
    case 'circle':
      return `<circle cx="${c}" cy="${c}" r="${half}" ${attrs}/>`;
    case 'rounded':
      return `<rect x="${c - half}" y="${c - half}" width="${half * 2}" height="${half * 2}" rx="${(half * Math.min(100, Math.max(0, shape.radius))) / 100}" ${attrs}/>`;
    case 'hexagon':
      return `<polygon points="${polygon(6, half, null)}" ${attrs}/>`;
    case 'star':
      return `<polygon points="${polygon(5, half, half * 0.45)}" ${attrs}/>`;
    case 'diamond':
      return `<polygon points="${polygon(4, half * 1.1, null)}" ${attrs}/>`;
    case 'scallop':
      return `<polygon points="${scallopPoints(half)}" ${attrs}/>`;
    case 'flower':
      return `<polygon points="${wavyPoints(half * 1.04, 8, 0.14)}" ${attrs}/>`;
    case 'seal':
      return `<polygon points="${wavyPoints(half * 1.02, 12, 0.08)}" ${attrs}/>`;
    case 'crest':
    case 'shieldWide':
    case 'shieldRound':
    case 'banner':
    case 'triangle':
      return `<path d="${UNIT_PATHS[shape.type]}" transform="translate(${c} ${c}) scale(${(half / 10).toFixed(4)}) translate(-12 -12)" ${attrs}/>`;
    case 'shield': {
      const w = half * 0.92;
      return `<path d="M${c} ${c - half} L${c + w} ${c - half * 0.62} V${c + half * 0.1} C${c + w} ${c + half * 0.62} ${c + w * 0.45} ${c + half * 0.86} ${c} ${c + half} C${c - w * 0.45} ${c + half * 0.86} ${c - w} ${c + half * 0.62} ${c - w} ${c + half * 0.1} V${c - half * 0.62} Z" ${attrs}/>`;
    }
  }
}

/** Icônes Lucide chargées à la demande : nom -> balisage interne. */
export type IconSet = Record<string, string>;

/** Les icônes `disco-*` et `pap-*` (Papicons) sont des aplats, les Lucide des traits. */
export const isFlatIcon = (name: string): boolean => name.startsWith('disco-') || name.startsWith('pap-');

export function iconPaint(name: string, color: string, filled: boolean, strokeWidth: number): string {
  if (isFlatIcon(name)) return `fill="${color}" stroke="none"`;
  return `fill="${filled ? color : 'none'}" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`;
}

function layerMarkup(layer: Layer, icons: IconSet): { defs: string; body: string } {
  const gid = `g-${layer.id}`;
  const defs = gradientDef(gid, layer.fill) + (layer.shadow ? shadowFilter(`s-${layer.id}`, layer.shadowStyle) : '');
  const color = paint(gid, layer.fill);
  const cx = ICON_SIZE / 2 + layer.x;
  const cy = ICON_SIZE / 2 + layer.y;
  const flip = layer.flipX ? -1 : 1;
  const common = `opacity="${Math.min(100, Math.max(0, layer.opacity)) / 100}"`;

  if (layer.kind === 'icon') {
    const inner = icons[layer.name];
    if (!inner) return { defs, body: '' };
    const k = layer.size / 24;
    return {
      defs,
      body: `<g ${common} transform="translate(${cx} ${cy}) rotate(${layer.rotation}) scale(${k * flip} ${k}) translate(-12 -12)" ${iconPaint(layer.name, color, layer.filled, layer.strokeWidth)}>${inner}</g>`,
    };
  }
  if (layer.kind === 'text') {
    return {
      defs,
      body: `<text ${common} transform="translate(${cx} ${cy}) rotate(${layer.rotation}) scale(${flip} 1)" text-anchor="middle" dominant-baseline="central" font-family="${escapeXml(layer.font)}" font-weight="700" font-size="${layer.size}" fill="${color}">${escapeXml(layer.text)}</text>`,
    };
  }
  if (!layer.image.startsWith('data:image/')) return { defs, body: '' };
  const s = layer.size;
  return {
    defs,
    body: `<image ${common} href="${escapeXml(layer.image)}" x="${-s / 2}" y="${-s / 2}" width="${s}" height="${s}" preserveAspectRatio="xMidYMid meet" transform="translate(${cx} ${cy}) rotate(${layer.rotation}) scale(${flip} 1)"/>`,
  };
}

/** Étire et tourne la forme autour du centre du cadre ; sans réglage, le balisage reste tel quel. */
export function placeShape(shape: ShapeSpec, markup: string): string {
  const w = shape.width ?? 100;
  const h = shape.height ?? 100;
  const r = shape.rotation ?? 0;
  if (!markup || (w === 100 && h === 100 && r === 0)) return markup;
  const c = ICON_SIZE / 2;
  return `<g transform="translate(${c} ${c}) rotate(${r}) scale(${w / 100} ${h / 100}) translate(${-c} ${-c})">${markup}</g>`;
}

export function buildRoleIconSvg(shape: ShapeSpec, layers: Layer[], icons: IconSet, size = ICON_SIZE): string {
  // L'ombre enveloppe le calque : réglée en px du cadre, elle ne suit ni son échelle ni sa rotation.
  const parts = layers.map((l) => {
    const part = layerMarkup(l, icons);
    return l.shadow && part.body ? { ...part, body: `<g filter="url(#s-${l.id})">${part.body}</g>` } : part;
  });
  const shapeFill = paint('shape-fill', shape.fill);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${ICON_SIZE} ${ICON_SIZE}"><defs>${gradientDef('shape-fill', shape.fill)}${parts.map((p) => p.defs).join('')}</defs>${placeShape(shape, shapeMarkup(shape, shapeFill))}${parts.map((p) => p.body).join('')}</svg>`;
}

/** Catégories de recherche : mots-clés sur les noms Lucide (le paquet n'en fournit pas). */
export const ICON_CATEGORIES: Record<string, string[]> = {
  papicons: ['pap-'],
  illustrated: ['disco-'],
  gaming: ['sword', 'shield', 'gamepad', 'trophy', 'crown', 'skull', 'ghost', 'dice', 'puzzle', 'target', 'axe', 'bomb', 'wand', 'castle', 'medal', 'flame'],
  discord: ['hash', 'message', 'mic', 'headphones', 'volume', 'bot', 'at-sign', 'users', 'user', 'bell', 'megaphone', 'video'],
  nature: ['leaf', 'tree', 'flower', 'sun', 'moon', 'cloud', 'snowflake', 'mountain', 'waves', 'droplet', 'wind', 'sprout', 'star'],
  animal: ['cat', 'dog', 'bird', 'fish', 'rabbit', 'turtle', 'bug', 'squirrel', 'rat', 'snail', 'worm', 'panda', 'bone', 'paw'],
  food: ['pizza', 'coffee', 'cake', 'cookie', 'apple', 'beer', 'wine', 'burger', 'egg', 'cherry', 'citrus', 'ice-cream', 'soup', 'sandwich'],
  tech: ['code', 'terminal', 'cpu', 'server', 'database', 'wifi', 'monitor', 'smartphone', 'laptop', 'git', 'binary', 'bug', 'cloud', 'keyboard'],
  design: ['palette', 'brush', 'pen', 'pencil', 'image', 'layers', 'shapes', 'scissors', 'ruler', 'pipette', 'sparkles', 'frame'],
  sport: ['dumbbell', 'bike', 'football', 'goal', 'medal', 'trophy', 'volleyball', 'swimming', 'timer', 'flag'],
  sign: ['check', 'x', 'alert', 'info', 'help', 'ban', 'lock', 'key', 'shield', 'heart', 'star', 'zap', 'arrow', 'plus', 'minus'],
  shape: ['circle', 'square', 'triangle', 'hexagon', 'octagon', 'pentagon', 'diamond', 'heart', 'star', 'cross'],
};

/** Noms d'icônes filtrés par recherche libre et catégorie. */
export function filterIcons(names: string[], query: string, category: string): string[] {
  const q = query.trim().toLowerCase();
  const words = category ? ICON_CATEGORIES[category] ?? [] : [];
  return names.filter((n) => (!q || n.includes(q)) && (!category || words.some((w) => n.includes(w))));
}
