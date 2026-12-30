/**
 * Images de L'Archipel, style « Plein jour » : mer turquoise, îles en léger relief, nuages
 * blancs sur ce qui n'est pas exploré.
 *
 * ELLE NE DÉCIDE RIEN : la mer, les cases connues et les textes traduits lui sont fournis.
 * Deux vues partagent le même dessin d'île : la carte centrée sur le bateau, et l'île de près.
 * Tout est ancré aux coordonnées de la mer : rien ne change de forme quand le bateau avance.
 */

import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { logger } from '../../../utils/logger.js';
import { SeededRng } from '../../../utils/seededRng.js';
import { ensureFonts, font } from '../../system/ogImageService.js';
import { cellKey, lairCells, neighbors, parseCell, type Island, type IslandType, type Sea, type SeaTheme } from './archipelagoMap.js';
import { isTown, type Encounter, type Kraken } from './archipelagoEngine.js';
import type { FoeKind } from './archipelagoFoes.js';
import { SEA_PALETTES, paletteOf, type LandColors, type SeaPalette } from './archipelagoPalette.js';
import type { Pet, Ship, WornDecors } from './archipelagoShip.js';
import { villageLandmarks, type Landmark, type SeaScene, type Shoreline } from './archipelagoTown.js';
import {
  CORAL, CREW_COLORS, FOE_SPRITES, LANTERN_Y, SAIL_COLORS,
  boat, bottle, box, buoy, campfire, castaway, chest, current, flare, kraken, lighthouse, merchant, oval, padlock, palm, parchment, pine, pirates, polygon, ruins, storm, stroke, tree, volcano, whale, whiteWhale, wreck,
  type Sprite,
} from '@kotbo/shared/archipelago/sprites';
import { encodeCanvas } from '../../../utils/canvasEncode.js';

export const ARCHIPELAGO_IMAGE_FILENAME = 'archipel.png';

const WIDTH = 1200;
const HEIGHT = 750;
/** Rayon d'une case, et écrasement vertical qui donne la vue plongeante. */
export const HEX = 44;
export const TILT = 0.8;

export const INK = '#17435c';
export const INK_SOFT = '#5b8296';
/** Altitudes où commence chaque bande de couleur. */
const LEVEL = { mid: -0.3, shallow: -0.06, lagoon: 0.12, foam: 0.235, sand: 0.262, grass: 0.4, meadow: 0.56, hill: 0.74 };
/** Hauteur des falaises, en pixels de carte. */
const CLIFF = 9;
const HILL = 13;

export type ImageCard = { title: string; subtitle: string; /** Entre 0 et 1. */ progress?: number };

export type SeaImageInput = {
  sea: Sea;
  discovered: ReadonlySet<string>;
  lit: ReadonlySet<number>;
  looted: ReadonlySet<string>;
  krakens: readonly Omit<Kraken, 'id'>[];
  scene: SeaScene;
  /** Case du joueur, centre de l'image. */
  position: string;
  /** Directions ouvertes, de 0 à 5 : le bouton porte le numéro suivant. */
  moves: readonly number[];
  ship: Ship;
  others: readonly { position: string; name: string; /** Couleur choisie, `null` sinon. */ sail: number | null; pet: Pet | null; decor?: WornDecors; /** Appelle à l'aide. */ sos?: boolean }[];
  /** Le joueur appelle à l'aide. */
  sos?: boolean;
  selfLabel: string;
  /** Corsaires et monstre que le marin voit d'ici. */
  foes?: readonly { position: string; kind: FoeKind; label: string }[];
  /** La baleine blanche, cachée tant que sa case l'est. */
  whale?: { position: string; label: string };
  card: ImageCard;
};

export type IslandImageInput = {
  sea: Sea;
  scene: SeaScene;
  island: Island;
  ship: Ship;
  lit: boolean;
  /** Libellés des actions, dans l'ordre des boutons ; deux au plus. */
  actions: readonly string[];
  card: ImageCard;
};

export type EncounterImageInput = { theme: SeaTheme; encounter: Encounter; ship: Ship; /** Libellés des deux réponses. */ choices: readonly string[]; card: ImageCard };

/** `parts` : une étiquette par amélioration, dans l'ordre des boutons. */
export type ShipImageInput = { theme: SeaTheme; ship: Ship; parts: readonly string[]; card: ImageCard };

/** La photo de la baleine blanche, légendée du nom de son auteur. */
export type PhotoImageInput = { theme: SeaTheme; caption: string; card: ImageCard };

/** L'image d'une annonce : ce qui vient de surgir en mer, ou d'y être trouvé. */
export type NewsSubject = 'KRAKEN' | 'BEATEN' | 'RIDDLE' | 'RAID';
export type NewsImageInput = { theme: SeaTheme; subject: NewsSubject; card: ImageCard };

/** Le parchemin de l'énigme. Un indice inconnu dit quand il se dévoilera. */
export type RiddleImageInput = { theme: SeaTheme; clues: readonly { text: string; known: boolean }[]; found: boolean; card: ImageCard };

// ─────────────────────────────────────────────────────────────
// Géométrie et bruit
// ─────────────────────────────────────────────────────────────

export type Point = { x: number; y: number };

export function cellPoint(key: string): Point {
  const { q, r } = parseCell(key);
  return { x: HEX * Math.sqrt(3) * (q + r / 2), y: HEX * 1.5 * TILT * r };
}

function traceHex(ctx: SKRSContext2D, { x, y }: Point, scale: number): void {
  ctx.beginPath();
  for (let side = 0; side < 6; side++) {
    const angle = (Math.PI / 3) * side + Math.PI / 6;
    ctx.lineTo(x + HEX * scale * Math.cos(angle), y + HEX * scale * TILT * Math.sin(angle));
  }
  ctx.closePath();
}

function hash(x: number, y: number, seed: number): number {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 982451653)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return (n ^ (n >>> 16)) >>> 0;
}

/**
 * Bruit d'une octave. Des pixels voisins tombent presque toujours dans la même maille : ses quatre
 * coins sont gardés d'un appel à l'autre, les recalculer coûtait le plus gros du relief.
 */
