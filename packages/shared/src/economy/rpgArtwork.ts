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
] as const;

export type RpgArtwork = (typeof RPG_ARTWORKS)[number];

/**
 * Familles de créatures, de la plus précise à la plus large : la première qui convient gagne.
 *
 * Le nom sert de clé, et non l'identifiant : un serveur renomme ou invente ses monstres, et
 * « Loup des neiges » doit trouver le loup sans que personne n'ait rien à régler.
 */
const FAMILIES: readonly (readonly [RegExp, RpgArtwork])[] = [
  [/\b(roi|king|seigneur)\b.*\b(gobelin|goblin)/, 'goblin-king'],
  [/\b(reine|queen)\b.*(araignee|spider)|(araignee|spider).*\b(reine|queen)\b/, 'spider-queen'],
  [/\b(matriarche|reine|queen|dryade)\b.*(sylv|foret|forest)|\bdryad/, 'sylvan-queen'],
  [/gobelin|goblin|\borcs?\b/, 'goblin'],
  [/araignee|spider|scorpion/, 'spider'],
  [/slime|gelee|\bblob\b/, 'slime'],
  [/chauve-souris|\bbats?\b|vampire/, 'bat'],
  [/\brats?\b|\bsouris\b|\bmouse\b/, 'rat'],
  [/sanglier|\bboar\b/, 'boar'],
  [/\bours\b|\bbear\b/, 'bear'],
  [/loup|wolf|\bwarg\b|cerbere/, 'wolf'],
  [/\bguepe|\bwasp|\babeille|frelon|\bbee\b/, 'wasp'],
  [/corbeau|raven|\bcrow\b|vautour|\baigle\b/, 'raven'],
  [/champignon|mushroom|myconide/, 'mushroom'],
  [/phenix|phoenix/, 'phoenix'],
  [/hydre|hydra/, 'hydra'],
  [/basilic|basilisk|serpent|cobra|\bsnake\b/, 'basilisk'],
  [/leviathan|kraken|devoreur|\bdes abysses\b/, 'leviathan'],
  [/chimere|chimera|manticore|\blion\b/, 'chimera'],
  [/harpie|harpy|sirene/, 'harpy'],
  [/minotaure?\b|taureau/, 'minotaur'],
  [/\btroll|\bogres?\b|cyclope/, 'troll'],
  [/titan.*(glace|givre|gel)|\b(givre|glace|frost|ice)\b|venu? du nord|vient du nord|yeti/, 'frost'],
  [/elementaire.*(feu|flamme|lave)|\b(feu|flamme|fire|cendres|lave)\b/, 'fire-spirit'],
  [/ondine|elementaire.*eau|\bwater\b|\bnaiade/, 'water-spirit'],
  [/golem|colosse|gargouille|titan|elementaire/, 'golem'],
  [/dragon|wyverne|wyvern|vouivre|\bdrake\b/, 'dragon'],
  [/ange\b.*dechu|\bdechu\b|fallen angel/, 'fallen-angel'],
  [/demon|diable|succube|\bdevil\b/, 'demon'],
  [/necromancien|necromancer|sorcier|sorciere|mage noir/, 'necromancer'],
  [/faucheu|reaper|\bla mort\b/, 'reaper'],
  [/\bliche?s?\b|squelette|skeleton/, 'skeleton'],
  [/goule|ghoul|zombie|mort-vivant/, 'ghoul'],
  [/spectre|fantome|ghost|banshee|\besprit\b/, 'ghost'],
  [/tisseu|parque|weaver/, 'weaver'],
  [/gardien|gatekeeper|sentinelle/, 'gatekeeper'],
  [/chevalier|knight/, 'black-knight'],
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
