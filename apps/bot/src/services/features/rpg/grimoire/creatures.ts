/** Quels dessins du livre représentent quel héros, et dans quel décor vit quelle créature. */
import type { RpgArtwork } from '@kotbo/shared';

export type HeroClass = 'warrior' | 'ranger' | 'mage';

const HEROES: Record<string, HeroClass> = { WARRIOR: 'warrior', RANGER: 'ranger', MAGE: 'mage' };

/** Un personnage sans classe porte l'armure du guerrier. */
export function heroClass(classId: string | null | undefined): HeroClass {
  return HEROES[classId ?? ''] ?? 'warrior';
}

/** Ce qui habille le héros : sa classe, et la rareté de ce qu'il porte. */
export type HeroLook = { classId: string | null; weapon: string | null; armor: string | null };

/** Trois tenues : la modeste, l'habituelle et la légendaire. */
const TIERS: Record<string, 1 | 2 | 3> = { RARE: 2, EPIC: 2, LEGENDARY: 3 };
const tierOf = (rarity: string | null): 1 | 2 | 3 => TIERS[rarity ?? ''] ?? 1;

export const heroFigure = ({ classId, weapon, armor }: HeroLook, pose: 'fight' | 'stand'): string =>
  `${heroClass(classId)}-${pose}-${tierOf(armor)}${tierOf(weapon)}`;

/** Attaques spéciales où le héros quitte sa garde. Chacune n'est dessinée que pour la classe qui l'apprend. */
export const ATTACK_POSES: Readonly<Record<HeroClass, readonly string[]>> = {
  warrior: ['brutal_strike', 'war_cry', 'war_rampage', 'war_second_wind'],
  ranger: ['precise_shot', 'evasion', 'rng_piercing_volley', 'rng_shadow_strike'],
  mage: ['fireball', 'life_drain', 'mag_meteor', 'mag_hemorrhage'],
};

/** Gestes que les trois classes savent faire, chacune à sa façon. */
export const GESTURES = ['guard', 'potion'] as const;
export type Gesture = (typeof GESTURES)[number];

/** Le héros pendant son action : attaque spéciale, défense ou potion. Sans pose pour elle, il reste en garde. */
export function actionFigure(look: HeroLook, action: string | null): string {
  const hero = heroClass(look.classId);
  return action !== null && [...GESTURES, ...ATTACK_POSES[hero]].includes(action)
    ? `${hero}-${action}-${tierOf(look.armor)}${tierOf(look.weapon)}`
    : heroFigure(look, 'fight');
}

export type FightScene = 'fight' | `fight-${'forest' | 'cave' | 'swamp' | 'graveyard' | 'volcano' | 'snow' | 'hall'}`;

/** Ce qui n'est pas cité se bat devant le château. */
const HABITATS: readonly (readonly [FightScene, readonly RpgArtwork[]])[] = [
  ['fight-forest', ['goblin', 'goblin-king', 'boar', 'wolf', 'bear', 'wasp', 'mushroom', 'sylvan', 'sylvan-queen', 'bandit']],
  ['fight-cave', ['rat', 'bat', 'spider', 'spider-queen', 'golem', 'minotaur', 'weaver']],
  ['fight-swamp', ['slime', 'troll', 'basilisk', 'hydra', 'leviathan', 'water-spirit']],
  ['fight-graveyard', ['raven', 'skeleton', 'ghoul', 'ghost', 'necromancer', 'reaper']],
  ['fight-volcano', ['dragon', 'phoenix', 'fire-spirit', 'demon']],
  ['fight-snow', ['frost', 'harpy']],
];

export const fightScene = (figure: RpgArtwork): FightScene =>
  HABITATS.find(([, figures]) => figures.includes(figure))?.[0] ?? 'fight';
