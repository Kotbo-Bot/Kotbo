/**
 * Les pages du livre RPG.
 *
 * ELLES NE DÉCIDENT RIEN : chaque valeur affichée leur est fournie par l'écran qui les
 * appelle. Et elles ne bloquent rien : une page qui ne se dessine pas rend `null`, et
 * l'écran garde son texte.
 */
import type { Canvas, SKRSContext2D } from '@napi-rs/canvas';
import * as m from '../../../../lib/paraglide/messages.js';
import { encodeCanvas } from '../../../../utils/canvasEncode.js';
import type { BotLocale } from '../../../../utils/i18n.js';
import { logger } from '../../../../utils/logger.js';
import { gaugeNumber } from '../rpgIcons.js';
import {
  BROWN,
  drawGauge,
  drawHead,
  drawIcon,
  drawLabel,
  drawRing,
  drawSprite,
  type Gauge,
  type IconName,
  INK,
  openPage,
  paintNumber,
  type PageName,
  RED,
  writeHand,
  writeTitle,
} from './art.js';
import { loadAvatar } from './avatar.js';
import { creatureFigure, heroClass } from './creatures.js';
import { readableInk } from './inks.js';
import { legibleName } from './lettering.js';

export const GRIMOIRE_FILENAME = 'grimoire.webp';
const WEBP_QUALITY = 84;

const GREEN = '#6f9a4a';
const AMBER = '#d08a34';
const CRIMSON = '#c2453a';
const BLUE = '#4d78ad';

/** Dessine une page, et rend `null` si quoi que ce soit échoue. */
async function page(name: PageName, draw: (ctx: SKRSContext2D) => Promise<void>): Promise<Buffer | null> {
  try {
    const { canvas, ctx }: { canvas: Canvas; ctx: SKRSContext2D } = await openPage(name);
    await draw(ctx);
    return await encodeCanvas(canvas, 'webp', WEBP_QUALITY);
  } catch (err) {
    logger.warn('RpgGrimoire', `Page « ${name} » non dessinée :`, err);
    return null;
  }
}

const levelText = (level: number, locale: BotLocale): string => m.y1_card_level({ level }, { locale });
const heroName = (name: string, locale: BotLocale): string => legibleName(name, m.rpg_book_hero({}, { locale }));
const count = ({ current, max }: Gauge): string => `${gaugeNumber(current)} / ${gaugeNumber(max)}`;

// ─────────────────────────────────────────────────────────────
// Combat
// ─────────────────────────────────────────────────────────────

/** Ce qui s'est passé au dernier tour. Sert au dessin seul : les calculs restent au combat. */
export type FightTurn = { dealt: number; critical: boolean; taken: number; evaded: boolean };

export type FightPageInput = {
  hero: { name: string; className: string | null; hp: Gauge };
  monster: { name: string; isBoss: boolean; hp: Gauge };
  /** `null` avant le premier coup. */
  turn: FightTurn | null;
  /** `fled` : le joueur est parti, ou n'a plus répondu. */
  outcome?: 'victory' | 'defeat' | 'fled';
};

const HERO_FEET = { x: 336, y: 614 };
const MONSTER_FEET = { x: 846, y: 614 };
/** Le perdant s'efface de la page. */
const FALLEN = 0.35;

const lifeColor = ({ current, max }: Gauge): string => (current > max / 2 ? GREEN : current > max / 4 ? AMBER : CRIMSON);

function fightCaptions({ turn, outcome }: FightPageInput, locale: BotLocale): [string, string] {
  if (outcome === 'fled') return [m.rpg_book_fled({}, { locale }), ''];
  const left = !turn
    ? m.rpg_book_start({}, { locale })
    : turn.dealt > 0
    ? m.rpg_book_dealt({ dmg: turn.dealt }, { locale })
    : m.rpg_book_hold({}, { locale });

  if (outcome === 'victory') return [left, m.rpg_book_victory({}, { locale })];
  if (outcome === 'defeat') {
    const blow = turn && turn.taken > 0 ? m.rpg_book_taken({ dmg: turn.taken }, { locale }) : left;
    return [blow, m.rpg_book_defeat({}, { locale })];
  }
  if (!turn) return [left, ''];
  if (turn.evaded) return [left, m.rpg_book_dodged({}, { locale })];
  return [left, turn.taken > 0 ? m.rpg_book_taken({ dmg: turn.taken }, { locale }) : ''];
}

