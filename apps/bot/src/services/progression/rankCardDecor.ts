import { loadImage, Path2D, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import {
  getRankCardAchievement,
  RANK_CARD_BADGE_ICONS,
  RANK_CARD_TIER_COLORS,
  type RankCardAchievementTier,
  type RankCardBadgeIconId,
} from '@kotbo/shared';
import { logger } from '../../utils/logger.js';
import { drawCandyCaneBar } from './rankCardCandyBar.js';

type Gradient = ReturnType<SKRSContext2D['createLinearGradient']>;

const GOLD = ['#fde68a', '#f59e0b', '#b45309'];
const PRISM = ['#f472b6', '#facc15', '#34d399', '#22d3ee', '#a78bfa', '#f472b6'];

const BADGE_IMAGE_DIR = fileURLToPath(new URL('../../../assets/rank-badges/', import.meta.url));

// `null` memorise un fichier manquant : sans lui, un asset absent relancait un
// acces disque a chaque carte rendue. Le badge retombe alors sur son trace.
const badgeImages = new Map<string, Image | null>();

async function loadBadgeImage(image: string): Promise<Image | null> {
  const cached = badgeImages.get(image);
  if (cached !== undefined) return cached;

  try {
    const loaded = await loadImage(`${BADGE_IMAGE_DIR}${image}.png`);
    badgeImages.set(image, loaded);
    return loaded;
  } catch (error) {
    logger.warn('RankCard', `Image de badge ${image}.png illisible:`, error);
    badgeImages.set(image, null);
    return null;
  }
}

const iconPaths = new Map<RankCardBadgeIconId, Path2D>();

function iconPath(icon: RankCardBadgeIconId): Path2D {
  let path = iconPaths.get(icon);
  if (!path) {
    path = new Path2D(RANK_CARD_BADGE_ICONS[icon]);
    iconPaths.set(icon, path);
  }
  return path;
}

function linearGradient(ctx: SKRSContext2D, x0: number, y0: number, x1: number, y1: number, colors: string[]): Gradient {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  colors.forEach((color, index) => gradient.addColorStop(colors.length === 1 ? 0 : index / (colors.length - 1), color));
  return gradient;
}

/** Tirage pseudo-aléatoire à graine fixe : l'aperçu et `/rank` doivent dessiner le même ciel. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function drawRankCardPattern(ctx: SKRSContext2D, patternId: string, width: number, height: number): void {
  if (patternId === 'none') return;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, width, height, 22);
  ctx.clip();
  ctx.lineWidth = 1;

  if (patternId === 'grid') {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.beginPath();
    for (let x = 28; x < width; x += 28) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
    }
    for (let y = 28; y < height; y += 28) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
    }
    ctx.stroke();
  } else if (patternId === 'dots') {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
    for (let row = 0, y = 11; y < height; row++, y += 22) {
      for (let x = row % 2 ? 22 : 11; x < width; x += 22) {
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (patternId === 'diagonal') {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.beginPath();
    for (let x = -height; x < width; x += 16) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x + height, height);
    }
    ctx.stroke();
  } else if (patternId === 'hexagons') {
    const radius = 20;
    const stepX = Math.sqrt(3) * radius;
    const stepY = 1.5 * radius;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.beginPath();
    for (let row = 0; row * stepY < height + radius; row++) {
      for (let col = -1; col * stepX < width + stepX; col++) {
        const cx = col * stepX + (row % 2 ? stepX / 2 : 0);
        const cy = row * stepY;
        for (let side = 0; side <= 6; side++) {
          const angle = Math.PI / 6 + (side * Math.PI) / 3;
          const px = cx + radius * Math.cos(angle);
          const py = cy + radius * Math.sin(angle);
          if (side === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
      }
    }
    ctx.stroke();
  } else if (patternId === 'stars') {
    const random = seededRandom(7);
    for (let i = 0; i < 110; i++) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.08 + random() * 0.27).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(random() * width, random() * height, 0.6 + random() * 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    for (let group = 0; group < 4; group++) {
      const originX = (group + 0.5) * (width / 4) + (random() - 0.5) * 80;
      const originY = 40 + random() * (height - 80);
      const points = Array.from({ length: 4 }, () => [originX + (random() - 0.5) * 120, originY + (random() - 0.5) * 90]);
      ctx.beginPath();
      points.forEach(([x, y], index) => (index === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.stroke();
      for (const [x, y] of points) {
        ctx.beginPath();
        ctx.arc(x, y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (patternId === 'garland') {
    drawSnowfall(ctx, width, height);
    drawGarland(ctx, width);
  } else if (patternId === 'circuit') {
    const random = seededRandom(23);
    ctx.lineWidth = 1.2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
    for (let y = 18; y < height; y += 34) {
      for (let x = 10; x < width; x += 60) {
        if (random() < 0.45) continue;
        const run = 18 + random() * 26;
        const bend = (random() < 0.5 ? -1 : 1) * (8 + random() * 10);
        const endX = x + run + Math.abs(bend);
        const endY = y + bend;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + run, y);
        ctx.lineTo(endX, endY);
        ctx.stroke();
        for (const [px, py] of [[x, y], [endX, endY]]) {
          ctx.beginPath();
          ctx.arc(px, py, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  ctx.restore();
}

function fillDisc(ctx: SKRSContext2D, cx: number, cy: number, radius: number, fill: string | Gradient): void {
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawSnowflake(ctx: SKRSContext2D, x: number, y: number, size: number, alpha: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
  ctx.lineWidth = 1.2;
  ctx.lineCap = 'round';
  for (let branch = 0; branch < 6; branch++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -size);
    ctx.moveTo(0, -size * 0.55);
    ctx.lineTo(-size * 0.25, -size * 0.75);
    ctx.moveTo(0, -size * 0.55);
    ctx.lineTo(size * 0.25, -size * 0.75);
    ctx.stroke();
  }
  ctx.restore();
}

/** Flocons fins partout, quelques cristaux à droite de l'avatar. */
function drawSnowfall(ctx: SKRSContext2D, width: number, height: number): void {
  const random = seededRandom(12);
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = `rgba(255, 255, 255, ${(0.08 + random() * 0.3).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(random() * width, random() * height, 0.7 + random() * 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 9; i++) {
    drawSnowflake(ctx, 260 + random() * (width - 300), 20 + random() * (height - 70), 5 + random() * 6, 0.12 + random() * 0.12);
  }
}

const GARLAND_BULBS = ['#ef4444', '#facc15', '#22c55e', '#38bdf8'];
const GARLAND_SPANS = 4;
const GARLAND_SAG = 26;

/** Guirlande lumineuse en festons le long du bord haut. */
function drawGarland(ctx: SKRSContext2D, width: number): void {
  const spanWidth = (width + 40) / GARLAND_SPANS;
  let bulb = 0;
  ctx.lineWidth = 2;
  for (let span = 0; span < GARLAND_SPANS; span++) {
    const x0 = -20 + span * spanWidth;
    const x1 = x0 + spanWidth;
    const midX = (x0 + x1) / 2;
    const top = 4;
    const low = top + GARLAND_SAG * 2;
    ctx.strokeStyle = 'rgba(20, 40, 28, 0.95)';
    ctx.beginPath();
    ctx.moveTo(x0, top);
    ctx.quadraticCurveTo(midX, low, x1, top);
    ctx.stroke();
    // Points de la courbe de Bézier quadratique, où pendent les ampoules.
    for (let t = 0.12; t < 0.95; t += 0.152) {
      const x = (1 - t) ** 2 * x0 + 2 * (1 - t) * t * midX + t ** 2 * x1;
      const y = (1 - t) ** 2 * top + 2 * (1 - t) * t * low + t ** 2 * top;
      const color = GARLAND_BULBS[bulb++ % GARLAND_BULBS.length];
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 14;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x, y + 7, 3.6, 5.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#4b5563';
      ctx.fillRect(x - 2.5, y, 5, 3);
    }
  }
}

const CANDY_STRIPES = 16;

/** Anneau en sucre d'orge : rayures rouges sur blanc. */
function drawCandyRing(ctx: SKRSContext2D, cx: number, cy: number, radius: number): void {
  fillDisc(ctx, cx, cy, radius + 6, '#f8fafc');
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 6, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#dc2626';
  for (let stripe = 0; stripe < CANDY_STRIPES; stripe++) {
    const angle = (stripe * Math.PI * 2) / CANDY_STRIPES;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius + 8, angle, angle + Math.PI / CANDY_STRIPES);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// Bonnet en pixel art, dans les rouges du traîneau du dashboard. `X` est le
// creux sous la pointe repliée, `L` le reflet, `G` l'ombre de la fourrure.
const SANTA_HAT_PALETTE: Record<string, string> = {
  R: '#d32f2f',
  D: '#8e1b1b',
  X: '#5a0f0f',
  L: '#ef5350',
  W: '#f5f5f5',
  G: '#b0bec5',
};
const SANTA_HAT_OUTLINE = '#1a0505';
const SANTA_HAT = [
  '........LLRRRR............',
  '......LLRRRRRRRRD.........',
  '.....LRRRRRRRRRRRRDD......',
  '....LRRRRRRRRRRRRRRRDD....',
  '...LRRRRRRRRRRRDDDDRRRD...',
  '...LRRRRRRRRRRDXXXXDDRRD..',
  '..LRRRRRRRRRRRDXXXXXXDRD..',
  '..LRRRRRRRRRRRRDXXXXXWWW..',
  '.LRRRRRRRRRRRRRDXXXXWWWWW.',
  '.LRRRRRRRRRRRRRRDXXXWWWGW.',
  'WWWWWWWWWWWWWWWWWWW.WGGW..',
  'WWWWWWWWWWWWWWWWWWWW.GG...',
  'WGWWWGWWWWGWWWWGWWGW......',
  '.GGGGGGGGGGGGGGGGGG.......',
];
const SANTA_HAT_PIXEL = 5;
// La fourrure mord sur le haut de l'avatar, le pompon pend hors de l'anneau.
const SANTA_HAT_OVERLAP = 36;
const SANTA_HAT_SHIFT_X = 8;

function isHatPixel(x: number, y: number): boolean {
  const cell = SANTA_HAT[y]?.[x];
  return cell !== undefined && cell !== '.';
}

function drawSantaHat(ctx: SKRSContext2D, cx: number, cy: number, radius: number): void {
  const px = SANTA_HAT_PIXEL;
  const columns = SANTA_HAT[0].length;
  const x0 = Math.round(cx - (columns * px) / 2 + SANTA_HAT_SHIFT_X);
  const y0 = Math.round(cy - radius - SANTA_HAT.length * px + SANTA_HAT_OVERLAP);

  // Contour d'un pixel autour du dessin, comme le pixel art du dashboard.
  ctx.fillStyle = SANTA_HAT_OUTLINE;
  for (let y = -1; y <= SANTA_HAT.length; y++) {
    for (let x = -1; x <= columns; x++) {
      if (isHatPixel(x, y)) continue;
      if (isHatPixel(x + 1, y) || isHatPixel(x - 1, y) || isHatPixel(x, y + 1) || isHatPixel(x, y - 1)) {
        ctx.fillRect(x0 + x * px, y0 + y * px, px, px);
      }
    }
  }
  SANTA_HAT.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell === '.') return;
      ctx.fillStyle = SANTA_HAT_PALETTE[cell];
      ctx.fillRect(x0 + x * px, y0 + y * px, px, px);
    });
  });
}

export type AvatarFrameGeometry = {
  cx: number;
  cy: number;
  radius: number;
  accentStart: string;
  accentEnd: string;
  backdrop: string;
};

/** Anneau et disque de fond, dessinés sous l'avatar. */
export function drawAvatarFrameBase(ctx: SKRSContext2D, frameId: string, frame: AvatarFrameGeometry): void {
  const { cx, cy, radius, accentStart, accentEnd, backdrop } = frame;
  const accent = linearGradient(ctx, cx - radius, cy - radius, cx + radius, cy + radius, [accentStart, accentEnd]);

  switch (frameId) {
    case 'double':
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 2;
      ctx.strokeStyle = accent;
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      fillDisc(ctx, cx, cy, radius + 4, accent);
      break;
    case 'dashed': {
      const segments = 18;
      const span = ((Math.PI * 2) / segments) * 0.62;
      ctx.save();
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = accent;
      for (let i = 0; i < segments; i++) {
        const start = (i * Math.PI * 2) / segments - Math.PI / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 5, start, start + span);
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
    case 'glow':
      ctx.save();
      ctx.shadowColor = accentEnd;
      ctx.shadowBlur = 26;
      fillDisc(ctx, cx, cy, radius + 4, accent);
      ctx.restore();
      break;
    case 'laurel':
      fillDisc(ctx, cx, cy, radius + 4, linearGradient(ctx, cx, cy - radius, cx, cy + radius, GOLD));
      break;
    case 'radar': {
      // Repères aux quatre points cardinaux seulement : la pastille de statut
      // occupe la diagonale bas-droite.
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.5;
      for (const offset of [11, 18]) {
        ctx.beginPath();
        ctx.arc(cx, cy, radius + offset, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (let quarter = 0; quarter < 4; quarter++) {
        const angle = (quarter * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * (radius + 7), cy + Math.sin(angle) * (radius + 7));
        ctx.lineTo(cx + Math.cos(angle) * (radius + 21), cy + Math.sin(angle) * (radius + 21));
        ctx.stroke();
      }
      ctx.restore();
      fillDisc(ctx, cx, cy, radius + 4, accent);
      break;
    }
    case 'santa_hat':
      drawCandyRing(ctx, cx, cy, radius);
      break;
    case 'prism': {
      const conic = ctx.createConicGradient(0, cx, cy);
      PRISM.forEach((color, index) => conic.addColorStop(index / (PRISM.length - 1), color));
      fillDisc(ctx, cx, cy, radius + 6, conic);
      break;
    }
    default:
      fillDisc(ctx, cx, cy, radius + 4, accent);
  }

  fillDisc(ctx, cx, cy, radius + 1, backdrop);
}

/** Ornements qui débordent sur l'avatar, dessinés après lui. */
export function drawAvatarFrameOverlay(ctx: SKRSContext2D, frameId: string, frame: AvatarFrameGeometry): void {
  const { cx, cy, radius, backdrop } = frame;

  if (frameId === 'laurel') {
    const leafRadius = radius + 14;
    const tilt = 0.45;
    ctx.save();
    ctx.fillStyle = linearGradient(ctx, cx, cy - leafRadius, cx, cy + leafRadius, GOLD);
    ctx.strokeStyle = backdrop;
    ctx.lineWidth = 1.5;
    for (let degrees = 120; degrees <= 240; degrees += 20) {
      const left = (degrees * Math.PI) / 180;
      const right = Math.PI - left;
      for (const [angle, rotation] of [[left, left + Math.PI / 2 + tilt], [right, right + Math.PI / 2 - tilt]]) {
        ctx.beginPath();
        ctx.ellipse(cx + leafRadius * Math.cos(angle), cy + leafRadius * Math.sin(angle), 8, 3.4, rotation, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  if (frameId === 'santa_hat') {
    drawSantaHat(ctx, cx, cy, radius);
    return;
  }

  if (frameId === 'crown') {
    const size = 40;
    const scale = size / 24;
    // La base de la couronne (y = 22 sur la grille de l'icône) mord sur l'anneau
    // pour qu'elle paraisse posée sur l'avatar et non flottante au-dessus.
    const x = cx - 12 * scale;
    const y = cy - radius + 8 - 22 * scale;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const path = iconPath('crown');
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3 / scale;
    ctx.strokeStyle = backdrop;
    ctx.stroke(path);
    ctx.fillStyle = linearGradient(ctx, 0, 5, 0, 22, GOLD);
    ctx.fill(path, 'evenodd');
    ctx.restore();
  }
}

export type ProgressBarGeometry = {
  x: number;
  y: number;
  width: number;
  height: number;
  progress: number;
  accentStart: string;
  accentEnd: string;
};

function roundRectPath(ctx: SKRSContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

export function drawProgressBar(ctx: SKRSContext2D, barStyleId: string, bar: ProgressBarGeometry): void {
  if (barStyleId === 'candy_cane') {
    drawCandyCaneBar(ctx, bar);
    return;
  }

  const { x, y, width, height, progress, accentStart, accentEnd } = bar;
  const radius = height / 2;
  const track = 'rgba(255, 255, 255, 0.06)';

  if (barStyleId === 'segmented') {
    const segments = 24;
    const gap = 4;
    const segmentWidth = (width - gap * (segments - 1)) / segments;
    const filled = Math.round(progress * segments);
    const fill = linearGradient(ctx, x, 0, x + width, 0, [accentStart, accentEnd]);
    for (let i = 0; i < segments; i++) {
      roundRectPath(ctx, x + i * (segmentWidth + gap), y, segmentWidth, height, 4);
      ctx.fillStyle = i < filled ? fill : track;
      ctx.fill();
    }
    return;
  }

  roundRectPath(ctx, x, y, width, height, radius);
  ctx.fillStyle = track;
  ctx.fill();
  if (progress <= 0) return;

  const filledWidth = Math.max(height, width * progress);
  roundRectPath(ctx, x, y, filledWidth, height, radius);
  ctx.fillStyle = linearGradient(ctx, x, 0, x + filledWidth, 0, [accentStart, accentEnd]);
  ctx.fill();

  if (barStyleId === 'striped') {
    ctx.save();
    roundRectPath(ctx, x, y, filledWidth, height, radius);
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    for (let stripe = x - height; stripe < x + filledWidth; stripe += 14) {
      ctx.beginPath();
      ctx.moveTo(stripe, y + height);
      ctx.lineTo(stripe + height, y);
      ctx.lineTo(stripe + height + 7, y);
      ctx.lineTo(stripe + 7, y + height);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

export const RANK_BADGE_RADIUS = 15;
const RANK_BADGE_GAP = 10;

export function tierTextColor(tier: RankCardAchievementTier): string {
  return RANK_CARD_TIER_COLORS[tier][0];
}

/** Aligne les badges à partir de `startX`, centrés verticalement sur `centerY`. */
export async function drawRankCardBadges(
  ctx: SKRSContext2D,
  badges: string[],
  startX: number,
  centerY: number,
): Promise<void> {
  let cx = startX + RANK_BADGE_RADIUS;

  for (const id of badges) {
    const achievement = getRankCardAchievement(id);
    if (!achievement) continue;
    const colors = RANK_CARD_TIER_COLORS[achievement.tier];
    const image = achievement.image ? await loadBadgeImage(achievement.image) : null;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, centerY, RANK_BADGE_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = linearGradient(ctx, cx - RANK_BADGE_RADIUS, centerY - RANK_BADGE_RADIUS, cx + RANK_BADGE_RADIUS, centerY + RANK_BADGE_RADIUS, colors);
    ctx.stroke();

    // Une image de badge est une tuile carrée : à taille égale elle paraît plus
    // petite qu'une icône pleine. Sa demi-diagonale reste sous le rayon du
    // badge, elle ne déborde donc pas du liseré.
    const size = RANK_BADGE_RADIUS * (image ? 1.35 : 1.2);
    if (image) {
      ctx.drawImage(image, cx - size / 2, centerY - size / 2, size, size);
    } else {
      const scale = size / 24;
      ctx.translate(cx - size / 2, centerY - size / 2);
      ctx.scale(scale, scale);
      ctx.fillStyle = linearGradient(ctx, 0, 0, 24, 24, colors);
      ctx.fill(iconPath(achievement.icon), 'evenodd');
    }
    ctx.restore();

    cx += RANK_BADGE_RADIUS * 2 + RANK_BADGE_GAP;
  }
}
