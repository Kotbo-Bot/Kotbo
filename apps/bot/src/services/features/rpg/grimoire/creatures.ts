/** Quels dessins du livre représentent quel héros, et dans quel décor vit quelle créature. */
import type { RpgArtwork } from '@kotbo/shared';
import { type HeroStyle, styled } from './finery.js';

export type HeroClass = 'warrior' | 'ranger' | 'mage';

const HEROES: Record<string, HeroClass> = { WARRIOR: 'warrior', RANGER: 'ranger', MAGE: 'mage' };

/** Un personnage sans classe porte l'armure du guerrier. */
export function heroClass(classId: string | null | undefined): HeroClass {
  return HEROES[classId ?? ''] ?? 'warrior';
}

/** Ce qui habille le héros : sa classe, et la rareté de ce qu'il porte. */
export type HeroLook = { classId: string | null; weapon: string | null; armor: string | null; /** Choix du joueur ; absent, la tenue d'origine. */ style?: HeroStyle };

/** Trois tenues : la modeste, l'habituelle et la légendaire. */
const TIERS: Record<string, 1 | 2 | 3> = { RARE: 2, EPIC: 2, LEGENDARY: 3 };
const tierOf = (rarity: string | null): 1 | 2 | 3 => TIERS[rarity ?? ''] ?? 1;

const figureOf = ({ classId, weapon, armor, style }: HeroLook, pose: string): string =>
  styled(`${heroClass(classId)}-${pose}-${tierOf(armor)}${tierOf(weapon)}`, style);

export const heroFigure = (look: HeroLook, pose: 'fight' | 'stand'): string => figureOf(look, pose);

/** Attaques spéciales où le héros quitte sa garde. Chacune n'est dessinée que pour la classe qui l'apprend. */
export const ATTACK_POSES: Readonly<Record<HeroClass, readonly string[]>> = {
  warrior: ['brutal_strike', 'war_cry', 'war_rampage', 'war_second_wind'],
  ranger: ['precise_shot', 'evasion', 'rng_piercing_volley', 'rng_shadow_strike'],
  mage: ['fireball', 'life_drain', 'mag_meteor', 'mag_hemorrhage'],
};

/** Gestes que les trois classes savent faire, chacune à sa façon. */
export const GESTURES = ['guard', 'potion'] as const;
export type Gesture = (typeof GESTURES)[number];

/**
 * Le héros pendant son action : attaque spéciale, défense ou potion. Sans pose pour elle, il reste
 * en garde, ou met un genou à terre s'il est à bout (`hurt`).
 */
export function actionFigure(look: HeroLook, action: string | null, hurt = false): string {
  const poses: readonly string[] = [...GESTURES, ...ATTACK_POSES[heroClass(look.classId)]];
  return figureOf(look, action !== null && poses.includes(action) ? action : hurt ? 'hurt' : 'fight');
}

export type FightScene = 'fight' | `fight-${'forest' | 'cave' | 'swamp' | 'graveyard' | 'volcano' | 'snow' | 'hall'}`;

/** Ce qui n'est pas cité se bat devant le château. */
const HABITATS: readonly (readonly [FightScene, readonly RpgArtwork[]])[] = [
  ['fight-forest', ['goblin', 'goblin-king', 'boar', 'wolf', 'bear', 'wasp', 'mushroom', 'sylvan', 'sylvan-queen', 'bandit', 'scarecrow', 'werewolf']],
  ['fight-cave', ['rat', 'bat', 'spider', 'spider-queen', 'golem', 'minotaur', 'weaver', 'medusa', 'mimic', 'cyclops', 'scorpion']],
  ['fight-swamp', ['slime', 'troll', 'basilisk', 'hydra', 'leviathan', 'water-spirit', 'kraken', 'witch']],
  ['fight-graveyard', ['raven', 'skeleton', 'ghoul', 'ghost', 'necromancer', 'reaper', 'lich-king', 'vampire', 'banshee', 'mummy']],
  ['fight-volcano', ['dragon', 'phoenix', 'fire-spirit', 'demon', 'wyvern', 'cerberus']],
  ['fight-snow', ['frost', 'harpy', 'yeti']],
];

export const fightScene = (figure: RpgArtwork): FightScene =>
  HABITATS.find(([, figures]) => figures.includes(figure))?.[0] ?? 'fight';