export function renderFightPage(input: FightPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('fight', async (ctx) => {
    const { hero, monster, turn, outcome } = input;
    const heroSprite = heroClass(hero.className);
    const monsterSprite = creatureFigure(monster.name);
    const struck = outcome !== 'fled' && turn !== null && turn.dealt > 0;

    await drawSprite(ctx, monsterSprite, MONSTER_FEET.x, MONSTER_FEET.y, { alpha: outcome === 'victory' ? FALLEN : 1 });
    if (struck && heroSprite === 'warrior') await drawSprite(ctx, 'slash', 0, 0);
    await drawSprite(ctx, `${heroSprite}-fight`, HERO_FEET.x, HERO_FEET.y, { alpha: outcome === 'defeat' || outcome === 'fled' ? FALLEN : 1 });
    if (struck) await drawSprite(ctx, 'impact', 0, 0);
    if (outcome !== 'fled' && turn && turn.taken > 0) await drawSprite(ctx, 'claws', 0, 0);

    await drawHead(ctx, `${heroSprite}-fight`, 122, 106, 44);
    await drawHead(ctx, monsterSprite, 1060, 106, 44);
    drawRing(ctx, 122, 106, 47);
    drawRing(ctx, 1060, 106, 47);
    writeTitle(ctx, heroName(hero.name, locale), 184, 98, 6, { maxWidth: 366 });
    writeTitle(ctx, monster.name, 998, 98, 6, { align: 'right', maxWidth: 366, color: monster.isBoss ? RED : INK });
    drawGauge(ctx, 184, 112, 364, 42, hero.hp, lifeColor(hero.hp), { label: count(hero.hp) });
    drawGauge(ctx, 632, 112, 366, 42, monster.hp, CRIMSON, { fromRight: true, label: count(monster.hp) });

    if (struck) {
      const text = String(turn.dealt);
      paintNumber(ctx, text, 540, 330, text.length > 4 ? 12 : 16);
      if (turn.critical) writeTitle(ctx, m.rpg_book_critical({}, { locale }), 548, 384, 4.8, { align: 'center', halo: 15 });
    }

    const [left, right] = fightCaptions(input, locale);
    writeHand(ctx, left, 320, 696, 42, { align: 'center', maxWidth: 440 });
    writeHand(ctx, right, 858, 696, 42, { align: 'center', maxWidth: 440 });
  });
}

// ─────────────────────────────────────────────────────────────
// Personnage
// ─────────────────────────────────────────────────────────────

/** Encre de chaque rareté, assez foncée pour se lire sur le papier. */
const RARITY_INK: Record<string, string> = {
  COMMON: '#5a4a3a',
  UNCOMMON: '#3f6d33',
  RARE: '#2a5590',
  EPIC: '#7a3a90',
  LEGENDARY: '#a05f0c',
};

export type HeroSlot = {
  kind: 'weapon' | 'armor' | 'accessory';
  label: string;
  /** Nom de l'objet porté. `null` quand l'emplacement est vide. */
  itemName: string | null;
  rarity: string | null;
  /** Niveau de forge, ajouté au nom sous la forme « +7 ». */
  upgrade: number;
  /** Emplacement pas encore débloqué : il affiche le niveau requis. */
  lockedAtLevel: number | null;
};

export type HeroPageInput = {
  name: string;
  avatarUrl: string | null;
  level: number;
  classId: string | null;
  className: string | null;
  /** Titre porté, dans la couleur que le serveur lui a donnée. */
  title: { name: string; color: string } | null;
  /** Statistiques EFFECTIVES, telles que le combat les utilisera. */
  stats: { attack: number; defense: number; speed: number; critChance: number };
  hp: Gauge;
  xp: Gauge;
  energy: Gauge;
  slots: HeroSlot[];
};

const SLOT_ICONS: Record<HeroSlot['kind'], IconName> = { weapon: 'sword', armor: 'shield', accessory: 'ring' };

function slotText(slot: HeroSlot, locale: BotLocale): { text: string; color: string } {
  if (slot.lockedAtLevel !== null) return { text: m.rpg_profile_slot_locked({ level: slot.lockedAtLevel }, { locale }), color: '#a08158' };
  if (!slot.itemName) return { text: `${slot.label} : ${m.rpg_profile_slot_empty({}, { locale })}`, color: '#a08158' };
  return {
    text: slot.upgrade > 0 ? `${slot.itemName} +${slot.upgrade}` : slot.itemName,
    color: RARITY_INK[slot.rarity ?? ''] ?? INK,
  };
}

