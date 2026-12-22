/**
 * La mer entière sur une seule image : la carte du dashboard, et le souvenir publié quand une
 * mer se termine. Même dessin que les écrans du jeu, à une échelle qui dépend de la mer.
 *
 * Une grande mer compte plus de cent îles : elles se dessinent une à une en rendant la main au
 * bot entre chacune, et une seule carte à la fois.
 */

import { setImmediate as nextTick } from 'node:timers/promises';
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import { encodeCanvas } from '../../../utils/canvasEncode.js';
import { createRenderGate } from '../../../utils/renderGate.js';
import { ensureFonts, font } from '../../system/ogImageService.js';
import { SEA_RADIUS, cellKey, type Sea } from './archipelagoMap.js';
import {
  HEX, INK, INK_SOFT, SEA_COLOR, TILT,
  drawBoats, drawClouds, drawCrewNames, drawEvents, drawIslandNames, drawKraken, drawKrakenName, drawSeabed, knownLayers, moorCrew, paintIslandCanvas, shorten, write,
  type SeaImageInput,
} from './archipelagoRender.js';
import { AMBER, box, oval } from './archipelagoSprites.js';

export type ChartInput = Pick<SeaImageInput, 'sea' | 'discovered' | 'lit' | 'looted' | 'krakenLives' | 'others'>;

const CHART_WIDTH = 2200;
/** Cases de nuages autour de la mer : son bord ne se devine pas. */
const MARGIN = 1;
/** Sous cette échelle, les noms d'îles se chevaucheraient. */
const NAMES_FROM = 0.3;
const BOATS_BOOST_MAX = 1.8;

const gate = createRenderGate(1);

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

async function drawChart(input: ChartInput, maxWidth: number): Promise<Canvas> {
  const { sea, discovered, lit, looted, others } = input;
  ensureFonts();
  const reach = SEA_RADIUS[sea.size];
  const width = HEX * Math.sqrt(3) * (reach * 2 + 1);
  const height = HEX * TILT * (reach * 3 + 2);
  const scale = Math.min(1, maxWidth / width);
  const boost = 1 / scale;

  const cells = cellsAround(sea);
  const layers = knownLayers(sea, discovered, cells);
  const images = new Map<number, Canvas>();
  for (const island of layers.islands) {
    images.set(island.id, paintIslandCanvas(sea, island, lit.has(island.id), scale));
    await nextTick();
  }

  const canvas = createCanvas(Math.round(width * scale), Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = SEA_COLOR;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(scale, scale);

  const crew = moorCrew(others.filter((other) => discovered.has(other.position)), null);
  drawSeabed(ctx, sea, layers, (island) => images.get(island.id)!, scale);
  drawEvents(ctx, sea, layers, looted);
  drawKraken(ctx, input);
  drawBoats(ctx, crew, Math.min(boost, BOATS_BOOST_MAX));
  await nextTick();
  drawClouds(ctx, sea, cells.filter((key) => !discovered.has(key)));
  if (scale >= NAMES_FROM) drawIslandNames(ctx, layers, boost);
  drawKrakenName(ctx, input, boost);
  drawCrewNames(ctx, crew, boost);
  return canvas;
}

/** Carte entière en WebP : quatre fois plus légère qu'un PNG, pour une image qu'on agrandit. */
export function renderChartImage(input: ChartInput): Promise<Buffer> {
  return gate(async () => encodeCanvas(await drawChart(input, CHART_WIDTH), 'webp', 88));
}

export type SouvenirInput = Omit<ChartInput, 'others'> & {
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
    const map = await drawChart({ ...chart, others: [] }, mapWidth);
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