function valueNoise(seed: number): (x: number, y: number) => number {
  let i = NaN;
  let j = NaN;
  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  const corner = (dx: number, dy: number) => hash(i + dx, j + dy, seed) / 4294967296;
  return (x, y) => {
    const column = Math.floor(x);
    const row = Math.floor(y);
    if (column !== i || row !== j) {
      i = column;
      j = row;
      a = corner(0, 0);
      b = corner(1, 0);
      c = corner(0, 1);
      d = corner(1, 1);
    }
    const u = (x - i) ** 2 * (3 - 2 * (x - i));
    const v = (y - j) ** 2 * (3 - 2 * (y - j));
    const top = a + (b - a) * u;
    return top + (c + (d - c) * u - top) * v;
  };
}

function noise(seed: number): (x: number, y: number) => number {
  const [coarse, medium, fine] = [valueNoise(seed), valueNoise(seed + 1), valueNoise(seed + 2)];
  return (x, y) => coarse(x, y) * 0.6 + medium(x * 2.1, y * 2.1) * 0.28 + fine(x * 4.3, y * 4.3) * 0.12;
}

/** Hasard propre à une case : le même quel que soit le cadrage. */
function cellRng(sea: Sea, key: string): SeededRng {
  const { q, r } = parseCell(key);
  return new SeededRng(hash(q, r, sea.seed));
}

/** Un nombre par case, sans amas : le premier tirage de `cellRng` se ressemble d'une case à sa voisine. */
function scatter(sea: Sea, key: string): number {
  const { q, r } = parseCell(key);
  return (hash(q * 7 + 3, r * 13 + 5, sea.seed + 99) % 1000) / 1000;
}

// ─────────────────────────────────────────────────────────────
// Îles
// ─────────────────────────────────────────────────────────────

type Placed = Point & { sprite: Sprite; scale: number };
/** Ce qu'une île doit savoir pour se dessiner. `town` : son étape si c'est la ville, `null` sinon. */
type IslandSite = { lit: boolean; town: number | null; feast: SeaScene['feast']; palette: SeaPalette; shore: Shoreline };
type IslandDecor = {
  landmarks: (site: IslandSite) => Landmark[];
  trees: readonly [Sprite, Sprite];
  treeGap: number;
  /** Où pointent les actions, sur l'île vue de près. */
  pins: readonly Point[];
};

const BEACON = { x: 0, y: 2, scale: 1.05 } as const;
const DECOR: Record<IslandType, IslandDecor> = {
  VILLAGE: {
    landmarks: ({ town, feast, palette, shore }) => villageLandmarks(town, feast, palette.town, shore),
    trees: [tree, pine],
    treeGap: 21,
    pins: [{ x: 48, y: 38 }, { x: -34, y: 46 }],
  },
  LIGHTHOUSE: { landmarks: ({ lit }) => [{ ...BEACON, sprite: lighthouse(lit), clear: 30 }], trees: [tree, pine], treeGap: 21, pins: [{ x: 0, y: 14 }, { x: 0, y: 34 }] },
  FOREST: { landmarks: () => [{ x: 6, y: 14, sprite: campfire, scale: 0.8, clear: 20 }], trees: [pine, tree], treeGap: 15, pins: [{ x: 6, y: 26 }, { x: 6, y: 42 }] },
  RUINS: { landmarks: () => [{ x: 0, y: 4, sprite: ruins, scale: 0.95, clear: 46 }], trees: [palm, tree], treeGap: 22, pins: [{ x: -42, y: 24 }, { x: 42, y: 24 }] },
  VOLCANO: { landmarks: ({ palette }) => [{ x: 0, y: 14, sprite: volcano(palette.volcanoSlope), scale: 0.92, clear: 60 }], trees: [palm, tree], treeGap: 20, pins: [{ x: 0, y: 34 }, { x: 0, y: 50 }] },
  TREASURE: { landmarks: () => [{ x: 2, y: 2, sprite: chest, scale: 0.85, clear: 25 }, { x: -20, y: -4, sprite: palm, scale: 0.8, clear: 16 }], trees: [palm, palm], treeGap: 24, pins: [{ x: 2, y: 12 }, { x: 2, y: 22 }] },
};

const townStageOf = (sea: Sea, island: Island, { stage }: SeaScene): number | null => (isTown(sea, island) ? stage : null);

/** La lanterne d'un phare, où que l'île soit. */
export function beaconPoint(island: Island): Point {
  const center = cellPoint(island.center);
  return { x: center.x + BEACON.x, y: center.y + BEACON.y + LANTERN_Y * BEACON.scale };
}

/** Demi-largeur du relief, hauts-fonds compris : plus grand que la terre, qui en occupe les trois quarts. */
function islandReach(island: Island): number {
  return island.cells.length > 1 ? 136 : 62;
}

/** Demi-côté de la toile d'une île. */
export const islandExtent = (island: Island): number => islandReach(island) * 1.65;

/** Altitude en un point donné par rapport au centre de l'île, en pixels de carte. */
function elevation(sea: Sea, island: Island): (x: number, y: number) => number {
  const reach = islandReach(island);
  const grain = reach * 0.42;
  const relief = noise(hash(island.id, 7, sea.seed) & 0xffff);
  return (x, y) => {
    const slope = 1 - Math.hypot(x, y / 0.76) / reach;
    return slope < -0.7 ? -1 : slope + (relief(x / grain + 50, y / grain + 50) - 0.5) * 0.6;
  };
}

