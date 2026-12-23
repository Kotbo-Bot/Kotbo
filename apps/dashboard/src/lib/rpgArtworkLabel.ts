/** Libellés des dessins de créatures du RPG, et chemin de leurs aperçus. */
import type { RpgArtwork } from '@kotbo/shared';
import { m } from './i18n';

const LABELS: Record<RpgArtwork, () => string> = {
  slime: () => m.eco_artwork_slime(),
  rat: () => m.eco_artwork_rat(),
  bat: () => m.eco_artwork_bat(),
  goblin: () => m.eco_artwork_goblin(),
  'goblin-king': () => m.eco_artwork_goblin_king(),
  boar: () => m.eco_artwork_boar(),
  wolf: () => m.eco_artwork_wolf(),
  bear: () => m.eco_artwork_bear(),
  spider: () => m.eco_artwork_spider(),
  'spider-queen': () => m.eco_artwork_spider_queen(),
  wasp: () => m.eco_artwork_wasp(),
  raven: () => m.eco_artwork_raven(),
  mushroom: () => m.eco_artwork_mushroom(),
  sylvan: () => m.eco_artwork_sylvan(),
  'sylvan-queen': () => m.eco_artwork_sylvan_queen(),
  bandit: () => m.eco_artwork_bandit(),
  'black-knight': () => m.eco_artwork_black_knight(),
  skeleton: () => m.eco_artwork_skeleton(),
  ghoul: () => m.eco_artwork_ghoul(),
  ghost: () => m.eco_artwork_ghost(),
  necromancer: () => m.eco_artwork_necromancer(),
  reaper: () => m.eco_artwork_reaper(),
  harpy: () => m.eco_artwork_harpy(),
  troll: () => m.eco_artwork_troll(),
  minotaur: () => m.eco_artwork_minotaur(),
  chimera: () => m.eco_artwork_chimera(),
  basilisk: () => m.eco_artwork_basilisk(),
  hydra: () => m.eco_artwork_hydra(),
  leviathan: () => m.eco_artwork_leviathan(),
  dragon: () => m.eco_artwork_dragon(),
  phoenix: () => m.eco_artwork_phoenix(),
  golem: () => m.eco_artwork_golem(),
  'fire-spirit': () => m.eco_artwork_fire_spirit(),
  'water-spirit': () => m.eco_artwork_water_spirit(),
  frost: () => m.eco_artwork_frost(),
  demon: () => m.eco_artwork_demon(),
  'fallen-angel': () => m.eco_artwork_fallen_angel(),
  weaver: () => m.eco_artwork_weaver(),
  gatekeeper: () => m.eco_artwork_gatekeeper(),
  shade: () => m.eco_artwork_shade(),
};

export const rpgArtworkLabel = (artwork: RpgArtwork): string => LABELS[artwork]();

/** Aperçu servi depuis `public/`, produit par `apps/bot/scripts/rpg-grimoire` (famille `previews`). */
export const rpgArtworkPreview = (artwork: RpgArtwork): string => `/rpg-creatures/${artwork}.webp`;