/** Avatar du membre dans un médaillon. Un avatar injoignable laisse la page complète sans lui. */
async function drawAvatar(ctx: SKRSContext2D, url: string | null, x: number, y: number, radius: number): Promise<void> {
  const avatar = url ? await loadAvatar(url).catch(() => null) : null;
  if (!avatar) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(avatar, x - radius, y - radius, radius * 2, radius * 2);
  ctx.restore();
  drawRing(ctx, x, y, radius + 3);
}

export function renderHeroPage(input: HeroPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('hero', async (ctx) => {
    await drawSprite(ctx, `${heroClass(input.classId)}-stand`, 320, 606);
    writeTitle(ctx, heroName(input.name, locale), 320, 128, 8.2, { align: 'center', maxWidth: 256 });
    writeTitle(ctx, levelText(input.level, locale), 320, 690, 6, { align: 'center', color: RED });
    await drawAvatar(ctx, input.avatarUrl, 474, 612, 44);

    writeTitle(ctx, input.className ?? m.rpg_book_no_class({}, { locale }), 858, input.title ? 98 : 112, 6.4, { align: 'center', color: RED, maxWidth: 420 });
    if (input.title) writeHand(ctx, input.title.name, 858, 142, 38, { align: 'center', color: readableInk(input.title.color, BROWN), maxWidth: 420 });

    // Le titre prend sa ligne sur la hauteur des jauges : le reste de la page ne bouge pas.
    const [top, step, height] = input.title ? [162, 50, 38] : [140, 56, 42];

    const gauges: [IconName, Gauge, string][] = [['heart', input.hp, lifeColor(input.hp)], ['star', input.xp, BLUE], ['bolt', input.energy, AMBER]];
    for (const [i, [icon, gauge, color]] of gauges.entries()) {
      const y = top + i * step;
      await drawIcon(ctx, icon, 668, y + height / 2);
      drawGauge(ctx, 706, y, 370, height, gauge, color, { label: count(gauge) });
    }

    const stats: [IconName, string][] = [
      ['sword', gaugeNumber(input.stats.attack)],
      ['shield', gaugeNumber(input.stats.defense)],
      ['boot', gaugeNumber(input.stats.speed)],
      ['skull', `${Math.round(input.stats.critChance * 100)} %`],
    ];
    for (const [i, [icon, value]] of stats.entries()) {
      const x = 662 + i * 107;
      await drawIcon(ctx, icon, x, 348);
      writeHand(ctx, value, x + 28, 361, 36, { maxWidth: 58, whole: true });
    }

    for (const [i, slot] of input.slots.entries()) {
      const y = 424 + i * 57;
      const { text, color } = slotText(slot, locale);
      await drawIcon(ctx, slot.lockedAtLevel === null ? SLOT_ICONS[slot.kind] : 'lock', 668, y);
      writeHand(ctx, text, 704, y + 13, 38, { color, maxWidth: 384 });
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Bestiaire
// ─────────────────────────────────────────────────────────────

export type BeastPageInput = {
  name: string;
  isBoss: boolean;
  level: number;
  stats: { health: number; attack: number; defense: number; speed: number };
  drops: { name: string; percent: number }[];
  kills: number;
};

/** Butins listés sur la page. Le reste se lit dans le texte. */
const MAX_DROPS = 3;

export function renderBeastPage(input: BeastPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('beast', async (ctx) => {
    writeTitle(ctx, input.name, 334, 126, 7.2, { align: 'center', color: RED, maxWidth: 430 });
    const level = levelText(input.level, locale);
    writeHand(ctx, input.isBoss ? `Boss, ${level.toLowerCase()}` : level, 334, 186, 40, { align: 'center', color: BROWN });

    const stats: [IconName, number][] = [
      ['heart', input.stats.health],
      ['sword', input.stats.attack],
      ['shield', input.stats.defense],
      ['boot', input.stats.speed],
    ];
    for (const [i, [icon, value]] of stats.entries()) {
      const x = 168 + (i % 2) * 206;
      const y = 302 + Math.floor(i / 2) * 112;
      await drawIcon(ctx, icon, x, y, 1.35);
      writeTitle(ctx, gaugeNumber(value), x + 44, y + 20, 6, { maxWidth: 122 });
    }

    writeTitle(ctx, m.rpg_bestiary_field_drops({}, { locale }), 112, 546, 5, { color: RED, maxWidth: 440 });
    const drops = input.drops.slice(0, MAX_DROPS);
    if (drops.length === 0) writeHand(ctx, m.rpg_bestiary_no_drop({}, { locale }), 112, 598, 36, { color: BROWN, maxWidth: 440 });
    for (const [i, drop] of drops.entries()) {
      const y = 598 + i * 48;
      const chance = writeHand(ctx, `${drop.percent} %`, 552, y, 36, { align: 'right', color: BROWN });
      writeHand(ctx, drop.name, 112, y, 36, { maxWidth: 420 - chance });
    }

    await drawSprite(ctx, creatureFigure(input.name), 850, 612, { scale: 0.92 });
    writeHand(ctx, m.rpg_book_kills({ count: input.kills }, { locale }), 862, 716, 38, { align: 'center', maxWidth: 430 });
  });
}

// ─────────────────────────────────────────────────────────────
// Quêtes
// ─────────────────────────────────────────────────────────────

export type QuestLine = { name: string; objective: string; progress: Gauge };

/** Trois quêtes par feuillet : au-delà, plus rien ne se lit sur un téléphone. */
export const QUESTS_ON_PAGE = 6;

export function renderQuestsPage(quests: QuestLine[], locale: BotLocale): Promise<Buffer | null> {
  return page('quests', (ctx) => {
    writeTitle(ctx, m.rpg_quests_title({}, { locale }), 340, 124, 6.6, { align: 'center', color: RED, maxWidth: 420 });
    for (const [i, quest] of quests.slice(0, QUESTS_ON_PAGE).entries()) {
      const x = i < 3 ? 150 : 656;
      // Le feuillet de droite commence sous la frise.
      const y = (i < 3 ? 214 : 252) + (i % 3) * 170;
      const done = quest.progress.current >= quest.progress.max;
      writeTitle(ctx, quest.name, x, y, 5, { maxWidth: 404, color: done ? '#4d7d3f' : INK });
      writeHand(ctx, quest.objective, x, y + 46, 34, { color: BROWN, maxWidth: 404 });
      drawGauge(ctx, x, y + 64, 404, 38, quest.progress, done ? GREEN : AMBER, { label: count(quest.progress) });
    }
    return Promise.resolve();
  });
}

// ─────────────────────────────────────────────────────────────
// Voyage
// ─────────────────────────────────────────────────────────────

/** Étiquette de chaque destination, et l'étape où se tient le voyageur. Même ordre que les boutons. */
const PLACES: readonly { label: [number, number]; traveller: [number, number] }[] = [
  { label: [446, 268], traveller: [302, 466] },
  { label: [846, 278], traveller: [636, 470] },
  { label: [884, 590], traveller: [690, 584] },
];

export type MapPageInput = {
  destinations: { label: string }[];
  classId: string | null;
  /** Destination en cours, ou `null` quand le joueur est au village. */
  travellingTo: number | null;
};

export function renderMapPage({ destinations, classId, travellingTo }: MapPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('map', async (ctx) => {
    writeTitle(ctx, m.rpg_book_map({}, { locale }), 863, 108, 5, { align: 'center', color: RED, maxWidth: 370 });
    for (const [i, { label }] of destinations.entries()) {
      const place = PLACES[i];
      if (!place) break;
      // « Forêt Mystique (5 min) » : le nom sur une ligne, la durée dessous.
      const [, name, duration] = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(label) ?? [null, label, ''];
      const [x, y] = place.label;
      drawLabel(ctx, x, y, 318, 84, i === travellingTo);
      writeTitle(ctx, name, x, y + 38, 4.1, { align: 'center', maxWidth: 296 });
      writeHand(ctx, duration, x, y + 72, 32, { align: 'center', color: BROWN });
    }
    const traveller = travellingTo === null ? null : PLACES[travellingTo]?.traveller;
    if (traveller) await drawSprite(ctx, `${heroClass(classId)}-stand`, traveller[0], traveller[1], { scale: 0.3 });
  });
}
