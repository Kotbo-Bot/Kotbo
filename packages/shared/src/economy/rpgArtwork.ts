/**
 * Dessins des créatures du RPG.
 *
 * Partagé entre le bot, qui les pose sur les pages du livre, et le dashboard, où l'on
 * choisit celui d'une créature. Chaque nom est celui d'une image de
 * `apps/bot/assets/rpg-grimoire`.
 */
export const RPG_ARTWORKS = [
  'slime', 'rat', 'bat', 'goblin', 'goblin-king', 'boar', 'wolf', 'bear', 'spider', 'spider-queen', 'wasp', 'raven',
  'mushroom', 'sylvan', 'sylvan-queen', 'bandit', 'black-knight', 'skeleton', 'ghoul', 'ghost', 'necromancer', 'reaper',
  'harpy', 'troll', 'minotaur', 'chimera', 'basilisk', 'hydra', 'leviathan', 'dragon', 'phoenix', 'golem',
  'fire-spirit', 'water-spirit', 'frost', 'demon', 'fallen-angel', 'weaver', 'gatekeeper', 'shade',
  'lich-king', 'shadow-lord', 'wyvern', 'gargoyle', 'cerberus', 'kraken', 'medusa', 'vampire', 'mimic', 'scarecrow',
  'banshee', 'colossus', 'werewolf', 'witch', 'cyclops', 'yeti', 'mummy', 'scorpion',
] as const;

export type RpgArtwork = (typeof RPG_ARTWORKS)[number];

/**
 * Familles de créatures, de la plus précise à la plus large : la première qui convient gagne.
 *
 * Le nom sert de clé, et non l'identifiant : un serveur renomme ou invente ses monstres, et
 * « Loup des neiges » doit trouver le loup sans que personne n'ait rien à régler.
 */
const FAMILIES: readonly (readonly [RegExp, RpgArtwork])[] = [
  [/\b(roi|seigneur|maitre|lord)\b.*\b(ombres?|shadows?)\b/, 'shadow-lord'],
  [/\b(roi|king|seigneur)\b.*\b(gobelin|goblin)/, 'goblin-king'],
  [/\b(reine|queen)\b.*(araignee|spider)|(araignee|spider).*\b(reine|queen)\b/, 'spider-queen'],
  [/\b(matriarche|reine|queen|dryade)\b.*(sylv|foret|forest)|\bdryad/, 'sylvan-queen'],
  [/gobelin|goblin|\borcs?\b/, 'goblin'],
  [/scorpion/, 'scorpion'],
  [/araignee|spider/, 'spider'],
  [/slime|gelee|\bblob\b/, 'slime'],
  [/chauve-souris|\bbats?\b/, 'bat'],
  [/vampire/, 'vampire'],
  [/\brats?\b|\bsouris\b|\bmouse\b/, 'rat'],
  [/sanglier|\bboar\b/, 'boar'],
  [/\bours\b|\bbear\b/, 'bear'],
  [/cerbere|cerberus/, 'cerberus'],
  [/loup-garou|lycanthrope|werewolf/, 'werewolf'],
  [/loup|wolf|\bwarg\b/, 'wolf'],
  [/\bguepe|\bwasp|\babeille|frelon|\bbee\b/, 'wasp'],
  [/corbeau|raven|\bcrow\b|vautour|\baigle\b/, 'raven'],
  [/champignon|mushroom|myconide/, 'mushroom'],
  [/phenix|phoenix/, 'phoenix'],
  [/hydre|hydra/, 'hydra'],
  [/basilic|basilisk|serpent|cobra|\bsnake\b/, 'basilisk'],
  [/kraken|pieuvre|poulpe|octopus/, 'kraken'],
  [/leviathan|devoreur|\bdes abysses\b/, 'leviathan'],
  [/chimere|chimera|manticore|\blion\b/, 'chimera'],
  [/harpie|harpy|sirene/, 'harpy'],
  [/minotaure?\b|taureau/, 'minotaur'],
  [/cyclop/, 'cyclops'],
  [/\btroll|\bogres?\b/, 'troll'],
  [/\byeti\b/, 'yeti'],
  [/titan.*(glace|givre|gel)|\b(givre|glace|frost|ice)\b|venu? du nord|vient du nord/, 'frost'],
  [/elementaire.*(feu|flamme|lave)|\b(feu|flamme|fire|cendres|lave)\b/, 'fire-spirit'],
  [/ondine|elementaire.*eau|\bwater\b|\bnaiade/, 'water-spirit'],
  [/gargouille|gargoyle/, 'gargoyle'],
  [/coloss/, 'colossus'],
  [/golem|titan|elementaire/, 'golem'],
  [/wyvern|vouivre/, 'wyvern'],
  [/dragon|\bdrake\b/, 'dragon'],
  [/ange\b.*dechu|\bdechu\b|fallen angel/, 'fallen-angel'],
  [/demon|diable|succube|\bdevil\b/, 'demon'],
  [/sorciere|\bwitch\b/, 'witch'],
  [/necromancien|necromancer|sorcier|mage noir/, 'necromancer'],
  [/faucheu|reaper|\bla mort\b/, 'reaper'],
  [/\bliche?s?\b/, 'lich-king'],
  [/squelette|skeleton/, 'skeleton'],
  [/goule|ghoul|zombie|mort-vivant/, 'ghoul'],
  [/banshee/, 'banshee'],
  [/spectre|fantome|ghost|\besprit\b/, 'ghost'],
  [/tisseu|parque|weaver/, 'weaver'],
  [/gardien|gatekeeper|sentinelle/, 'gatekeeper'],
  [/chevalier|knight/, 'black-knight'],
  [/meduse|medusa|gorgone?\b/, 'medusa'],
  [/mimique|\bmimic\b|\bcoffre\b/, 'mimic'],
  [/\bmomie|\bmummy\b|pharaon/, 'mummy'],
  [/epouvantail|scarecrow/, 'scarecrow'],
  [/bandit|voleur|brigand|assassin|pillard/, 'bandit'],
  [/sylv|\btreant|\bent\b/, 'sylvan'],
];

/** Forme encapuchonnée : une créature sans portrait reste menaçante plutôt que mal dessinée. */
const UNKNOWN: RpgArtwork = 'shade';

/** Dessin que son nom suggère. */
export function guessCreatureArtwork(name: string): RpgArtwork {
  const key = name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  return FAMILIES.find(([pattern]) => pattern.test(key))?.[1] ?? UNKNOWN;
}

/** Choix valide saisi au dashboard, ou `null` pour laisser le nom décider. */
export function parseCreatureArtwork(value: unknown): RpgArtwork | null {
  return (RPG_ARTWORKS as readonly unknown[]).includes(value) ? value as RpgArtwork : null;
}

/** Dessin d'une créature : celui que le serveur a choisi, sinon celui que son nom suggère. */
export const creatureArtwork = ({ name, artwork }: { name: string; artwork?: string | null }): RpgArtwork =>
  parseCreatureArtwork(artwork) ?? guessCreatureArtwork(name);