/** Relief d'une île, à `zoom` pixels d'image par pixel de carte, centré dans la toile. */
function paintLand(ctx: SKRSContext2D, colors: LandColors, width: number, height: number, zoom: number, center: Point, level: (x: number, y: number) => number, reach: number): void {
  const cliff = Math.round(CLIFF * zoom);
  const hill = Math.round(HILL * zoom);
  const rows = height + cliff + hill + 1;
  const field = new Float32Array(width * rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < width; x++) field[y * width + x] = level((x - center.x) / zoom, (y - center.y) / zoom);

  const image = ctx.createImageData(width, height);
  const { data } = image;
  const softness = 1.4 / (reach * zoom);
  const cover = (value: number, from: number) => Math.max(0, Math.min(1, (value - from) / softness + 0.5));
  let red = 0;
  let green = 0;
  let blue = 0;
  const paint = (color: LandColors['mid'], amount: number) => {
    red += (color[0] - red) * amount;
    green += (color[1] - green) * amount;
    blue += (color[2] - blue) * amount;
  };

  for (let x = 0; x < width; x++) {
    // Terre la plus proche sous le pixel : c'est elle qui fait remonter la falaise.
    let grassEdge = Infinity;
    let hillEdge = Infinity;
    for (let y = rows - 1; y >= 0; y--) {
      if (field[y * width + x] >= LEVEL.grass) grassEdge = y;
      if (field[y * width + x] >= LEVEL.hill) hillEdge = y;
      if (y >= height) continue;
      const here = field[y * width + x];
      const alpha = cover(here, LEVEL.mid);
      if (alpha === 0 && grassEdge > y + cliff) continue;
      [red, green, blue] = colors.mid;
      paint(colors.shallow, cover(here, LEVEL.shallow));
      paint(colors.lagoon, cover(here, LEVEL.lagoon));
      paint(colors.foam, cover(here, LEVEL.foam));
      paint(colors.sand, cover(here, LEVEL.sand));
      paint(colors.sandShade, cover(field[Math.max(0, y - Math.round(4 * zoom)) * width + x], LEVEL.grass) * 0.55);
      if (grassEdge <= y + cliff) paint(colors.cliff, 1);
      const ground = field[(y + cliff) * width + x];
      paint(colors.grass, cover(ground, LEVEL.grass));
      paint(colors.meadow, cover(ground, LEVEL.meadow));
      if (hillEdge >= y + cliff && hillEdge <= y + cliff + hill) paint(colors.hillside, 1);
      paint(colors.hill, cover(field[(y + cliff + hill) * width + x], LEVEL.hill));
      const at = (y * width + x) * 4;
      data[at] = red;
      data[at + 1] = green;
      data[at + 2] = blue;
      data[at + 3] = 255 * alpha;
    }
  }
  ctx.putImageData(image, 0, 0);
}

/** Un arbre planté juste devant un bâtiment le cache de toute sa hauteur, même hors du rayon dégagé. */
const TREE_HEIGHT = 34;
function hidesLandmark(x: number, y: number, mark: Landmark): boolean {
  const beside = Math.hypot(x - mark.x, (y - mark.y) * 1.3) < mark.clear;
  const inFront = Math.abs(x - mark.x) < mark.clear * 0.7 && y > mark.y && y - mark.y < TREE_HEIGHT;
  return beside || inFront;
}

function plantTrees(sea: Sea, island: Island, palette: SeaPalette, level: (x: number, y: number) => number, landmarks: readonly Landmark[]): Placed[] {
  const { treeGap } = DECOR[island.type];
  const trees = palette.trees ?? DECOR[island.type].trees;
  const rng = new SeededRng(hash(island.id, 13, sea.seed));
  const reach = islandReach(island);
  const planted: (Placed & { ground: number })[] = [];
  for (let tries = 0; tries < 1500; tries++) {
    const x = (rng.next() * 2 - 1) * reach;
    const y = (rng.next() * 2 - 1) * reach * 0.76;
    const height = level(x, y);
    // Ni sur le sable, ni à cheval sur le talus de la colline.
    if (height < 0.47 || (height > 0.7 && height < 0.82)) continue;
    if (landmarks.some((mark) => hidesLandmark(x, y, mark))) continue;
    if (planted.some((other) => Math.hypot(x - other.x, (y - other.ground) * 1.5) < treeGap)) continue;
    planted.push({ x, y: y - (height > LEVEL.hill ? CLIFF + HILL : CLIFF), ground: y, sprite: rng.next() < 0.65 ? trees[0] : trees[1], scale: 0.75 + rng.next() * 0.22 });
  }
  return planted;
}

function drawSprite(ctx: SKRSContext2D, { x, y, sprite, scale }: Placed): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  sprite(ctx);
  ctx.restore();
}

/** Le rivage sud d'une île, d'où part le ponton. */
function shoreline(level: (x: number, y: number) => number, reach: number): Shoreline {
  const lowest = (x: number, altitude: number) => {
    let y = Math.round(reach);
    while (y > 0 && level(x, y) < altitude) y--;
    return y;
  };
  return (x) => ({ grass: lowest(x, LEVEL.grass) - CLIFF, water: lowest(x, LEVEL.foam) });
}

function paintIsland(ctx: SKRSContext2D, sea: Sea, island: Island, lit: boolean, scene: SeaScene, zoom: number, center: Point): void {
  const { width, height } = ctx.canvas;
  const level = elevation(sea, island);
  const palette = paletteOf(sea.theme, scene.feast);
  const landmarks = DECOR[island.type].landmarks({ lit, palette, feast: scene.feast, town: townStageOf(sea, island, scene), shore: shoreline(level, islandReach(island)) });
  paintLand(ctx, palette.land, width, height, zoom, center, level, islandReach(island));
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.scale(zoom, zoom);
  for (const item of [...plantTrees(sea, island, palette, level, landmarks), ...landmarks].sort((a, b) => a.y - b.y)) drawSprite(ctx, item);
  ctx.restore();
}

/**
 * Îles déjà dessinées. Le relief est la partie coûteuse, et une île ne change qu'avec son phare,
 * la ville ou une fête : un déplacement ne redessine que la mer, les bateaux et les nuages.
 */
const ISLANDS_CACHED = 48;
const islandCache = new Map<string, Canvas>();

/** Une île seule sur sa toile, à `zoom` pixels par pixel de carte. */
export function paintIslandCanvas(sea: Sea, island: Island, lit: boolean, scene: SeaScene, zoom: number): Canvas {
  const half = Math.ceil(islandExtent(island) * zoom);
  const canvas = createCanvas(half * 2, half * 2);
  paintIsland(canvas.getContext('2d'), sea, island, lit, scene, zoom, { x: half, y: half });
  return canvas;
}

function islandCanvas(sea: Sea, island: Island, lit: boolean, scene: SeaScene): Canvas {
  const key = `${sea.seed}:${sea.size}:${sea.theme}:${island.id}:${lit}:${townStageOf(sea, island, scene)}:${scene.feast}`;
  const canvas = islandCache.get(key) ?? paintIslandCanvas(sea, island, lit, scene, 1);
  islandCache.delete(key);
  islandCache.set(key, canvas);
  if (islandCache.size > ISLANDS_CACHED) islandCache.delete(islandCache.keys().next().value!);
  return canvas;
}

// ─────────────────────────────────────────────────────────────
// Habillage
// ─────────────────────────────────────────────────────────────

export function write(ctx: SKRSContext2D, value: string, x: number, y: number, align: 'left' | 'center', color: string, maxWidth?: number): void {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y, maxWidth);
}

