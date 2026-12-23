/** L'arbre de compétences, la galerie des guildes, le front de guerre, la porte, le comptoir et la vitrine d'un objet. */
import type { RpgArtwork } from '@kotbo/shared';
import type { SKRSContext2D } from '@napi-rs/canvas';
import * as m from '../../../../lib/paraglide/messages.js';
import type { BotLocale } from '../../../../utils/i18n.js';
import { gaugeNumber } from '../rpgIcons.js';
import { BROWN, drawHead, drawIcon, drawLabel, drawRing, drawSprite, INK, RED, writeHand, writeParagraph, writeTitle } from './art.js';
import { heroFigure, type HeroLook } from './creatures.js';
import { levelText, page, RARITY_INK, writeHeader } from './frame.js';
import { drawBanner, drawGem, type GemTone } from './halls.js';
import { DONE, FADED } from './workshops.js';

// ─────────────────────────────────────────────────────────────
// Arbre de compétences
// ─────────────────────────────────────────────────────────────

/** `ready` : un rang peut être acheté tout de suite. `locked` : aucun rang, et rien à acheter. */
export type TalentNode = { art: string; name: string; tier: number; rank: number; maxRank: number; state: 'maxed' | 'started' | 'ready' | 'locked' };
export type TalentsPageInput = { title: string; look: HeroLook; points: number; branches: { name: string; nodes: TalentNode[] }[]; lockedAtLevel?: number };

/** Troncs de la page vierge. Le palier 1 est au pied, le palier 4 à la cime. */
const TRUNKS = [205, 433, 751];
const nodeY = (tier: number): number => 604 - (Math.min(Math.max(tier, 1), 4) - 1) * 118;
const TOPAZ: GemTone = ['#dca63a', '#fff0b0'];

