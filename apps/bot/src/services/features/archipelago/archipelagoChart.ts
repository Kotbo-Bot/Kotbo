/**
 * La mer entière : le fond de la carte du dashboard, et le souvenir publié quand une mer se
 * termine. Même dessin que les écrans du jeu, à une échelle qui dépend de la mer.
 *
 * Une grande mer compte plus de cent îles : elles se dessinent une à une en rendant la main au
 * bot entre chacune, et une seule carte à la fois.
 */

import { setImmediate as nextTick } from 'node:timers/promises';
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import type { ArchipelagoChartArea, ArchipelagoLife } from '@kotbo/shared';
import { AMBER, box, oval } from '@kotbo/shared/archipelago/sprites';
import { encodeCanvas } from '../../../utils/canvasEncode.js';
import { createRenderGate } from '../../../utils/renderGate.js';
import { ensureFonts, font } from '../../system/ogImageService.js';
import type { Foe } from './archipelagoFoes.js';
import { SEA_RADIUS, cellKey, type Sea } from './archipelagoMap.js';
import { SEA_PALETTES } from './archipelagoPalette.js';
import {
  HEX, INK, INK_SOFT, TILT,
  beaconPoint, cellPoint, drawClouds, drawEvents, drawIslandNames, drawKrakenNames, drawKrakenWaters, drawKrakens, drawSeabed,
  islandExtent, islandNamePoint, knownLayers, krakenPoint, moorCrew, paintIslandCanvas, shorten, shownKrakens, write,
  afloatPoint,
  type Point, type SeaImageInput, type SeaLayers,
} from './archipelagoRender.js';

export type ChartInput = Pick<SeaImageInput, 'sea' | 'discovered' | 'lit' | 'looted' | 'krakens' | 'scene'>;

const CHART_WIDTH = 2200;
const DETAIL_WIDTH = 1600;
/** Au-delà, un détail n'apporte plus rien et coûte cher à dessiner. */
const DETAIL_SCALE_MAX = 2;
const WHOLE: ArchipelagoChartArea = { x: 0, y: 0, zoom: 1 };
/** Cases de nuages autour de la mer : son bord ne se devine pas. */
const MARGIN = 1;
/** Autour d'un détail, de quoi dessiner ce qui dépasse dans la vue. */
const DETAIL_MARGIN = HEX * 6;
/** Sous cette échelle, les noms d'îles se chevaucheraient. */
const NAMES_FROM = 0.3;

const gate = createRenderGate(1);

/** Taille de la carte entière, à un pixel d'image par pixel de carte. Le départ est au centre. */
function chartSize(sea: Sea): { width: number; height: number } {
  const reach = SEA_RADIUS[sea.size];
  return { width: HEX * Math.sqrt(3) * (reach * 2 + 1), height: HEX * TILT * (reach * 3 + 2) };
}

/** Cases du rectangle qui contient la mer, coins compris. */
function cellsAround(sea: Sea): string[] {
  const reach = SEA_RADIUS[sea.size] + MARGIN;
  const cells: string[] = [];
  for (let r = -reach; r <= reach; r++) {
    const middle = Math.round(-r / 2);
    for (let q = middle - reach; q <= middle + reach; q++) cells.push(cellKey(q, r));
  }
  return cells;
}

type ChartPainter = (ctx: ReturnType<Canvas['getContext']>, layers: SeaLayers, scale: number) => void;