const NAME_MAX = 18;
export function shorten(value: string): string {
  const letters = [...value];
  return letters.length > NAME_MAX ? `${letters.slice(0, NAME_MAX - 1).join('')}…` : value;
}

export function drawLabel(ctx: SKRSContext2D, value: string, { x, y }: Point, size: number, options: { fill?: string; color?: string; dot?: string } = {}): number {
  ctx.font = font(size, 'semibold');
  const dotSpace = options.dot ? size : 0;
  const width = ctx.measureText(value).width + size * 1.5 + dotSpace;
  const height = size * 1.75;
  box(ctx, x - width / 2, y - height / 2 + 2, width, height, height / 2, 'rgba(12, 60, 85, 0.2)');
  box(ctx, x - width / 2, y - height / 2, width, height, height / 2, options.fill ?? '#ffffff');
  if (options.dot) oval(ctx, x - width / 2 + size * 0.95, y, size * 0.33, size * 0.33, options.dot);
  write(ctx, value, x + dotSpace / 2, y + 0.5, 'center', options.color ?? INK);
  return width;
}

function drawBadge(ctx: SKRSContext2D, value: string, { x, y }: Point, radius: number): void {
  oval(ctx, x, y + 2, radius, radius, 'rgba(12, 60, 85, 0.25)');
  oval(ctx, x, y, radius, radius, '#ffffff');
  ctx.font = font(radius * 1.2, 'semibold');
  write(ctx, value, x, y + 0.5, 'center', INK);
}

function drawCard(ctx: SKRSContext2D, card: ImageCard): void {
  const height = card.progress === undefined ? 66 : 82;
  box(ctx, 24, 27, 270, height, 18, 'rgba(12, 60, 85, 0.18)');
  box(ctx, 24, 24, 270, height, 18, '#ffffff');
  ctx.font = font(22, 'title');
  write(ctx, card.title, 44, 46, 'left', INK, 230);
  ctx.font = font(14, 'semibold');
  write(ctx, card.subtitle, 44, 70, 'left', INK_SOFT, 230);
  if (card.progress === undefined) return;
  box(ctx, 44, 86, 230, 7, 3.5, '#dcedf3');
  if (card.progress > 0) box(ctx, 44, 86, Math.max(7, 230 * Math.min(1, card.progress)), 7, 3.5, CORAL[0]);
}

function drawWave(ctx: SKRSContext2D, { x, y }: Point, scale: number): void {
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
  ctx.lineWidth = 2 * scale;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - 8 * scale, y);
  ctx.quadraticCurveTo(x - 4 * scale, y - 4 * scale, x, y);
  ctx.quadraticCurveTo(x + 4 * scale, y - 4 * scale, x + 8 * scale, y);
  ctx.stroke();
}

/** Le bateau du joueur, à ses couleurs et avec ce qu'il a embarqué. */
const ownBoat = (ship: Ship): Sprite => boat(SAIL_COLORS[ship.sail ?? 0] ?? CORAL, ship);

function drawAction(ctx: SKRSContext2D, value: string, number: number, { x, y }: Point): void {
  const width = drawLabel(ctx, value, { x: x + 14, y }, 17);
  drawBadge(ctx, String(number), { x: x + 4 - width / 2, y }, 17);
}

/** Mer au large, sans repère de carte. */
function fillOpenSea(ctx: SKRSContext2D, theme: SeaTheme, seed: number): void {
  ctx.fillStyle = SEA_PALETTES[theme].sea;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const rng = new SeededRng(seed);
  for (let index = 0; index < 34; index++) drawWave(ctx, { x: rng.next() * WIDTH, y: rng.next() * HEIGHT }, 1.6);
}

// ─────────────────────────────────────────────────────────────
// Carte
// ─────────────────────────────────────────────────────────────

/** Cases dont le dessin peut toucher l'image, marge comprise. */
function cellsInView(position: string): string[] {
  const { q, r } = parseCell(position);
  const rows = Math.ceil((HEIGHT / 2 + HEX * 2) / (HEX * 1.5 * TILT));
  const columns = Math.ceil((WIDTH / 2 + HEX * 2) / (HEX * Math.sqrt(3)));
  const cells: string[] = [];
  for (let dr = -rows; dr <= rows; dr++) {
    const middle = Math.round(-dr / 2);
    for (let dq = middle - columns; dq <= middle + columns; dq++) cells.push(cellKey(q + dq, r + dr));
  }
  return cells;
}

/** Nuages : trois bouffées par case cachée, dessinées en nappes superposées. */
export function drawClouds(ctx: SKRSContext2D, sea: Sea, hidden: readonly string[]): void {
  const { clouds } = SEA_PALETTES[sea.theme];
  const covered = new Set(hidden);
  // Au coeur des nuages rien ne dépasse : un seul disque par case, au lieu de douze.
  const heart = hidden.filter((key) => neighbors(key).every((next) => covered.has(next)));
  const inside = new Set(heart);
  const puffs = hidden.filter((key) => !inside.has(key)).flatMap((key) => {
    const rng = cellRng(sea, key);
    const { x, y } = cellPoint(key);
    const puff = () => ({ x: x + (rng.next() - 0.5) * 46, y: y + (rng.next() - 0.5) * 36, radius: 27 + rng.next() * 19 });
    return [{ x, y, radius: 47 }, puff(), puff()];
  });
  // Un disque à la fois : en un seul tracé, l'union des centaines de disques coûte bien plus cher.
  const sheet = (target: SKRSContext2D, dx: number, dy: number, color: string, scale: number) => {
    for (const { x, y, radius } of puffs) oval(target, x + dx, y + dy, radius * scale, radius * scale, color);
  };
  // L'ombre est translucide : peinte opaque à part, puis posée d'un bloc, elle ne se cumule pas.
  const shadow = createCanvas(ctx.canvas.width, ctx.canvas.height);
  const shadowCtx = shadow.getContext('2d');
  shadowCtx.setTransform(ctx.getTransform());
  sheet(shadowCtx, 8, 20, 'rgb(10, 85, 120)', 1);
  ctx.save();
  ctx.resetTransform();
  ctx.globalAlpha = 0.2;
  ctx.drawImage(shadow, 0, 0);
  ctx.restore();
  sheet(ctx, 0, 6, clouds.shade, 1);
  sheet(ctx, 0, 0, clouds.body, 1);
  sheet(ctx, -2, -6, clouds.top, 0.9);
  for (const key of heart) {
    const { x, y } = cellPoint(key);
    oval(ctx, x - 2, y - 6, 47, 47, clouds.top);
  }

  ctx.strokeStyle = clouds.line;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  for (const key of heart) {
    if (cellRng(sea, key).next() > 0.16) continue;
    const { x, y } = cellPoint(key);
    ctx.beginPath();
    ctx.arc(x, y, 14, 3.4, 5.6);
    ctx.moveTo(x + 20 + 9 * Math.cos(3.9), y + 3 + 9 * Math.sin(3.9));
    ctx.arc(x + 20, y + 3, 9, 3.9, 6);
    ctx.stroke();
  }
}

