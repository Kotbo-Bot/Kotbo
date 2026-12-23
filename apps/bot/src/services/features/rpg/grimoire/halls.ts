/** L'autel d'enchantement, la salle de guilde et le tableau de chasse des boss. */
import type { RpgArtwork } from '@kotbo/shared';
import type { SKRSContext2D } from '@napi-rs/canvas';
import * as m from '../../../../lib/paraglide/messages.js';
import type { BotLocale } from '../../../../utils/i18n.js';
import { gaugeNumber } from '../rpgIcons.js';
import { BROWN, drawGauge, drawHead, drawIcon, drawRing, drawSprite, type Gauge, INK, RED, writeHand, writeParagraph, writeTitle } from './art.js';
import { heroFigure, type HeroLook } from './creatures.js';
import { BLUE, count, levelText, page, RARITY_INK, writeHeader } from './frame.js';
import { canLetter, plainText } from './lettering.js';
import { DONE, FADED, writeMargins, writeOutcome } from './workshops.js';

// ─────────────────────────────────────────────────────────────
// Autel d'enchantement
// ─────────────────────────────────────────────────────────────

export type EnchantCard = { figure: string; name: string; rarity: string; enchants: string[]; freeSlots: number };
/** Ce qui se passe sur l'autel : un parchemin choisi, ou le résultat d'un geste. */
export type AltarScene =
  | { kind: 'picked'; enchant: string; chance: number }
  | { kind: 'success' | 'removed'; enchant: string }
  | { kind: 'failure' };
export type EnchantPageInput = { items: EnchantCard[]; hidden: number; scrolls: number; scene?: AltarScene };

const LINES_ON_CARD = 3;

/** Chatons d'un objet : une gemme par enchantement posé, un creux par place libre. */
export function socketLines(enchants: string[], freeSlots: number): (string | null)[] {
  const sockets = [...enchants, ...Array.from({ length: freeSlots }, () => null)];
  return sockets.length <= LINES_ON_CARD ? sockets : [...sockets.slice(0, LINES_ON_CARD - 1), `+ ${sockets.length - LINES_ON_CARD + 1}`];
}

/** `[pierre, reflet]` d'une gemme sertie. */
export type GemTone = readonly [string, string];
const AMETHYST: GemTone = ['#9a5cc0', '#e6c2f4'];

