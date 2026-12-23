/** Ce que toutes les pages du livre ont en commun : leur fabrication, et leurs petits textes. */
import type { SKRSContext2D } from '@napi-rs/canvas';
import * as m from '../../../../lib/paraglide/messages.js';
import { encodeCanvas } from '../../../../utils/canvasEncode.js';
import type { BotLocale } from '../../../../utils/i18n.js';
import { logger } from '../../../../utils/logger.js';
import { gaugeNumber } from '../rpgIcons.js';
import { BROWN, drawSprite, type Gauge, openPage, type PageName, RED, writeHand, writeTitle } from './art.js';
import { legibleName } from './lettering.js';
import { MARGIN_CORNER, marginVisitor } from './margins.js';

/**
 * Une page est opaque : le JPEG lui suffit. Il pèse une centaine de Ko de plus que le WebP, mais
 * s'encode bien plus vite, et cet encodage faisait l'essentiel de l'attente à chaque tour.
 */
const JPEG_QUALITY = 88;
export const GRIMOIRE_FILENAME = 'grimoire.jpg';

export const GREEN = '#6f9a4a';
export const AMBER = '#d08a34';
export const CRIMSON = '#c2453a';
export const BLUE = '#4d78ad';

/** Encre de chaque rareté, assez foncée pour se lire sur le papier. */
export const RARITY_INK: Record<string, string> = {
  COMMON: '#5a4a3a',
  UNCOMMON: '#3f6d33',
  RARE: '#2a5590',
  EPIC: '#7a3a90',
  LEGENDARY: '#a05f0c',
};

/** Dessine une page, et rend `null` si quoi que ce soit échoue. */
export async function page(name: PageName, draw: (ctx: SKRSContext2D) => Promise<void>): Promise<Buffer | null> {
  try {
    const { canvas, ctx } = await openPage(name);
    // Avant le reste : un texte trop long passe devant le visiteur, jamais dessous.
    const visitor = marginVisitor(name, Math.random());
    if (visitor) await drawSprite(ctx, visitor, ...MARGIN_CORNER, { scale: 0.64 });
    await draw(ctx);
    return await encodeCanvas(canvas, 'jpeg', JPEG_QUALITY);
  } catch (err) {
    logger.warn('RpgGrimoire', `Page « ${name} » non dessinée :`, err);
    return null;
  }
}

/** En-tête commun : le titre à gauche du pli, le compte à droite. */
export function writeHeader(ctx: SKRSContext2D, title: string, side: string): void {
  writeTitle(ctx, title, 320, 128, 7, { align: 'center', color: RED, maxWidth: 430 });
  writeHand(ctx, side, 864, 128, 44, { align: 'center', color: BROWN, maxWidth: 430 });
}

export const levelText = (level: number, locale: BotLocale): string => m.y1_card_level({ level }, { locale });
export const heroName = (name: string, locale: BotLocale): string => legibleName(name, m.rpg_book_hero({}, { locale }));
export const count = ({ current, max }: Gauge): string => `${gaugeNumber(current)} / ${gaugeNumber(max)}`;
export const lifeColor = ({ current, max }: Gauge): string => (current > max / 2 ? GREEN : current > max / 4 ? AMBER : CRIMSON);
