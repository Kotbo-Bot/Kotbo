/** Ce que toutes les pages du livre ont en commun : leur fabrication, et leurs petits textes. */
import type { SKRSContext2D } from '@napi-rs/canvas';
import * as m from '../../../../lib/paraglide/messages.js';
import { encodeCanvas } from '../../../../utils/canvasEncode.js';
import type { BotLocale } from '../../../../utils/i18n.js';
import { logger } from '../../../../utils/logger.js';
import { gaugeNumber } from '../rpgIcons.js';
import { type Gauge, openPage, type PageName } from './art.js';
import { legibleName } from './lettering.js';

const WEBP_QUALITY = 84;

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
    await draw(ctx);
    return await encodeCanvas(canvas, 'webp', WEBP_QUALITY);
  } catch (err) {
    logger.warn('RpgGrimoire', `Page « ${name} » non dessinée :`, err);
    return null;
  }
}

export const levelText = (level: number, locale: BotLocale): string => m.y1_card_level({ level }, { locale });
export const heroName = (name: string, locale: BotLocale): string => legibleName(name, m.rpg_book_hero({}, { locale }));
export const count = ({ current, max }: Gauge): string => `${gaugeNumber(current)} / ${gaugeNumber(max)}`;
export const lifeColor = ({ current, max }: Gauge): string => (current > max / 2 ? GREEN : current > max / 4 ? AMBER : CRIMSON);
