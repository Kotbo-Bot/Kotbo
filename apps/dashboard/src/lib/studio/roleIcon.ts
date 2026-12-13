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

export type RoleShape = 'none' | 'circle' | 'rounded' | 'hexagon' | 'shield' | 'star' | 'diamond' | 'scallop';

export interface ShapeSpec {
  type: RoleShape;
  fill: FillSpec;
  stroke: string;
  strokeWidth: number;
  /** Rayon des coins du carré arrondi, en % de la demi-largeur (0 = carré, 100 = rond). */
  radius: number;
  /** Taille de la forme, en % du cadre. */
  scale: number;
}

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
  flipX: boolean;
  opacity: number;
}

export const solid = (color: string): FillSpec => ({ mode: 'solid', a: color, b: color, angle: 0 });

export function defaultShape(): ShapeSpec {
  return { type: 'circle', fill: { mode: 'gradient', a: '#5865f2', b: '#8b5cf6', angle: 45 }, stroke: '#ffffff', strokeWidth: 0, radius: 30, scale: 94 };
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
    case 'shield': {
      const w = half * 0.92;
      return `<path d="M${c} ${c - half} L${c + w} ${c - half * 0.62} V${c + half * 0.1} C${c + w} ${c + half * 0.62} ${c + w * 0.45} ${c + half * 0.86} ${c} ${c + half} C${c - w * 0.45} ${c + half * 0.86} ${c - w} ${c + half * 0.62} ${c - w} ${c + half * 0.1} V${c - half * 0.62} Z" ${attrs}/>`;
    }
  }
}

/** Icônes Lucide chargées à la demande : nom -> balisage interne. */
export type IconSet = Record<string, string>;

function layerMarkup(layer: Layer, icons: IconSet): { defs: string; body: string } {
  const gid = `g-${layer.id}`;
  const defs = gradientDef(gid, layer.fill) + (layer.shadow ? `<filter id="s-${layer.id}" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="#000" flood-opacity="0.45"/></filter>` : '');
  const color = paint(gid, layer.fill);
  const cx = ICON_SIZE / 2 + layer.x;
  const cy = ICON_SIZE / 2 + layer.y;
  const flip = layer.flipX ? -1 : 1;
  const common = `opacity="${Math.min(100, Math.max(0, layer.opacity)) / 100}"${layer.shadow ? ` filter="url(#s-${layer.id})"` : ''}`;

  if (layer.kind === 'icon') {
    const inner = icons[layer.name];
    if (!inner) return { defs, body: '' };
    const k = layer.size / 24;
    return {
      defs,
      body: `<g ${common} transform="translate(${cx} ${cy}) rotate(${layer.rotation}) scale(${k * flip} ${k}) translate(-12 -12)" fill="${layer.filled ? color : 'none'}" stroke="${color}" stroke-width="${layer.strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`,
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

export function buildRoleIconSvg(shape: ShapeSpec, layers: Layer[], icons: IconSet, size = ICON_SIZE): string {
  const parts = layers.map((l) => layerMarkup(l, icons));
  const shapeFill = paint('shape-fill', shape.fill);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${ICON_SIZE} ${ICON_SIZE}"><defs>${gradientDef('shape-fill', shape.fill)}${parts.map((p) => p.defs).join('')}</defs>${shapeMarkup(shape, shapeFill)}${parts.map((p) => p.body).join('')}</svg>`;
}

/** Catégories de recherche : mots-clés sur les noms Lucide (le paquet n'en fournit pas). */
export const ICON_CATEGORIES: Record<string, string[]> = {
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