/** Décalages des bateaux qui partagent une case. Le joueur garde le centre de la sienne. */
const MOORINGS: readonly Point[] = [{ x: -24, y: -12 }, { x: 25, y: -10 }, { x: -22, y: 16 }, { x: 24, y: 16 }];

export type SeaLayers = { water: string[]; islands: Island[] };

/** Ce qui est connu parmi ces cases : la mer d'un côté, les îles de l'autre. */
export function knownLayers(sea: Sea, discovered: ReadonlySet<string>, cells: readonly string[]): SeaLayers {
  const known = cells.filter((key) => discovered.has(key) && sea.cells.has(key));
  const ids = new Set(known.map((key) => sea.cells.get(key)!.islandId).filter((id) => id !== null));
  return { water: known.filter((key) => sea.cells.get(key)!.islandId === null), islands: [...ids].map((id) => sea.islands[id]) };
}

/** Part des cases d'eau qui portent une vague, puis un petit décor. */
const WAVE_SHARE = 0.18;
const ORNAMENT_SHARE = 0.11;

/** Vagues, îles et quadrillage. `imageOf` rend l'île dessinée à `zoom`. */
export function drawSeabed(ctx: SKRSContext2D, sea: Sea, { water, islands }: SeaLayers, { feast }: SeaScene, imageOf: (island: Island) => Canvas, zoom = 1): void {
  const { ornament } = paletteOf(sea.theme, feast);
  for (const key of water) {
    const roll = scatter(sea, key);
    if (roll < WAVE_SHARE) drawWave(ctx, cellPoint(key), 1);
    else if (ornament && roll < WAVE_SHARE + ORNAMENT_SHARE && sea.cells.get(key)!.kind === 'CALM') drawSprite(ctx, { ...cellPoint(key), sprite: ornament, scale: 0.8 });
  }
  for (const island of islands) {
    const { x, y } = cellPoint(island.center);
    const image = imageOf(island);
    const [width, height] = [image.width / zoom, image.height / zoom];
    ctx.drawImage(image, Math.round(x - width / 2), Math.round(y - height / 2), width, height);
  }
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  for (const key of water) {
    traceHex(ctx, cellPoint(key), 0.94);
    ctx.stroke();
  }
}

/** Part des cases voilées d'une mer brumeuse. */
const HAZE_SHARE = 0.4;
const EVENT_SPRITES: Partial<Record<string, Sprite>> = { STORM: storm, CURRENT: current, WRECK: wreck };
export function drawEvents(ctx: SKRSContext2D, sea: Sea, { water }: SeaLayers, looted: ReadonlySet<string>): void {
  for (const key of water) {
    const sprite = EVENT_SPRITES[sea.cells.get(key)!.kind];
    if (sprite && !looted.has(key)) drawSprite(ctx, { ...cellPoint(key), sprite, scale: 0.85 });
  }
  if (water.includes(sea.start)) {
    const { x, y } = cellPoint(sea.start);
    drawSprite(ctx, { x: x - 22, y: y + 14, sprite: buoy, scale: 0.8 });
  }
  const { haze } = SEA_PALETTES[sea.theme];
  if (!haze) return;
  for (const key of water) {
    const rng = cellRng(sea, key);
    if (rng.next() > HAZE_SHARE) continue;
    const { x, y } = cellPoint(key);
    for (const [dy, width] of [[-10, 74], [0, 104], [10, 60]] as const) box(ctx, x - width / 2 + (rng.next() - 0.5) * 40, y + dy, width, 9, 4.5, haze);
  }
}

type KrakensInput = Pick<SeaImageInput, 'discovered' | 'krakens'>;
/** Les krakens aperçus et toujours là. */
export const shownKrakens = ({ discovered, krakens }: KrakensInput) => krakens.filter(({ lair, left }) => left > 0 && discovered.has(lair));

/** L'eau trouble de leur zone. */
export function drawKrakenWaters(ctx: SKRSContext2D, input: KrakensInput): void {
  ctx.fillStyle = 'rgba(43, 33, 84, 0.34)';
  for (const key of shownKrakens(input).flatMap(({ lair }) => lairCells(lair))) {
    traceHex(ctx, cellPoint(key), 1);
    ctx.fill();
  }
}

/** Fond des étiquettes de ce qui rôde : sombre comme un pavillon pirate. */
const FOE_LABEL = '#4d3a35';

export function krakenPoint(lair: string): Point {
  const { x, y } = cellPoint(lair);
  return { x, y: y + 16 };
}

/** Les krakens aperçus et leur zone, tant qu'ils ne sont pas repoussés. */
export function drawKrakens(ctx: SKRSContext2D, input: KrakensInput): void {
  drawKrakenWaters(ctx, input);
  for (const { lair } of shownKrakens(input)) drawSprite(ctx, { ...krakenPoint(lair), sprite: kraken, scale: 1.25 });
}

/** Ce qui nage ou flotte sur une case : baleine, corsaires, monstres. */
export function afloatPoint(position: string): Point {
  const { x, y } = cellPoint(position);
  return { x, y: y + 10 };
}

const FLAKES = 150;
/** La neige qui tombe, la même à chaque image. */
function drawSnowfall(ctx: SKRSContext2D): void {
  const rng = new SeededRng(24);
  for (let index = 0; index < FLAKES; index++) {
    const radius = 1.5 + rng.next() * 2.8;
    oval(ctx, rng.next() * WIDTH, rng.next() * HEIGHT, radius, radius, 'rgba(255, 255, 255, 0.92)');
  }
}