/** Dessine une part de la carte. `paint` ajoute ce qui se pose sur l'eau, `label` ce qui se lit par-dessus les nuages. */
async function drawChart(input: ChartInput, maxWidth: number, area: ArchipelagoChartArea, paint: ChartPainter, label?: ChartPainter): Promise<Canvas> {
  const { sea, discovered, lit, looted, scene } = input;
  const whole = chartSize(sea);
  const [width, height] = [whole.width / area.zoom, whole.height / area.zoom];
  const left = whole.width * (area.x - 0.5);
  const top = whole.height * (area.y - 0.5);
  const scale = Math.min(area.zoom > 1 ? DETAIL_SCALE_MAX : 1, maxWidth / width);

  const inView = (key: string, around: number) => {
    const { x, y } = cellPoint(key);
    return x > left - around && x < left + width + around && y > top - around && y < top + height + around;
  };

  const cells = cellsAround(sea).filter((key) => inView(key, DETAIL_MARGIN));
  const known = knownLayers(sea, discovered, cells);
  // Le relief d'une île est la partie coûteuse : hors de la vue, elle ne se dessine pas.
  const layers = { water: known.water, islands: known.islands.filter((island) => inView(island.center, islandExtent(island))) };
  const images = new Map<number, Canvas>();
  for (const island of layers.islands) {
    images.set(island.id, paintIslandCanvas(sea, island, lit.has(island.id), scene, scale));
    await nextTick();
  }

  const canvas = createCanvas(Math.round(width * scale), Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = SEA_PALETTES[sea.theme].sea;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(-left, -top);

  drawSeabed(ctx, sea, layers, scene, (island) => images.get(island.id)!, scale);
  drawEvents(ctx, sea, layers, looted);
  paint(ctx, layers, scale);
  await nextTick();
  drawClouds(ctx, sea, cells.filter((key) => !discovered.has(key)));
  label?.(ctx, layers, scale);
  return canvas;
}

/** Fond de la carte en WebP, quatre fois plus léger qu'un PNG. Le dashboard y pose ce que rend `chartLife`. */
export function renderChartImage(input: ChartInput, area: ArchipelagoChartArea = WHOLE): Promise<Buffer> {
  const width = area.zoom > 1 ? DETAIL_WIDTH : CHART_WIDTH;
  return gate(async () => encodeCanvas(await drawChart(input, width, area, (ctx) => drawKrakenWaters(ctx, input)), 'webp', 88));
}

/**
 * Ce qui bouge ou s'écrit sur la carte, et rien que l'équipage n'ait découvert. `whale` : la case
 * de la baleine blanche, `foes` : ce qui rôde. Le vaisseau fantôme ne se voit que de près : jamais d'ici.
 */
export function chartLife(input: ChartInput, crew: readonly (SeaImageInput['others'][number] & { userId: string })[], whale: string, foes: readonly Foe[]): ArchipelagoLife {
  const { sea, discovered, lit, looted, scene } = input;
  const { width, height } = chartSize(sea);
  const place = ({ x, y }: Point): Point => ({ x: x / width + 0.5, y: y / height + 0.5 });
  const { water, islands } = knownLayers(sea, discovered, [...sea.cells.keys()]);
  const { mates, moored } = moorCrew(crew.filter((mate) => discovered.has(mate.position)), null);
  const alive = shownKrakens(input);
  return {
    revision: [sea.name, sea.size, discovered.size, lit.size, looted.size, alive.length, scene.stage, scene.feast].join('-'),
    ratio: width / height,
    cell: (HEX * Math.sqrt(3)) / width,
    islands: islands.map((island) => ({ name: island.name, ...place(islandNamePoint(sea, island, scene)) })),
    boats: mates.map((mate) => ({
      userId: mate.userId,
      name: shorten(mate.name),
      colors: mate.colors,
      pet: mate.pet,
      decor: mate.decor ?? {},
      more: mate.first ? moored.get(mate.position)! - 1 : null,
      ...place(mate),
    })),
    krakens: alive.map(({ lair, left, total }) => ({ left, total, ...place(krakenPoint(lair)) })),
    whale: discovered.has(whale) ? place(afloatPoint(whale)) : null,
    foes: foes.filter(({ kind, cell }) => kind !== 'GHOST_SHIP' && discovered.has(cell)).map(({ kind, cell }) => ({ kind, ...place(afloatPoint(cell)) })),
    storms: water.filter((key) => sea.cells.get(key)!.kind === 'STORM').map((key) => place(cellPoint(key))),
    beacons: islands.filter((island) => lit.has(island.id)).map((island) => place(beaconPoint(island))),
  };
}

export type SouvenirInput = ChartInput & {
  title: string;
  /** Lignes de bilan : exploration, durée, équipage. */
  facts: readonly string[];
  rankingTitle: string;
  ranking: readonly { name: string; score: string }[];
};

const SOUVENIR = { width: 1600, height: 830, panel: 400 };
const PODIUM = [AMBER[0], '#a9bcc8', '#c98f5c'];

/** Le souvenir d'une mer : sa carte et celles et ceux qui l'ont explorée. */
export function renderSouvenirImage({ title, facts, rankingTitle, ranking, ...chart }: SouvenirInput): Promise<Buffer> {
  return gate(async () => {
    const mapWidth = SOUVENIR.width - SOUVENIR.panel;
    ensureFonts();
    const map = await drawChart(chart, mapWidth, WHOLE, (ctx) => drawKrakens(ctx, chart), (ctx, layers, scale) => {
      if (scale >= NAMES_FROM) drawIslandNames(ctx, chart.sea, layers, chart.scene, 1 / scale);
      drawKrakenNames(ctx, chart, 1 / scale);
    });
    const canvas = createCanvas(SOUVENIR.width, SOUVENIR.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, SOUVENIR.width, SOUVENIR.height);
    ctx.drawImage(map, 0, 0, mapWidth, SOUVENIR.height);

    const left = mapWidth + 36;
    const inner = SOUVENIR.panel - 72;
    ctx.font = font(34, 'title');
    write(ctx, title, left, 70, 'left', INK, inner);
    ctx.font = font(19, 'semibold');
    facts.forEach((fact, index) => write(ctx, fact, left, 122 + index * 32, 'left', INK_SOFT, inner));

    const top = 122 + facts.length * 32 + 44;
    if (ranking.length > 0) {
      ctx.font = font(22, 'title');
      write(ctx, rankingTitle, left, top, 'left', INK, inner);
    }
    ranking.forEach(({ name, score }, index) => {
      const y = top + 58 + index * 68;
      box(ctx, left, y - 28, inner, 56, 16, '#eef7fb');
      oval(ctx, left + 30, y, 17, 17, PODIUM[index] ?? '#dcedf3');
      ctx.font = font(18, 'semibold');
      write(ctx, String(index + 1), left + 30, y + 1, 'center', INK);
      write(ctx, shorten(name), left + 60, y - 10, 'left', INK, inner - 74);
      ctx.font = font(15, 'semibold');
      write(ctx, score, left + 60, y + 13, 'left', INK_SOFT, inner - 74);
    });
    return encodeCanvas(canvas, 'jpeg', 90);
  });
}
