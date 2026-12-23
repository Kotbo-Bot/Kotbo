/** Les dessins des attaques spéciales : un par compétence de classe ou d'arbre. */
import type { SKRSContext2D } from '@napi-rs/canvas';
import type { SkillNode } from '../rpgSkillTree.js';
import { drawSprite, PAGE } from './art.js';
import type { Gesture, HeroClass } from './creatures.js';

/** `under` : derrière l'adversaire. `back` : derrière le héros. `over` : devant tout le monde. */
export type SkillLayer = 'under' | 'back' | 'over';

/** Calques imprimés pour chaque attaque, sous le nom `skill-<attaque>-<calque>`. */
export const SKILL_LAYERS: Readonly<Record<string, readonly SkillLayer[]>> = {
  brutal_strike: ['back', 'over'],
  war_cry: ['back', 'over'],
  war_rampage: ['back', 'over'],
  war_second_wind: ['back', 'over'],
  precise_shot: ['over'],
  evasion: ['back', 'over'],
  rng_piercing_volley: ['under', 'over'],
  rng_shadow_strike: ['under', 'over'],
  fireball: ['over'],
  life_drain: ['under', 'over'],
  mag_meteor: ['over'],
  mag_hemorrhage: ['under', 'over'],
  shot: ['over'],
  bolt: ['over'],
  'guard-warrior': ['over'],
  'guard-ranger': ['over'],
  'guard-mage': ['back', 'over'],
  potion: ['back', 'over'],
};

/** Coup ordinaire de chaque classe. L'épée du guerrier a sa propre traînée. */
const PLAIN_BLOWS: Partial<Record<HeroClass, string>> = { ranger: 'shot', mage: 'bolt' };
export const plainBlow = (heroClass: HeroClass): string | null => PLAIN_BLOWS[heroClass] ?? null;

/** Effet d'un geste. Chaque classe pare à sa manière ; une potion se boit pareil partout. */
export const gestureArt = (gesture: Gesture, heroClass: HeroClass): string => (gesture === 'guard' ? `guard-${heroClass}` : gesture);

/** Une compétence ajoutée au jeu avant d'avoir son dessin se joue avec l'impact ordinaire. */
export const hasSkillArt = (skillId: string | null | undefined): skillId is string => skillId != null && Object.hasOwn(SKILL_LAYERS, skillId);

/** Caractéristique renforcée par un nœud de l'arbre, et son icône. La première trouvée l'emporte. */
const BONUS_ART: readonly (readonly [RegExp, string])[] = [
  [/^crit/, 'icon-skull'],
  [/^(attack|armorPiercing)/, 'icon-sword'],
  [/^lifesteal/, 'skill-life_drain'],
  [/^maxHealth/, 'icon-heart'],
  [/^speed/, 'icon-boot'],
  [/^(defense|damageReduction|thorns)/, 'icon-shield'],
];

/** Dessin d'un nœud de l'arbre : l'attaque qu'il accorde, sinon ce qu'il renforce. */
export function nodeArt({ grantsSkill, bonus }: Pick<SkillNode, 'grantsSkill' | 'bonus'>): string {
  if (hasSkillArt(grantsSkill?.id)) return `skill-${grantsSkill.id}`;
  const [first = ''] = Object.keys(bonus ?? {});
  return BONUS_ART.find(([pattern]) => pattern.test(first))?.[1] ?? 'icon-star';
}

/** `mirrored` : l'attaque part de la droite. */
export async function drawSkill(ctx: SKRSContext2D, skillId: string | null, layer: SkillLayer, mirrored = false): Promise<void> {
  if (!hasSkillArt(skillId) || !SKILL_LAYERS[skillId]?.includes(layer)) return;
  await drawSprite(ctx, `skill-${skillId}-${layer}`, mirrored ? DUEL_AXIS * 2 : 0, 0, { mirrored });
}

/** Milieu des deux adversaires : l'axe autour duquel une attaque se retourne. */
const DUEL_AXIS = PAGE.width / 2 - 9;