/** Leur nom et la vie qu'il leur reste, que tout le serveur entame. */
export function drawKrakenNames(ctx: SKRSContext2D, input: KrakensInput, boost = 1): void {
  for (const { lair, left, total } of shownKrakens(input)) {
    const { x, y } = cellPoint(lair);
    drawLabel(ctx, `Kraken ${left}/${total}`, { x, y: y + 42 + (boost - 1) * 10 }, 15 * boost, { fill: '#5b4391', color: '#ffffff' });
  }
}

type Other = SeaImageInput['others'][number];
type Mate<T extends Other = Other> = T & Point & { first: boolean; colors: readonly [string, string] };
type Crew<T extends Other = Other> = { mates: Mate<T>[]; moored: Map<string, number> };

/** Place les bateaux des autres. `taken` : la case dont le centre est déjà pris. */
export function moorCrew<T extends Other>(others: readonly T[], taken: string | null): Crew<T> {
  const moored = new Map<string, number>();
  const mates = others.flatMap((other, index) => {
    const before = moored.get(other.position) ?? 0;
    moored.set(other.position, before + 1);
    if (before >= MOORINGS.length) return [];
    const alone = before === 0 && other.position !== taken;
    const { x, y } = cellPoint(other.position);
    const offset = alone ? { x: 0, y: 4 } : MOORINGS[before];
    return [{ ...other, first: before === 0, x: x + offset.x, y: y + offset.y, colors: (other.sail === null ? undefined : SAIL_COLORS[other.sail]) ?? CREW_COLORS[index % CREW_COLORS.length] }];
  });
  return { mates: mates.sort((a, b) => a.y - b.y), moored };
}

function drawBoats(ctx: SKRSContext2D, { mates }: Crew): void {
  for (const mate of mates) {
    drawSprite(ctx, { x: mate.x, y: mate.y, sprite: boat(mate.colors, { pet: mate.pet, decor: mate.decor }), scale: 0.72 });
    if (mate.sos) drawSprite(ctx, { x: mate.x, y: mate.y, sprite: flare, scale: 0.85 });
  }
}

/** Ce dont le nom de la ville descend pour ne pas cacher son port. */
const HARBOR_DROP = 32;

export function islandNamePoint(sea: Sea, island: Island, scene: SeaScene): Point {
  const { x, y } = cellPoint(island.center);
  return { x, y: y + islandReach(island) * 0.62 + (townStageOf(sea, island, scene) ? HARBOR_DROP : 0) };
}

/** `boost` agrandit les textes d'une carte dessinée en petit. */
export function drawIslandNames(ctx: SKRSContext2D, sea: Sea, { islands }: SeaLayers, scene: SeaScene, boost = 1): void {
  for (const island of islands) {
    const { x, y } = islandNamePoint(sea, island, scene);
    drawLabel(ctx, island.name, { x, y: y + (boost - 1) * 10 }, 15 * boost);
  }
}

/** Une seule étiquette par case partagée : quatre pseudos superposés ne se liraient pas. */
function drawCrewNames(ctx: SKRSContext2D, { mates, moored }: Crew): void {
  for (const mate of mates) {
    if (!mate.first) continue;
    const together = moored.get(mate.position)! - 1;
    const name = together > 0 ? `${shorten(mate.name)} +${together}` : shorten(mate.name);
    drawLabel(ctx, name, { x: mate.x, y: mate.y + 22 }, 12, { dot: mate.colors[0] });
  }
}

async function drawSeaImage(input: SeaImageInput): Promise<Buffer> {
  const { sea, discovered } = input;
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = SEA_PALETTES[sea.theme].sea;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const home = cellPoint(input.position);
  ctx.save();
  ctx.translate(Math.round(WIDTH / 2 - home.x), Math.round(HEIGHT / 2 - home.y));

  const cells = cellsInView(input.position);
  const inView = new Set(cells);
  const layers = knownLayers(sea, discovered, cells);
  drawSeabed(ctx, sea, layers, input.scene, (island) => islandCanvas(sea, island, input.lit.has(island.id), input.scene));

  const around = neighbors(input.position);
  for (const direction of input.moves) {
    traceHex(ctx, cellPoint(around[direction]), 0.92);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.26)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }

  drawEvents(ctx, sea, layers, input.looted);
  drawKrakens(ctx, input);
  const whale = input.whale && discovered.has(input.whale.position) ? input.whale : null;
  if (whale) drawSprite(ctx, { ...afloatPoint(whale.position), sprite: whiteWhale, scale: 1.05 });
  const foes = input.foes ?? [];
  for (const foe of foes) drawSprite(ctx, { ...afloatPoint(foe.position), sprite: FOE_SPRITES[foe.kind], scale: 0.95 });
  const crew = moorCrew(input.others.filter((other) => inView.has(other.position) && discovered.has(other.position)), input.position);
  drawBoats(ctx, crew);
  drawSprite(ctx, { x: home.x, y: home.y + 12, sprite: ownBoat(input.ship), scale: 1.02 });
  if (input.sos) drawSprite(ctx, { x: home.x, y: home.y + 12, sprite: flare, scale: 1.1 });

  drawClouds(ctx, sea, cells.filter((key) => !discovered.has(key)));

  if (paletteOf(sea.theme, input.scene.feast).snowfall) {
    ctx.save();
    ctx.resetTransform();
    drawSnowfall(ctx);
    ctx.restore();
  }

  // Après les nuages : un repère ne doit jamais être recouvert.
  for (const direction of input.moves) {
    const target = cellPoint(around[direction]);
    const busy = sea.cells.get(around[direction])?.kind !== 'CALM' || crew.moored.has(around[direction]) || whale?.position === around[direction]
      || foes.some((foe) => foe.position === around[direction]);
    drawBadge(ctx, String(direction + 1), busy ? { x: target.x + 24, y: target.y - 16 } : target, 12);
  }
  drawIslandNames(ctx, sea, layers, input.scene);
  drawKrakenNames(ctx, input);
  if (whale) {
    const { x, y } = afloatPoint(whale.position);
    drawLabel(ctx, whale.label, { x, y: y + 24 }, 13);
  }
  for (const foe of foes) {
    const { x, y } = afloatPoint(foe.position);
    drawLabel(ctx, foe.label, { x, y: y + 24 }, 13, { fill: FOE_LABEL, color: '#ffffff' });
  }
  drawCrewNames(ctx, crew);
  drawLabel(ctx, input.selfLabel, { x: home.x, y: home.y + 34 }, 13, { fill: CORAL[0], color: '#ffffff' });
  ctx.restore();

  drawCard(ctx, input.card);
  return encodeCanvas(canvas, 'png');
}

