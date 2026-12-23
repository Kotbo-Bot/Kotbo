/** Les ateliers et l'histoire : forge, établi, et chapitre de la campagne. */
import type { SKRSContext2D } from '@napi-rs/canvas';
import * as m from '../../../../lib/paraglide/messages.js';
import type { BotLocale } from '../../../../utils/i18n.js';
import { gaugeNumber } from '../rpgIcons.js';
import { BROWN, drawGauge, drawRing, drawSprite, drawVignette, type Gauge, INK, RED, writeHand, writeName, writeParagraph, writeTitle } from './art.js';
import { type FightScene, heroFigure, type HeroLook } from './creatures.js';
import { BLUE, count, page, RARITY_INK, writeHeader } from './frame.js';
import { plainText } from './lettering.js';

export const DONE = '#3f6d33';
export const FADED = '#a08a68';

/** Coche tracée à la plume. */
function tick(ctx: SKRSContext2D, x: number, y: number, size: number): void {
  ctx.save();
  ctx.strokeStyle = DONE;
  ctx.lineWidth = Math.max(4, size / 5);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x - size * 0.45, y);
  ctx.lineTo(x - size * 0.1, y + size * 0.38);
  ctx.lineTo(x + size * 0.55, y - size * 0.45);
  ctx.stroke();
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────
// Forge
// ─────────────────────────────────────────────────────────────

export type ForgeItem = { figure: string; name: string; rarity: string; level: number; maxed: boolean; cost: number; chance: number };
export type ForgePageInput = {
  items: ForgeItem[];
  /** Objets portés que la page ne peut pas montrer : le texte les garde. */
  hidden?: number;
  maxLevel: number;
  /** Bourse du joueur, monnaie comprise. */
  purse: string;
  /** Tentative qui vient d'avoir lieu. */
  outcome?: { success: boolean; level: number };
};

/** Fiches d'objet de la page de droite, à la forge comme à l'autel. */
const PIECE_CARDS = 3;

/** Objets portés que la page montre. Celui qui vient de passer entre les mains de l'artisan y figure toujours. */
export function piecesOnPage<T extends { slot: string }>(pieces: T[], tried?: string): T[] {
  const shown = pieces.slice(0, PIECE_CARDS);
  const worked = pieces.find(({ slot }) => slot === tried);
  return !worked || shown.includes(worked) ? shown : [...shown.slice(0, -1), worked];
}