async function drawTalent(ctx: SKRSContext2D, node: TalentNode, x: number): Promise<void> {
  const y = nodeY(node.tier);
  const dimmed = node.state === 'locked';
  ctx.save();
  ctx.fillStyle = dimmed ? '#cdbb94' : node.state === 'maxed' ? '#fff3c8' : '#f3e4bc';
  ctx.beginPath();
  ctx.arc(x, y, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  await drawSprite(ctx, node.art, x, y, { scale: node.art.startsWith('skill-') ? 0.68 : 1.25, alpha: dimmed ? 0.45 : 1 });
  drawRing(ctx, x, y, 39);
  if (dimmed) await drawIcon(ctx, 'lock', x + 30, y - 24, 0.7);
  for (let i = 0; i < node.maxRank; i++) drawGem(ctx, x + (i - (node.maxRank - 1) / 2) * 20, y + 39, i < node.rank, TOPAZ);
  drawLabel(ctx, x, y + 51, 200, 30);
  writeHand(ctx, node.name, x, y + 74, 25, { align: 'center', color: dimmed ? BROWN : node.state === 'ready' ? DONE : INK, maxWidth: 188 });
}

export function renderTalentsPage({ title, look, points, branches, lockedAtLevel }: TalentsPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('talents', async (ctx) => {
    writeHeader(ctx, title, lockedAtLevel === undefined ? m.rpg_book_points_left({ count: points }, { locale }) : m.rpg_book_talent_locked({ level: lockedAtLevel }, { locale }));
    await drawSprite(ctx, heroFigure(look, 'stand'), 985, 606, { scale: 0.58 });
    for (const [i, x] of TRUNKS.entries()) {
      const branch = branches[i];
      if (!branch) {
        await drawIcon(ctx, 'lock', x, 420, 1.6);
        continue;
      }
      writeTitle(ctx, branch.name, x, 190, 4.2, { align: 'center', color: RED, maxWidth: 200, halo: 10 });
      for (const node of branch.nodes) await drawTalent(ctx, node, x);
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Annuaire des guildes
// ─────────────────────────────────────────────────────────────

export type GuildFlag = { id: string; name: string; level: number; memberCount: number; capacity: number; isMine: boolean };

const FLAGS_ON_PAGE = 8;

export function renderHeraldsPage(title: string, guilds: GuildFlag[], locale: BotLocale): Promise<Buffer | null> {
  return page('heralds', async (ctx) => {
    const shown = guilds.slice(0, FLAGS_ON_PAGE);
    writeHeader(ctx, title, shown.length < guilds.length ? `${shown.length} / ${guilds.length}` : String(guilds.length));
    for (const [i, guild] of shown.entries()) {
      // Deux par deux sur chaque page : on lit la page de gauche, puis celle de droite.
      const x = (i < 4 ? 96 : 642) + (i % 2 ? 334 : 112);
      const y = 164 + (Math.floor(i / 2) % 2) * 266;
      await drawBanner(ctx, guild, x, y, 0.68);
      writeTitle(ctx, guild.name, x, y + 220, 3.8, { align: 'center', color: guild.isMine ? RED : INK, maxWidth: 184 });
      writeHand(ctx, m.rpg_book_guild_line({ level: guild.level, members: guild.memberCount, max: guild.capacity }, { locale }), x, y + 250, 25, { align: 'center', color: BROWN, maxWidth: 184 });
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Front de guerre
// ─────────────────────────────────────────────────────────────

export type WarSide = { key: string; name: string; points: number; level?: number };
export type WarPageInput = {
  title: string;
  /** Période observée. */
  side: string;
  standings: WarSide[];
  /** Équipe du joueur. `null` s'il n'en a pas. */
  own: { key: string; name: string; rank: number | null } | null;
};

const SIDES_ON_PAGE = 6;

/** Camps montrés : la tête du classement, et toujours celui du joueur. */
export function sidesOnPage<T extends { key: string }>(standings: T[], ownKey: string | null): { side: T; rank: number }[] {
  const ranked = standings.map((side, i) => ({ side, rank: i + 1 }));
  const shown = ranked.slice(0, SIDES_ON_PAGE);
  const own = ranked.find(({ side }) => side.key === ownKey);
  return !own || shown.includes(own) ? shown : [...shown.slice(0, -1), own];
}

const scoreOf = ({ level, points }: WarSide, locale: BotLocale): string =>
  level === undefined ? m.rpg_book_war_points({ points: gaugeNumber(points) }, { locale }) : levelText(level, locale);

export function renderWarPage({ title, side, standings, own }: WarPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('war', async (ctx) => {
    writeHeader(ctx, title, side);
    for (const [i, entry] of sidesOnPage(standings, own?.key ?? null).entries()) {
      const y = 160 + i * 89;
      const mine = entry.side.key === own?.key;
      writeTitle(ctx, String(entry.rank), 134, y + 56, 5.4, { align: 'center', color: entry.rank === 1 ? RARITY_INK.LEGENDARY : BROWN, maxWidth: 48 });
      await drawBanner(ctx, { id: entry.side.key, name: entry.side.name }, 200, y + 6, 0.26);
      writeTitle(ctx, entry.side.name, 246, y + 38, 4, { color: mine ? RED : INK, maxWidth: 280 });
      writeHand(ctx, scoreOf(entry.side, locale), 246, y + 67, 27, { color: BROWN, maxWidth: 280 });
    }
    if (standings.length === 0) writeHand(ctx, m.rpg_book_war_empty({}, { locale }), 319, 388, 34, { align: 'center', color: BROWN, maxWidth: 420 });

    if (!own) {
      writeHand(ctx, m.rpg_book_war_none({}, { locale }), 865, 616, 36, { align: 'center', color: BROWN, maxWidth: 410 });
      return;
    }
    await drawBanner(ctx, { id: own.key, name: own.name }, 865, 214, 0.86);
    writeTitle(ctx, own.name, 865, 572, 5.4, { align: 'center', color: RED, maxWidth: 410 });
    if (own.rank !== null) writeHand(ctx, m.rpg_book_war_rank({ rank: own.rank }, { locale }), 865, 622, 38, { align: 'center', maxWidth: 410 });
    const [leader] = standings;
    const score = standings.find(({ key }) => key === own.key);
    // Un niveau de guilde n'est pas un score : l'écart ne se compte qu'en points.
    if (leader && score && score.level === undefined) {
      const gap = leader.points - score.points;
      writeHand(ctx, gap > 0 ? m.rpg_book_war_gap({ points: gaugeNumber(gap) }, { locale }) : m.rpg_book_war_lead({}, { locale }), 865, 670, 32, { align: 'center', color: BROWN, maxWidth: 410 });
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Départ et virement
// ─────────────────────────────────────────────────────────────

export function renderGatePage(look: HeroLook, locale: BotLocale): Promise<Buffer | null> {
  return page('gate', async (ctx) => {
    writeTitle(ctx, m.rpg_book_leave_title({}, { locale }), 865, 150, 8, { align: 'center', color: RED, maxWidth: 430 });
    await drawSprite(ctx, heroFigure(look, 'stand'), 865, 620, { scale: 1.02, mirrored: true });
    writeHand(ctx, m.rpg_book_leave_note({}, { locale }), 865, 692, 42, { align: 'center', color: BROWN, maxWidth: 420 });
  });
}

export function renderCounterPage(title: string, balance: string, locale: BotLocale): Promise<Buffer | null> {
  return page('counter', async (ctx) => {
    writeTitle(ctx, title, 320, 128, 7, { align: 'center', color: RED, maxWidth: 430 });
    await drawSprite(ctx, 'item-pouch', 865, 470, { scale: 2.5 });
    writeTitle(ctx, balance, 865, 586, 7, { align: 'center', maxWidth: 420 });
    writeHand(ctx, m.rpg_book_pay_note({}, { locale }), 865, 660, 40, { align: 'center', color: BROWN, maxWidth: 420 });
  });
}

// ─────────────────────────────────────────────────────────────
// Fiche d'un objet du catalogue
// ─────────────────────────────────────────────────────────────

/** Une ligne de la fiche : `head` montre le portrait d'une créature, `sprite` un objet ou une icône. */
export type RelicRow = { head?: RpgArtwork; sprite?: string; text: string; side?: string; done?: boolean };
export type RelicSection = { title: string; rows: RelicRow[] };
export type RelicPageInput = { heading: string; figure: string; name: string; rarity: string; level: number; owned: number; description: string | null; sections: RelicSection[] };

const ROWS_IN_SECTION = 3;
const SECTIONS_ON_PAGE = 2;

/** Lignes montrées dans une rubrique, et combien restent dans le texte. */
export function rowsOnPage<T>(rows: T[], room = ROWS_IN_SECTION): { shown: T[]; hidden: number } {
  return { shown: rows.slice(0, room), hidden: Math.max(0, rows.length - room) };
}

export function renderRelicPage(input: RelicPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('relic', async (ctx) => {
    writeTitle(ctx, input.heading, 320, 128, 7, { align: 'center', color: RED, maxWidth: 430 });
    await drawSprite(ctx, input.figure, 319, 438, { scale: 1.75 });
    writeTitle(ctx, input.name, 319, 562, 5.8, { align: 'center', color: RARITY_INK[input.rarity] ?? INK, maxWidth: 430 });
    const facts = [input.level > 0 ? levelText(input.level, locale) : '', m.rpg_book_owned({ count: input.owned }, { locale })].filter(Boolean).join('  ·  ');
    writeHand(ctx, facts, 319, 604, 32, { align: 'center', color: BROWN, maxWidth: 420 });
    if (input.description) writeParagraph(ctx, input.description, 112, 646, 28, { maxWidth: 420, step: 33, maxLines: 2 });

    const sections = input.sections.filter(({ rows }) => rows.length > 0).slice(0, SECTIONS_ON_PAGE);
    // Seule sur la page, une rubrique prend toute la place.
    const room = sections.length === 1 ? ROWS_IN_SECTION * 2 + 1 : ROWS_IN_SECTION;
    for (const [i, section] of sections.entries()) {
      const top = 128 + i * 296;
      const { shown, hidden } = rowsOnPage(section.rows, room);
      writeTitle(ctx, section.title, 865, top, 5.6, { align: 'center', color: RED, maxWidth: 420 });
      for (const [j, row] of shown.entries()) {
        const y = top + 52 + j * 72;
        if (row.head) {
          await drawHead(ctx, row.head, 678, y, 28);
          drawRing(ctx, 678, y, 29);
        } else if (row.sprite) await drawSprite(ctx, row.sprite, 678, row.sprite.startsWith('icon-') ? y : y + 30, { scale: row.sprite.startsWith('icon-') ? 1 : 0.52 });
        const width = row.side ? writeHand(ctx, row.side, 1084, y + 11, 30, { align: 'right', color: row.done ? DONE : BROWN, maxWidth: 130 }) + 14 : 0;
        writeHand(ctx, row.text, 720, y + 11, 33, { maxWidth: 364 - width });
      }
      if (hidden > 0) writeHand(ctx, `+ ${hidden}`, 1084, top, 30, { align: 'right', color: FADED });
    }
  });
}