// ─────────────────────────────────────────────────────────────
// Île de près
// ─────────────────────────────────────────────────────────────

const ISLAND_ZOOM_MAX = 4;

async function drawIslandImage({ sea, scene, island, ship, lit, actions, card }: IslandImageInput): Promise<Buffer> {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  const reach = islandReach(island);
  // Un îlot reste petit à l'écran : agrandi autant qu'une île, ses palmiers seraient géants.
  const zoom = Math.min(400 / reach, ISLAND_ZOOM_MAX);
  const center = { x: WIDTH / 2, y: HEIGHT / 2 + 20 };
  paintIsland(ctx, sea, island, lit, scene, zoom, center);

  // La mer passe dessous : le relief s'écrit pixel à pixel et effacerait ce qui le précède.
  ctx.save();
  ctx.globalCompositeOperation = 'destination-over';
  const rng = new SeededRng(hash(island.id, 21, sea.seed));
  for (let index = 0; index < 26; index++) drawWave(ctx, { x: rng.next() * WIDTH, y: rng.next() * HEIGHT }, 1.6);
  ctx.fillStyle = SEA_PALETTES[sea.theme].sea;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.restore();

  drawSprite(ctx, { x: WIDTH / 2 + 330, y: HEIGHT - 70, sprite: ownBoat(ship), scale: 1.9 });
  if (paletteOf(sea.theme, scene.feast).snowfall) drawSnowfall(ctx);
  const { pins } = DECOR[island.type];
  actions.slice(0, pins.length).forEach((action, index) => {
    drawAction(ctx, action, index + 1, { x: center.x + pins[index].x * zoom, y: center.y + pins[index].y * zoom });
  });
  drawCard(ctx, card);
  return encodeCanvas(canvas, 'png');
}

// ─────────────────────────────────────────────────────────────
// Rencontre et bateau
// ─────────────────────────────────────────────────────────────

const ENCOUNTER_SPRITES: Record<Encounter, { sprite: Sprite; scale: number }> = {
  BOTTLE: { sprite: bottle, scale: 6.5 },
  MERCHANT: { sprite: merchant, scale: 7 },
  CASTAWAY: { sprite: castaway, scale: 7 },
  WHALE: { sprite: whale, scale: 7 },
  PIRATES: { sprite: pirates, scale: 6.6 },
};

async function drawEncounterImage({ theme, encounter, ship, choices, card }: EncounterImageInput): Promise<Buffer> {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  fillOpenSea(ctx, theme, 5);
  drawSprite(ctx, { x: 790, y: 460, ...ENCOUNTER_SPRITES[encounter] });
  drawSprite(ctx, { x: 290, y: 500, sprite: ownBoat(ship), scale: 5 });
  choices.forEach((choice, index) => drawAction(ctx, choice, index + 1, { x: 400 + index * 400, y: 650 }));
  drawCard(ctx, card);
  return encodeCanvas(canvas, 'png');
}

/** Le fond de la mer : rais de lumière, sable, algues et bulles, aux couleurs de l'ambiance. */
function fillDepths(ctx: SKRSContext2D, theme: SeaTheme): void {
  box(ctx, 0, 0, WIDTH, HEIGHT, 0, SEA_PALETTES[theme].sea);
  for (const top of [0, 210, 400]) box(ctx, 0, top, WIDTH, HEIGHT - top, 0, 'rgba(12, 50, 95, 0.2)');
  for (const [x, width, lean] of [[380, 90, -190], [600, 130, -60], [830, 80, 130]] as const) {
    polygon(ctx, [[x, 0], [x + width, 0], [x + width * 1.9 + lean, 640], [x - width * 0.5 + lean, 640]], 'rgba(255, 255, 255, 0.08)');
  }
  oval(ctx, 180, 760, 520, 170, '#d9bd84');
  oval(ctx, 1040, 770, 500, 190, '#d9bd84');
  oval(ctx, 600, 800, 900, 200, '#efd9a4');
  for (const [x, y, height, color] of [[130, 650, 210, '#2f8f6b'], [178, 662, 150, '#46ab7f'], [1010, 655, 160, '#46ab7f'], [1062, 648, 240, '#2f8f6b'], [1112, 660, 130, '#46ab7f']] as const) {
    stroke(ctx, color, 16, () => {
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x - 34, y - height * 0.35, x + 36, y - height * 0.65, x, y - height);
    });
  }
  for (const [x, y, radius] of [[300, 420, 12], [322, 340, 8], [292, 262, 15], [842, 452, 14], [872, 372, 9], [846, 286, 18], [884, 190, 11], [850, 116, 7]] as const) {
    oval(ctx, x, y, radius, radius, 'rgba(255, 255, 255, 0.32)');
    oval(ctx, x - radius * 0.3, y - radius * 0.35, radius * 0.3, radius * 0.3, 'rgba(255, 255, 255, 0.85)');
  }
}

/** Le sable qui retient le coffre, et les pièces tombées autour. */
const spilledGold: Sprite = (ctx) => {
  oval(ctx, -6, 26, 182, 22, '#efd9a4');
  for (const [x, y] of [[-215, 22], [-178, 46], [-60, 52], [70, 44], [178, 26], [222, 50], [268, 34]] as const) {
    oval(ctx, x, y + 4, 17, 10, '#c98a2b');
    oval(ctx, x, y, 17, 10, '#ffd257');
    oval(ctx, x, y, 9, 5, '#e9ad3c');
  }
};

/** Ce que montre l'annonce de chaque nouvelle, du fond vers l'avant. */
const NEWS_SCENES: Record<NewsSubject, readonly Placed[]> = {
  KRAKEN: [{ x: 600, y: 520, sprite: kraken, scale: 8 }],
  BEATEN: [{ x: 850, y: 400, sprite: kraken, scale: 3.4 }, { x: 420, y: 560, sprite: boat(CORAL), scale: 7 }],
  RIDDLE: [{ x: 600, y: 655, sprite: chest, scale: 16 }, { x: 600, y: 655, sprite: spilledGold, scale: 1 }],
  RAID: [{ x: 300, y: 400, sprite: pirates, scale: 4.4 }, { x: 900, y: 420, sprite: pirates, scale: 4.4 }, { x: 600, y: 610, sprite: pirates, scale: 7.4 }],
};