/** Un rivet par niveau d'amélioration, doré une fois gagné. */
function drawRivets(ctx: SKRSContext2D, x: number, y: number, width: number, level: number, total: number): void {
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  for (let i = 0; i < total; i++) {
    ctx.fillStyle = i < level ? '#e2ac42' : '#e6d5ab';
    ctx.beginPath();
    ctx.arc(x + i * (width / Math.max(1, total - 1)), y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/** Sous les fiches : ce qui n'y tient pas, ou pourquoi elles sont vides. */
export function writeMargins(ctx: SKRSContext2D, empty: string | null, hidden: number, locale: BotLocale): void {
  if (hidden > 0) writeHand(ctx, m.rpg_book_forge_more({ count: hidden }, { locale }), 864, 690, 32, { align: 'center', color: BROWN, maxWidth: 420 });
  if (empty) writeHand(ctx, empty, 864, 410, 38, { align: 'center', color: BROWN, maxWidth: 420 });
}

/** Sous l'atelier : ce que la dernière tentative a donné. */
export const writeOutcome = (ctx: SKRSContext2D, text: string, color: string): void => {
  writeHand(ctx, text, 320, 700, 42, { align: 'center', color, maxWidth: 440 });
};

export function renderForgePage({ items, hidden = 0, maxLevel, purse, outcome }: ForgePageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('forge', async (ctx) => {
    writeHeader(ctx, m.rpg_forge_title({}, { locale }), purse);
    for (const [i, item] of items.slice(0, PIECE_CARDS).entries()) {
      const y = 160 + i * 164;
      await drawSprite(ctx, item.figure, 715, y + 130, { scale: 0.86 });
      writeTitle(ctx, item.name, 790, y + 52, 4.8, { color: RARITY_INK[item.rarity] ?? INK, maxWidth: 280 });
      drawRivets(ctx, 799, y + 82, 186, item.level, maxLevel);
      writeHand(ctx, `+${item.level}`, 1070, y + 95, 40, { align: 'right', color: RED });
      const quote = item.maxed
        ? m.rpg_book_forge_max({}, { locale })
        : m.rpg_book_forge_quote({ cost: gaugeNumber(item.cost), chance: item.chance }, { locale });
      writeHand(ctx, quote, 790, y + 132, 32, { color: item.maxed ? DONE : BROWN, maxWidth: 284 });
    }
    writeMargins(ctx, items.length === 0 ? m.rpg_book_forge_empty({}, { locale }) : null, hidden, locale);
    if (outcome) {
      writeOutcome(ctx, outcome.success ? m.rpg_book_forge_success({ level: outcome.level }, { locale }) : m.rpg_book_forge_failure({}, { locale }), outcome.success ? DONE : RED);
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Établi
// ─────────────────────────────────────────────────────────────

export type RecipeCard = {
  figure: string;
  name: string;
  rarity: string;
  level: number;
  cost: number;
  craftable: boolean;
  ingredients: { figure: string; owned: number; quantity: number }[];
};

const INGREDIENTS_ON_CARD = 3;

/** Ce qui manque d'abord : c'est ce que le joueur doit aller chercher. Le texte garde la liste entière. */
export function ingredientsOnCard(all: RecipeCard['ingredients']): { shown: RecipeCard['ingredients']; hidden: number } {
  const missingFirst = [...all].sort((a, b) => Number(a.owned >= a.quantity) - Number(b.owned >= b.quantity));
  return { shown: missingFirst.slice(0, INGREDIENTS_ON_CARD), hidden: Math.max(0, all.length - INGREDIENTS_ON_CARD) };
}

/** Fiches que la page peut porter ; les recettes suivantes restent dans le texte. */
export const RECIPES_ON_PAGE = 6;

export function renderCraftPage(recipes: RecipeCard[], ready: number, locale: BotLocale): Promise<Buffer | null> {
  return page('craft', async (ctx) => {
    writeHeader(ctx, m.rpg_book_craft({}, { locale }), m.rpg_book_craft_ready({ count: ready }, { locale }));
    for (const [i, recipe] of recipes.slice(0, RECIPES_ON_PAGE).entries()) {
      const x = i < 3 ? 96 : 642;
      const y = 166 + (i % 3) * 172;
      await drawSprite(ctx, recipe.figure, x + 72, y + 116, { scale: 0.76 });
      writeHand(ctx, m.rpg_book_craft_needs({ level: recipe.level, cost: gaugeNumber(recipe.cost) }, { locale }), x + 146, y + 88, 28, { color: BROWN, maxWidth: 286 });
      const ink = RARITY_INK[recipe.rarity] ?? INK;
      writeTitle(ctx, recipe.name, x + 146, y + 48, 4.6, { color: ink, maxWidth: recipe.craftable ? 244 : 284 });
      if (recipe.craftable) tick(ctx, x + 412, y + 36, 26);
      const { shown, hidden } = ingredientsOnCard(recipe.ingredients);
      for (const [j, { figure, owned, quantity }] of shown.entries()) {
        const left = x + 144 + j * 88;
        const enough = owned >= quantity;
        await drawSprite(ctx, figure, left + 20, y + 142, { scale: 0.32, alpha: enough ? 1 : 0.65 });
        writeHand(ctx, `${gaugeNumber(owned)}/${quantity}`, left + 43, y + 138, 25, { color: enough ? DONE : RED, maxWidth: 42, whole: true });
      }
      if (hidden > 0) writeHand(ctx, `+${hidden}`, x + 434, y + 138, 25, { align: 'right', color: BROWN });
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Campagne
// ─────────────────────────────────────────────────────────────

const LANDSCAPES: Record<string, FightScene> = {
  ch1_reveil: 'fight',
  ch2_foret: 'fight-forest',
  ch3_clairiere: 'fight-swamp',
  ch4_compagnie: 'fight-hall',
  ch5_nord: 'fight-snow',
};
export const chapterScene = (chapterId: string): FightScene => LANDSCAPES[chapterId] ?? 'fight';

export type StoryStep = { title: string; state: 'done' | 'current' | 'next'; progress: Gauge };
export type Chapter = { id: string; number: number; total: number; title: string; intro: string; steps: StoryStep[]; reward: { coins: number; xp: number; itemName?: string } };

/** Lettrine dorée du début de chapitre. */
function drawInitial(ctx: SKRSContext2D, letter: string, x: number, y: number): void {
  ctx.save();
  const gold = ctx.createLinearGradient(x, y, x + 74, y + 74);
  for (const [stop, color] of [[0, '#d39b38'], [0.4, '#ffeda4'], [1, '#c48a2c']] as const) gold.addColorStop(stop, color);
  ctx.fillStyle = gold;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.rect(x, y, 74, 74);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#8d3040';
  ctx.beginPath();
  ctx.rect(x + 7, y + 7, 60, 60);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  writeTitle(ctx, letter, x + 37, y + 56, 5.4, { align: 'center', color: '#ffeeb4' });
}

function drawStep(ctx: SKRSContext2D, step: StoryStep, index: number, y: number): void {
  const x = 680;
  ctx.save();
  ctx.fillStyle = step.state === 'next' ? '#efe0b8' : '#fff6da';
  ctx.beginPath();
  ctx.arc(x, y, 29, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  drawRing(ctx, x, y, 29);
  if (step.state === 'done') tick(ctx, x, y, 28);
  else writeTitle(ctx, String(index + 1), x, y + 14, 4.2, { align: 'center', color: step.state === 'current' ? RED : FADED });

  const current = step.state === 'current';
  writeHand(ctx, step.title, 730, current ? y - 2 : y + 11, 36, { color: step.state === 'next' ? FADED : INK, maxWidth: 350 });
  if (current) drawGauge(ctx, 730, y + 13, 336, 30, step.progress, BLUE, { label: count(step.progress) });
}

/** `chapter` vaut `null` quand l'histoire est finie. */
export function renderChapterPage(chapter: Chapter | null, look: HeroLook, locale: BotLocale): Promise<Buffer | null> {
  return page('chapter', async (ctx) => {
    await drawVignette(ctx, chapterScene(chapter?.id ?? ''), 100, 164, 438, 206);
    await drawSprite(ctx, heroFigure(look, 'fight'), 230, 362, { scale: 0.4 });

    if (!chapter) {
      writeHeader(ctx, m.rpg_campaign_title({}, { locale }), '');
      writeTitle(ctx, m.rpg_book_story_end({}, { locale }), 320, 440, 7, { align: 'center', color: RED, maxWidth: 420 });
      await drawSprite(ctx, 'item-crown', 864, 420, { scale: 1.5 });
      writeParagraph(ctx, m.rpg_campaign_finished({}, { locale }), 112, 500, 34, { maxWidth: 426, step: 40, maxLines: 5 });
      return;
    }

    writeHeader(ctx, m.rpg_book_chapter({ number: chapter.number, total: chapter.total }, { locale }), m.rpg_campaign_title({}, { locale }));
    writeName(ctx, chapter.title, 320, 446, 5.2, { align: 'center', color: RED, maxWidth: 420 });
    const [letter = '', ...rest] = plainText(chapter.intro);
    drawInitial(ctx, letter, 112, 466);
    writeParagraph(ctx, rest.join(''), 112, 496, 32, { maxWidth: 426, step: 37, maxLines: 6, indent: 84 });

    const step = Math.min(96, 288 / Math.max(1, chapter.steps.length - 1));
    ctx.save();
    ctx.strokeStyle = '#b08a50';
    ctx.lineWidth = 5;
    ctx.setLineDash([12, 9]);
    ctx.beginPath();
    ctx.moveTo(680, 196);
    ctx.lineTo(680, 196 + (chapter.steps.length - 1) * step);
    ctx.stroke();
    ctx.restore();
    for (const [i, entry] of chapter.steps.entries()) drawStep(ctx, entry, i, 196 + i * step);

    const { coins, xp, itemName } = chapter.reward;
    writeTitle(ctx, m.rpg_book_reward({}, { locale }), 864, 644, 4.6, { align: 'center', color: RED, maxWidth: 420 });
    writeHand(ctx, [m.rpg_book_reward_line({ coins: gaugeNumber(coins), xp: gaugeNumber(xp) }, { locale }), itemName].filter(Boolean).join('  ·  '), 864, 690, 32, { align: 'center', color: BROWN, maxWidth: 430 });
  });
}
