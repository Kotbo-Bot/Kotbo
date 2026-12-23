/** Apparence du héros : ce que le joueur choisit de porter dans le livre. Aucun effet en jeu. */
import prisma from '../../../utils/db.js';
import { CAPE_COLORS, CRESTS, HEADGEAR, type HeroStyle, parseStyle } from './grimoire/finery.js';

export type AppearancePart = keyof HeroStyle;

/** Choix possibles pour chaque partie de la tenue. */
export const APPEARANCE_CHOICES = { cape: CAPE_COLORS, crest: CRESTS, headgear: HEADGEAR } as const satisfies Record<AppearancePart, readonly string[]>;
export const APPEARANCE_PARTS = Object.keys(APPEARANCE_CHOICES) as AppearancePart[];

const COLUMNS = { cape: 'heroCape', crest: 'heroCrest', headgear: 'heroHeadgear' } as const satisfies Record<AppearancePart, string>;

export const asAppearancePart = (raw: string | undefined): AppearancePart | null => APPEARANCE_PARTS.find((part) => part === raw) ?? null;

/** Enregistre un choix. Une valeur inconnue rend la tenue d'origine. */
export async function setAppearance(profileId: string, part: AppearancePart, value: string): Promise<void> {
  await prisma.rpgProfile.update({ where: { id: profileId }, data: { [COLUMNS[part]]: parseStyle({ [part]: value })[part] } });
}