async function drawNewsImage({ theme, subject, card }: NewsImageInput): Promise<Buffer> {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  // Le trésor est englouti : lui seul se montre sous l'eau.
  if (subject === 'RIDDLE') fillDepths(ctx, theme);
  else fillOpenSea(ctx, theme, 23);
  for (const placed of NEWS_SCENES[subject]) drawSprite(ctx, placed);
  drawCard(ctx, card);
  return encodeCanvas(canvas, 'png');
}

/** Où pointent les étiquettes du bateau : cale, réserve, coque, canons. */
const SHIP_PINS: readonly Point[] = [{ x: 850, y: 430 }, { x: 350, y: 430 }, { x: 600, y: 665 }, { x: 330, y: 600 }];

async function drawShipImage({ theme, ship, parts, card }: ShipImageInput): Promise<Buffer> {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  fillOpenSea(ctx, theme, 9);
  drawSprite(ctx, { x: WIDTH / 2, y: 560, sprite: ownBoat(ship), scale: 8 });
  parts.forEach((part, index) => drawAction(ctx, part, index + 1, SHIP_PINS[index]));
  drawCard(ctx, card);
  return encodeCanvas(canvas, 'png');
}

/** Coupe un texte en lignes qui tiennent dans `width`, avec la police courante. */
function wrap(ctx: SKRSContext2D, value: string, width: number): string[] {
  const lines: string[] = [];
  for (const word of value.split(' ')) {
    const longer = `${lines.at(-1) ?? ''} ${word}`.trim();
    if (lines.length > 0 && ctx.measureText(longer).width <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

const CLUE_LINE = 34;
async function drawRiddleImage({ theme, clues, found, card }: RiddleImageInput): Promise<Buffer> {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  fillOpenSea(ctx, theme, 13);
  drawSprite(ctx, { x: WIDTH / 2, y: 415, sprite: parchment, scale: 4.4 });
  clues.forEach(({ text, known }, index) => {
    const y = 235 + index * 140;
    oval(ctx, 270, y, 30, 30, known ? CORAL[0] : '#e3d3ab');
    if (known) {
      ctx.font = font(28, 'title');
      write(ctx, String(index + 1), 270, y + 1, 'center', '#ffffff');
    } else drawSprite(ctx, { x: 270, y: y + 13, sprite: padlock, scale: 2 });
    ctx.font = font(27, 'semibold');
    const lines = wrap(ctx, text, found ? 420 : 610);
    lines.forEach((line, row) => write(ctx, line, 330, y + (row - (lines.length - 1) / 2) * CLUE_LINE, 'left', known ? '#5a4326' : '#a8946a'));
  });
  if (found) drawSprite(ctx, { x: 880, y: 470, sprite: chest, scale: 8 });
  drawCard(ctx, card);
  return encodeCanvas(canvas, 'png');
}

const PHOTO = { width: 720, height: 590, margin: 30, picture: 440 };
async function drawPhotoImage({ theme, caption, card }: PhotoImageInput): Promise<Buffer> {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  fillOpenSea(ctx, theme, 17);
  ctx.translate(WIDTH / 2, HEIGHT / 2 + 18);
  ctx.rotate(-0.04);
  const [left, top] = [-PHOTO.width / 2, -PHOTO.height / 2];
  box(ctx, left + 8, top + 8, PHOTO.width, PHOTO.height, 6, 'rgba(12, 60, 85, 0.25)');
  box(ctx, left, top, PHOTO.width, PHOTO.height, 6, '#ffffff');

  ctx.save();
  ctx.beginPath();
  ctx.rect(left + PHOTO.margin, top + PHOTO.margin, PHOTO.width - PHOTO.margin * 2, PHOTO.picture);
  ctx.clip();
  box(ctx, left, top, PHOTO.width, PHOTO.height, 0, '#bfe9f5');
  oval(ctx, 215, -165, 42, 42, '#ffe7a3');
  for (const [x, y, size] of [[-210, -170, 1], [40, -205, 0.7]] as const) {
    for (const [dx, dy, radius] of [[0, 0, 30], [34, 6, 24], [-34, 8, 22]] as const) oval(ctx, x + dx * size, y + dy * size, radius * size, radius * size, '#ffffff');
    box(ctx, x - 56 * size, y + 8 * size, 112 * size, 22 * size, 11 * size, '#ffffff');
  }
  box(ctx, left, 35, PHOTO.width, 300, 0, 'rgba(28, 159, 201, 0.55)');
  box(ctx, left, 65, PHOTO.width, 300, 0, SEA_PALETTES[theme].sea);
  drawSprite(ctx, { x: 10, y: 95, sprite: whiteWhale, scale: 4.6 });
  ctx.restore();

  ctx.font = font(30, 'title');
  write(ctx, caption, 0, top + PHOTO.margin + PHOTO.picture + 60, 'center', INK, PHOTO.width - PHOTO.margin * 2);
  ctx.resetTransform();
  drawCard(ctx, card);
  return encodeCanvas(canvas, 'png');
}

/**
 * Rend `null` sur incident : l'écran s'affiche alors sans image plutôt que d'échouer.
 */
async function guarded(draw: () => Promise<Buffer>): Promise<Buffer | null> {
  try {
    ensureFonts();
    return await draw();
  } catch (error) {
    logger.error('Archipelago', "Rendu de L'Archipel en échec :", error);
    return null;
  }
}

export function renderSeaImage(input: SeaImageInput): Promise<Buffer | null> {
  return guarded(() => drawSeaImage(input));
}

export function renderIslandImage(input: IslandImageInput): Promise<Buffer | null> {
  return guarded(() => drawIslandImage(input));
}

export function renderEncounterImage(input: EncounterImageInput): Promise<Buffer | null> {
  return guarded(() => drawEncounterImage(input));
}

export function renderNewsImage(input: NewsImageInput): Promise<Buffer | null> {
  return guarded(() => drawNewsImage(input));
}

export function renderShipImage(input: ShipImageInput): Promise<Buffer | null> {
  return guarded(() => drawShipImage(input));
}

export function renderRiddleImage(input: RiddleImageInput): Promise<Buffer | null> {
  return guarded(() => drawRiddleImage(input));
}

export function renderPhotoImage(input: PhotoImageInput): Promise<Buffer | null> {
  return guarded(() => drawPhotoImage(input));
}
