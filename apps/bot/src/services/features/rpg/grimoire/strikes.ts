/** Ce que chaque créature inflige : une famille d'attaques par silhouette. */
import type { RpgArtwork } from '@kotbo/shared';

export type Strike =
  | 'claws' | 'bite' | 'blade' | 'fire' | 'web' | 'smash' | 'frost' | 'shadow' | 'venom' | 'spores' | 'sting' | 'water' | 'vines' | 'feathers';

/** Une créature ajoutée au jeu doit choisir la sienne : le type l'exige. */
export const STRIKES: Readonly<Record<RpgArtwork, Strike>> = {
  slime: 'venom',
  rat: 'bite',
  bat: 'bite',
  goblin: 'blade',
  'goblin-king': 'blade',
  boar: 'smash',
  wolf: 'bite',
  bear: 'claws',
  spider: 'web',
  'spider-queen': 'web',
  wasp: 'sting',
  raven: 'feathers',
  mushroom: 'spores',
  sylvan: 'vines',
  'sylvan-queen': 'vines',
  bandit: 'blade',
  'black-knight': 'blade',
  skeleton: 'blade',
  ghoul: 'claws',
  ghost: 'frost',
  necromancer: 'shadow',
  reaper: 'blade',
  harpy: 'feathers',
  troll: 'smash',
  minotaur: 'blade',
  chimera: 'bite',
  basilisk: 'venom',
  hydra: 'bite',
  leviathan: 'water',
  dragon: 'fire',
  phoenix: 'fire',
  golem: 'smash',
  'fire-spirit': 'fire',
  'water-spirit': 'water',
  frost: 'frost',
  demon: 'fire',
  'fallen-angel': 'blade',
  weaver: 'web',
  gatekeeper: 'shadow',
  shade: 'shadow',
};

export const strikeSprite = (artwork: RpgArtwork): string => `strike-${STRIKES[artwork]}`;
