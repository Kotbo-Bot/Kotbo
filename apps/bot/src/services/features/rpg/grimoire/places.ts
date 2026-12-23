/** Les lieux du livre : bestiaire, étal, carnet de pêche, donjon et village. */
import type { RpgArtwork } from '@kotbo/shared';
import type { SKRSContext2D } from '@napi-rs/canvas';
import * as m from '../../../../lib/paraglide/messages.js';
import type { BotLocale } from '../../../../utils/i18n.js';
import { BROWN, drawHead, drawIcon, drawLabel, drawRing, drawSprite, INK, RED, writeHand, writeName, writeTitle } from './art.js';
import { heroFigure, type HeroLook } from './creatures.js';
import { levelText, page, RARITY_INK } from './frame.js';
import { fishFigure, type ItemFace, itemFigure } from './objects.js';

/** Ce que le joueur n'a pas encore rencontré. */
const UNKNOWN = '???';
const SHADOW = '#8d7350';

/** En-tête commun : le titre à gauche du pli, le compte à droite. */
function writeHeader(ctx: SKRSContext2D, title: string, side: string): void {
  writeTitle(ctx, title, 320, 128, 7, { align: 'center', color: RED, maxWidth: 430 });
  writeHand(ctx, side, 864, 128, 44, { align: 'center', color: BROWN, maxWidth: 430 });
}

/** Coin de la case `i`, en remplissant la page de gauche avant celle de droite. */
const cell = (i: number, rows: number, top: number, step: number): [number, number] => [
  i < rows ? 96 : 642,
  top + (i % rows) * step,
];

// ─────────────────────────────────────────────────────────────
// Liste du bestiaire
// ─────────────────────────────────────────────────────────────

/** `name` vaut `null` tant que le joueur n'a pas croisé la créature. */
export type BestiaryCard = { artwork: RpgArtwork; name: string | null; isBoss: boolean; level: number; kills: number };

