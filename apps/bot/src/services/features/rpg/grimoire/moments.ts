/** Les grands moments du livre : niveau gagné, butin de valeur, premier vainqueur et raid. */
import type { RpgArtwork } from '@kotbo/shared';
import type { SKRSContext2D } from '@napi-rs/canvas';
import * as m from '../../../../lib/paraglide/messages.js';
import type { BotLocale } from '../../../../utils/i18n.js';
import { BROWN, drawGauge, drawSprite, type Gauge, INK, paintNumber, RED, writeHand, writeName, writeTitle } from './art.js';
import { heroFigure, type HeroLook } from './creatures.js';
import { enraged } from './finery.js';
import { drawRage, isEnraged } from './pages.js';
import { count, CRIMSON, heroName, page, RARITY_INK } from './frame.js';

export function renderLevelPage(input: { name: string; look: HeroLook; level: number }, locale: BotLocale): Promise<Buffer | null> {
  return page('level', async (ctx) => {
    await drawSprite(ctx, heroFigure(input.look, 'stand'), 324, 524, { scale: 0.62 });
    writeTitle(ctx, heroName(input.name, locale), 324, 690, 6.4, { align: 'center', maxWidth: 420 });
    writeTitle(ctx, m.rpg_book_level_up({}, { locale }), 862, 276, 7, { align: 'center', color: RED, maxWidth: 420 });
    writeTitle(ctx, String(input.level), 862, 500, 22, { align: 'center', color: RARITY_INK.LEGENDARY, maxWidth: 400 });
  });
}

/** `figure` : un objet ou un poisson. `chest` : posé au-dessus d'un coffre ouvert. */
export type TrophyInput = { heading: string; figure: string; name: string; rarity: string; note?: string; chest?: boolean };

export function renderTrophyPage({ heading, figure, name, rarity, note, chest = false }: TrophyInput): Promise<Buffer | null> {
  return page('loot', async (ctx) => {
    if (chest) await drawSprite(ctx, 'chest', 324, 700, { scale: 0.86 });
    // Un poisson est ancré par son milieu, un objet par sa base.
    await drawSprite(ctx, figure, 324, figure.startsWith('fish-') ? 330 : 402, { scale: figure.startsWith('fish-') ? 1.05 : 1.15 });
    const color = RARITY_INK[rarity] ?? INK;
    writeTitle(ctx, heading, 862, 128, 6.4, { align: 'center', color: RED, maxWidth: 430 });
    writeName(ctx, name, 862, 416, 7, { align: 'center', color, maxWidth: 430, halo: 16 });
    // Sans coffre, la place est libre sous le soleil.
    if (note) writeHand(ctx, note, chest ? 862 : 324, chest ? 690 : 640, 44, { align: 'center', color: BROWN, maxWidth: 430 });
  });
}

/** Tampon rouge posé de travers sur l'affiche. */
function stamp(ctx: SKRSContext2D, text: string): void {
  ctx.save();
  // Bas sur l'affiche : la tête de la créature reste visible.
  ctx.translate(0, 78);
  ctx.rotate(-0.2);
  const width = writeTitle(ctx, text, 0, 26, 11, { align: 'center', color: RED, maxWidth: 320, halo: 16 });
  ctx.strokeStyle = RED;
  ctx.lineWidth = 7;
  ctx.strokeRect(-width / 2 - 26, -78, width + 52, 128);
  ctx.restore();
}

export type WantedInput = { creature: { name: string; artwork: RpgArtwork }; hero: { name: string; look: HeroLook } };

/** Le premier joueur du serveur à abattre un boss décroche son affiche. */
export function renderWantedPage({ creature, hero }: WantedInput, locale: BotLocale): Promise<Buffer | null> {
  return page('wanted', async (ctx) => {
    ctx.save();
    ctx.translate(324, 400);
    ctx.rotate(-0.025);
    writeTitle(ctx, m.rpg_book_wanted({}, { locale }), 0, -204, 5.6, { align: 'center', maxWidth: 350 });
    await drawSprite(ctx, creature.artwork, 0, 150, { scale: 0.64 });
    writeTitle(ctx, creature.name, 0, 226, 5.4, { align: 'center', color: RED, maxWidth: 350 });
    stamp(ctx, m.rpg_book_slain({}, { locale }));
    ctx.restore();

    writeTitle(ctx, m.rpg_book_first({}, { locale }), 862, 128, 6.4, { align: 'center', color: RED, maxWidth: 430 });
    await drawSprite(ctx, heroFigure(hero.look, 'stand'), 862, 590, { scale: 0.86 });
    writeTitle(ctx, heroName(hero.name, locale), 862, 690, 6.4, { align: 'center', maxWidth: 430 });
  });
}

const RAID_BOSS_FEET = { x: 700, y: 618 };

export type RaidPageInput = {
  boss: { name: string; artwork: RpgArtwork };
  look: HeroLook;
  /** Réserve du boss pour l'équipe du joueur. `null` tant qu'elle n'a pas frappé. */
  team: { name: string; hp: Gauge } | null;
  /** Assaut qui vient d'être livré. */
  dealt?: number;
  slain?: boolean;
  assaultsLeft: number;
};

export function renderRaidPage({ boss, look, team, dealt = 0, slain = false, assaultsLeft }: RaidPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('raid', async (ctx) => {
    const raging = team !== null && !slain && isEnraged({ isBoss: true, hp: team.hp });
    if (raging) await drawRage(ctx, RAID_BOSS_FEET);
    await drawSprite(ctx, raging ? enraged(boss.artwork) : boss.artwork, RAID_BOSS_FEET.x, RAID_BOSS_FEET.y, { scale: 1.16, alpha: slain ? 0.35 : 1 });
    await drawSprite(ctx, heroFigure(look, 'fight'), 236, 618, { scale: 0.62 });

    writeTitle(ctx, boss.name, 320, 128, 7, { align: 'center', color: RED, maxWidth: 440 });
    if (team) {
      writeTitle(ctx, team.name, 864, 94, 4.4, { align: 'center', maxWidth: 440 });
      drawGauge(ctx, 646, 108, 436, 40, team.hp, CRIMSON, { label: count(team.hp) });
    }
    if (dealt > 0) paintNumber(ctx, String(dealt), 440, 330, String(dealt).length > 4 ? 12 : 16);

    const left = dealt > 0 ? m.rpg_book_dealt({ dmg: dealt }, { locale }) : '';
    const right = slain ? m.rpg_book_victory({}, { locale }) : m.rpg_book_assaults({ left: assaultsLeft }, { locale });
    writeHand(ctx, left, 320, 696, 42, { align: 'center', maxWidth: 440 });
    writeHand(ctx, right, 858, 696, 42, { align: 'center', maxWidth: 440 });
  });
}