export function drawGem(ctx: SKRSContext2D, x: number, y: number, set: boolean, [stone, glint]: GemTone = AMETHYST): void {
  ctx.save();
  ctx.fillStyle = set ? stone : '#e6d5ab';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y - 11);
  ctx.lineTo(x + 9, y);
  ctx.lineTo(x, y + 11);
  ctx.lineTo(x - 9, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  if (set) {
    ctx.fillStyle = glint;
    ctx.beginPath();
    ctx.moveTo(x, y - 7);
    ctx.lineTo(x, y + 1);
    ctx.lineTo(x - 5, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function writeScene(ctx: SKRSContext2D, scene: AltarScene, locale: BotLocale): void {
  switch (scene.kind) {
    case 'picked': return writeOutcome(ctx, m.rpg_book_enchant_pick({ enchant: scene.enchant, chance: scene.chance }, { locale }), BROWN);
    case 'success': return writeOutcome(ctx, m.rpg_book_enchant_success({ enchant: scene.enchant }, { locale }), DONE);
    case 'removed': return writeOutcome(ctx, m.rpg_book_enchant_removed({ enchant: scene.enchant }, { locale }), BROWN);
    case 'failure': return writeOutcome(ctx, m.rpg_book_enchant_failure({}, { locale }), RED);
  }
}

export function renderEnchantPage({ items, hidden, scrolls, scene }: EnchantPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('altar', async (ctx) => {
    writeHeader(ctx, m.rpg_book_enchant({}, { locale }), m.rpg_book_scrolls({ count: scrolls }, { locale }));
    for (const [i, item] of items.entries()) {
      const y = 160 + i * 164;
      await drawSprite(ctx, item.figure, 715, y + 130, { scale: 0.86 });
      writeTitle(ctx, item.name, 790, y + 46, 4.4, { color: RARITY_INK[item.rarity] ?? INK, maxWidth: 280 });
      for (const [j, enchant] of socketLines(item.enchants, item.freeSlots).entries()) {
        const line = y + 82 + j * 28;
        drawGem(ctx, 800, line - 9, enchant !== null);
        writeHand(ctx, enchant ?? m.rpg_book_enchant_free({}, { locale }), 820, line, 28, { color: enchant === null ? FADED : INK, maxWidth: 252 });
      }
    }
    writeMargins(ctx, items.length === 0 ? m.rpg_book_enchant_empty({}, { locale }) : null, hidden, locale);
    if (scene) writeScene(ctx, scene, locale);
  });
}

// ─────────────────────────────────────────────────────────────
// Salle de guilde
// ─────────────────────────────────────────────────────────────

const BANNERS = 4;
/** Étendard d'une guilde : tiré de son identifiant, il ne change donc ni au renommage ni d'un écran à l'autre. */
export function bannerOf(rpgGuildId: string): string {
  let sum = 0;
  for (const char of rpgGuildId) sum = (sum * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return `guild-banner-${sum % BANNERS}`;
}

/** Étendard au nom d'une équipe, pendu en `(x, y)`, avec son initiale sur l'écu. */
export async function drawBanner(ctx: SKRSContext2D, { id, name }: { id: string; name: string }, x: number, y: number, scale: number): Promise<void> {
  await drawSprite(ctx, bannerOf(id), x, y, { scale });
  const initial = [...plainText(name).toUpperCase()].find((letter) => /\p{L}|\p{N}/u.test(letter) && canLetter(letter));
  if (initial) writeTitle(ctx, initial, x, y + 151 * scale, 9.6 * scale, { align: 'center', color: RED });
  else await drawIcon(ctx, 'sword', x, y + 122 * scale, 1.6 * scale);
}

export type Companion = { look: HeroLook; level: number };
export type GuildPageInput = {
  id: string;
  name: string;
  description: string | null;
  level: number;
  xp: Gauge;
  members: Gauge;
  /** Absent quand le village est fermé. */
  buildings?: number;
  /** Réservé aux membres. */
  treasury?: number;
  companions: Companion[];
};

/** Compagnons alignés au bas de la page. */
export const COMPANIONS_ON_PAGE = 5;

export function renderGuildPage(guild: GuildPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('guild', async (ctx) => {
    writeHeader(ctx, guild.name, levelText(guild.level, locale));
    await drawBanner(ctx, guild, 319, 184, 0.98);
    if (guild.description) writeParagraph(ctx, guild.description, 112, 578, 32, { maxWidth: 420, step: 38, maxLines: 4 });

    await drawIcon(ctx, 'star', 672, 192, 1);
    drawGauge(ctx, 710, 174, 370, 36, guild.xp, BLUE, { label: count(guild.xp) });
    const facts = [
      { sprite: 'item-axe', text: m.rpg_book_members({ count: guild.members.current, max: guild.members.max }, { locale }) },
      ...(guild.buildings === undefined ? [] : [{ sprite: 'item-hammer', text: m.rpg_book_buildings({ count: guild.buildings }, { locale }) }]),
      ...(guild.treasury === undefined ? [] : [{ sprite: 'item-pouch', text: m.rpg_book_treasury({ amount: gaugeNumber(guild.treasury) }, { locale }) }]),
    ];
    for (const [i, { sprite, text }] of facts.entries()) {
      const y = 286 + i * 80;
      await drawSprite(ctx, sprite, 672, y + 16, { scale: 0.44 });
      writeHand(ctx, text, 718, y, 40, { maxWidth: 362 });
    }

    const companions = guild.companions.slice(0, COMPANIONS_ON_PAGE);
    writeHand(ctx, m.rpg_book_companions({}, { locale }), 865, 544, 34, { align: 'center', color: RED, maxWidth: 410 });
    for (const [i, { look, level }] of companions.entries()) {
      const x = 865 + (i - (companions.length - 1) / 2) * 84;
      await drawHead(ctx, heroFigure(look, 'fight'), x, 602, 34);
      drawRing(ctx, x, 602, 35);
      writeHand(ctx, String(level), x, 672, 30, { align: 'center', color: BROWN });
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Tableau de chasse
// ─────────────────────────────────────────────────────────────

export type BossPoster = { artwork: RpgArtwork; name: string; level: number; state: 'ready' | 'resting' | 'locked'; kills: number };

export function renderBossPage(posters: BossPoster[], energy: number, locale: BotLocale): Promise<Buffer | null> {
  return page('hunt', async (ctx) => {
    writeHeader(ctx, m.rpg_book_bosses({}, { locale }), m.rpg_book_energy({ energy }, { locale }));
    for (const [i, { artwork, name, level, state, kills }] of posters.slice(0, 6).entries()) {
      const x = i < 3 ? 96 : 644;
      const y = 172 + (i % 3) * 177;
      await drawHead(ctx, artwork, x + 84, y + 82, 59, { alpha: state === 'ready' ? 1 : 0.5 });
      drawRing(ctx, x + 84, y + 82, 61);
      if (state === 'locked') await drawIcon(ctx, 'lock', x + 130, y + 124, 0.9);
      writeTitle(ctx, name, x + 160, y + 54, 4.6, { color: state === 'ready' ? RED : INK, maxWidth: 262 });
      const status = {
        ready: m.rpg_book_boss_ready({}, { locale }),
        resting: m.rpg_book_boss_resting({}, { locale }),
        locked: m.rpg_book_boss_locked({ level }, { locale }),
      }[state];
      writeHand(ctx, status, x + 160, y + 100, 33, { color: state === 'ready' ? DONE : BROWN, maxWidth: 262 });
      // Le niveau d'un boss verrouillé vient d'être dit.
      const past = [state === 'locked' ? '' : levelText(level, locale), kills > 0 ? m.rpg_book_boss_wins({ count: kills }, { locale }) : ''].filter(Boolean).join('  ·  ');
      writeHand(ctx, past, x + 160, y + 136, 28, { color: BROWN, maxWidth: 262 });
    }
  });
}