export function renderBestiaryPage(cards: BestiaryCard[], found: { discovered: number; total: number }, locale: BotLocale): Promise<Buffer | null> {
  return page('bestiary', async (ctx) => {
    writeHeader(ctx, m.rpg_book_bestiary({}, { locale }), `${found.discovered} / ${found.total}`);
    for (const [i, card] of cards.slice(0, 6).entries()) {
      const [x, y] = cell(i, 3, 174, 180);
      // Le portrait d'une inconnue ne serait qu'une tache : sa forme entière, elle, se devine.
      if (card.name === null) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x + 88, y + 83, 60, 0, Math.PI * 2);
        ctx.clip();
        await drawSprite(ctx, card.artwork, x + 88, y + 128, { scale: 0.24, shadow: '#5a4430' });
        ctx.restore();
      } else await drawHead(ctx, card.artwork, x + 88, y + 83, 60);
      drawRing(ctx, x + 88, y + 83, 62);
      writeTitle(ctx, card.name ?? UNKNOWN, x + 172, y + 70, 5, { maxWidth: 256, color: card.isBoss ? RED : INK });
      const level = levelText(card.level, locale);
      writeHand(ctx, card.isBoss ? `Boss, ${level.toLowerCase()}` : level, x + 172, y + 110, 34, { color: BROWN, maxWidth: 256 });
      if (card.name !== null) writeHand(ctx, m.rpg_book_kills({ count: card.kills }, { locale }), x + 172, y + 146, 30, { color: BROWN, maxWidth: 256 });
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Boutique et inventaire
// ─────────────────────────────────────────────────────────────

/** `note` : le prix à la boutique, la quantité dans le sac. */
export type ShelfItem = ItemFace & { rarity: string; note: string };

/** Hauteur des planches de la page vierge. */
const PLANKS = [302, 482, 662];

export function renderShelfPage(title: string, side: string, items: ShelfItem[]): Promise<Buffer | null> {
  return page('shelf', async (ctx) => {
    writeHeader(ctx, title, side);
    for (const [i, item] of items.slice(0, PLANKS.length * 2).entries()) {
      const x = i < PLANKS.length ? 96 : 642;
      const y = PLANKS[i % PLANKS.length] ?? 0;
      await drawSprite(ctx, itemFigure(item), x + 72, y, { scale: 0.94 });
      writeName(ctx, item.name, x + 148, y - 66, 5, { color: RARITY_INK[item.rarity] ?? INK, maxWidth: 296 });
      writeHand(ctx, item.note, x + 148, y - 20, 36, { color: BROWN, maxWidth: 296 });
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Carnet de pêche
// ─────────────────────────────────────────────────────────────

export type FishCard = { name: string; rarity: string; caught: number };

const FISH_ON_PAGE = 16;

/** Les espèces prises d'abord : au-delà de la planche, ce sont les inconnues qui attendent. */
export const fishOnPlate = (entries: readonly FishCard[]): FishCard[] =>
  [...entries].sort((a, b) => Number(b.caught > 0) - Number(a.caught > 0)).slice(0, FISH_ON_PAGE);

export function renderFishBookPage(entries: FishCard[], found: { discovered: number; total: number }, locale: BotLocale): Promise<Buffer | null> {
  return page('fish-book', async (ctx) => {
    writeHeader(ctx, m.rpg_fishbook_title({}, { locale }), `${found.discovered} / ${found.total}`);
    for (const [i, fish] of fishOnPlate(entries).entries()) {
      // Deux cases par ligne sur chaque page.
      const x = (i % 4 < 2 ? 96 : 642) + (i % 2) * 226 + 108;
      const y = 174 + Math.floor(i / 4) * 136;
      const known = fish.caught > 0;
      await drawSprite(ctx, fishFigure(fish), x, y + 50, { scale: 0.68, alpha: known ? 1 : 0.55, ...(known ? {} : { shadow: SHADOW }) });
      writeHand(ctx, known ? fish.name : UNKNOWN, x, y + 113, 32, { align: 'center', color: known ? RARITY_INK[fish.rarity] ?? INK : SHADOW, maxWidth: 190 });
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Donjon
// ─────────────────────────────────────────────────────────────

export type DungeonNode = { artwork: RpgArtwork; label: string };

const ROOMS_ON_PLAN = 8;
/** Les salles serpentent : la rangée du haut vers la droite, celle du bas vers la gauche. */
const PLANS: Record<'row' | 'loop', readonly (readonly [number, number])[]> = {
  row: [[212, 360], [452, 500], [742, 360], [962, 470]],
  loop: [[226, 292], [456, 312], [742, 292], [960, 312], [960, 536], [742, 552], [456, 536], [226, 540]],
};

/** Salles montrées quand le donjon en compte plus que le plan : autour de celle où l'on se bat. */
export function dungeonWindow(total: number, current: number): { start: number; end: number } {
  const start = Math.max(0, Math.min(current - 3, total - ROOMS_ON_PLAN));
  return { start, end: Math.min(total, start + ROOMS_ON_PLAN) };
}

/** Couloir tracé en pointillé d'une salle à la suivante. */
function drawCorridor(ctx: SKRSContext2D, from: readonly [number, number], to: readonly [number, number], done: boolean): void {
  ctx.save();
  ctx.strokeStyle = done ? RED : INK;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.setLineDash([16, 14]);
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.quadraticCurveTo((from[0] + to[0]) / 2 + 14, (from[1] + to[1]) / 2 + 26, ...to);
  ctx.stroke();
  ctx.restore();
}

/** Croix de plume sur une salle vidée. */
function strike(ctx: SKRSContext2D, x: number, y: number, radius: number): void {
  ctx.save();
  ctx.strokeStyle = RED;
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  const reach = radius * 0.72;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(x - reach * side, y - reach);
    ctx.quadraticCurveTo(x + 5, y - 3, x + reach * side, y + reach);
    ctx.stroke();
  }
  ctx.restore();
}

async function drawRoom(ctx: SKRSContext2D, { artwork, label }: DungeonNode, [x, y]: readonly [number, number], radius: number, cleared: boolean): Promise<void> {
  ctx.save();
  ctx.fillStyle = '#f3e2b6';
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  await drawHead(ctx, artwork, x, y, radius, { alpha: cleared ? 0.45 : 1 });
  drawRing(ctx, x, y, radius + 2);
  if (cleared) strike(ctx, x, y, radius);
  writeHand(ctx, label, x, y + radius + 42, 32, { align: 'center', maxWidth: 206 });
}

export type DungeonRunInput = { name: string; floors: DungeonNode[]; cleared: number; look: HeroLook };

export function renderDungeonPage({ name, floors, cleared, look }: DungeonRunInput, locale: BotLocale): Promise<Buffer | null> {
  return page('dungeon', async (ctx) => {
    writeHeader(ctx, name, m.rpg_book_floor({ floor: Math.min(cleared + 1, floors.length), total: floors.length }, { locale }));
    const { start, end } = dungeonWindow(floors.length, cleared);
    const shown = floors.slice(start, end);
    const plan = shown.length <= PLANS.row.length ? PLANS.row : PLANS.loop;
    const spots = shown.map((_, i) => plan[i] ?? [0, 0] as const);

    for (const [i, spot] of spots.entries()) {
      const next = spots[i + 1];
      if (next) drawCorridor(ctx, spot, next, start + i < cleared);
    }
    for (const [i, room] of shown.entries()) {
      // Le dernier étage garde le maître des lieux : on le voit de loin.
      const radius = start + i === floors.length - 1 ? 74 : 56;
      await drawRoom(ctx, room, spots[i] ?? [0, 0], radius, start + i < cleared);
    }
    const here = spots[cleared - start];
    if (here) await drawSprite(ctx, heroFigure(look, 'stand'), here[0] - 98, here[1] + 62, { scale: 0.3 });
  });
}

/** Entrée des donjons : chacun se présente par le maître qui l'attend au fond. */
export function renderDungeonHallPage(title: string, side: string, doors: DungeonNode[]): Promise<Buffer | null> {
  return page('dungeon', async (ctx) => {
    writeHeader(ctx, title, side);
    for (const [i, door] of doors.slice(0, PLANS.row.length).entries()) await drawRoom(ctx, door, [i < 2 ? 226 + i * 226 : 294 + i * 224, 420], 82, false);
  });
}

// ─────────────────────────────────────────────────────────────
// Village de guilde
// ─────────────────────────────────────────────────────────────

export type VillageHouse = { id: string; name: string; level: number };

const LOTS: readonly (readonly [number, number])[] = [[176, 478], [434, 462], [306, 654], [958, 474], [874, 654]];
/** Dessins disponibles : un palier ajouté plus tard gardera l'allure du dernier. */
const MAX_DRAWN_LEVEL = 3;

export function renderVillagePage(name: string, level: number, houses: VillageHouse[], locale: BotLocale): Promise<Buffer | null> {
  return page('valley', async (ctx) => {
    writeHeader(ctx, name, levelText(level, locale));
    for (const [i, house] of houses.entries()) {
      const lot = LOTS[i];
      if (!lot) break;
      const [x, y] = lot;
      await drawSprite(ctx, house.level > 0 ? `build-${house.id}-${Math.min(house.level, MAX_DRAWN_LEVEL)}` : 'build-plot', x, y, { scale: 0.76 });
      drawLabel(ctx, x, y + 4, 188, 42);
      writeHand(ctx, house.name, x, y + 35, 30, { align: 'center', maxWidth: 172, color: house.level > 0 ? INK : BROWN });
      for (let star = 0; star < house.level; star++) await drawIcon(ctx, 'star', x + 62 + star * 26, y - 14, 0.62);
    }
  });
}
