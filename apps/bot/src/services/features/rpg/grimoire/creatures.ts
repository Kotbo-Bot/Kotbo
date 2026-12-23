/** Quelle figurine du livre représente quelle créature, et quel héros. */

export type HeroClass = 'warrior' | 'ranger' | 'mage';

/**
 * Familles de créatures, de la plus précise à la plus large : la première qui convient gagne.
 *
 * Le nom sert de clé, et non l'identifiant : un serveur renomme ou invente ses monstres, et
 * « Loup des neiges » doit trouver le loup sans que personne n'ait rien à régler.
 */
const FAMILIES: readonly [RegExp, string][] = [
  [/\b(roi|king|seigneur)\b.*\b(gobelin|goblin)/, 'goblin-king'],
  [/\b(reine|queen)\b.*(araignee|spider)|(araignee|spider).*\b(reine|queen)\b/, 'spider-queen'],
  [/gobelin|goblin|\borc\b/, 'goblin'],
  [/araignee|spider/, 'spider'],
  [/slime|gelee|\bblob\b/, 'slime'],
  [/golem|colosse|gargouille|titan|elementaire de pierre/, 'golem'],
  [/dragon|wyverne|wyvern|vouivre|\bdrake\b/, 'dragon'],
  [/squelette|skeleton|\bliche?\b/, 'skeleton'],
  [/loup|wolf|\bwarg\b/, 'wolf'],
  [/chauve-souris|\bbat\b/, 'bat'],
  [/spectre|fantome|ghost|banshee|\besprit\b/, 'ghost'],
];

/** Forme encapuchonnée : une créature sans portrait reste menaçante plutôt que mal dessinée. */
const UNKNOWN = 'shade';

export function creatureFigure(name: string): string {
  const key = name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  return FAMILIES.find(([pattern]) => pattern.test(key))?.[1] ?? UNKNOWN;
}

const HEROES: Record<string, HeroClass> = { WARRIOR: 'warrior', RANGER: 'ranger', MAGE: 'mage' };

/** Un personnage sans classe porte l'armure du guerrier. */
export function heroClass(classId: string | null | undefined): HeroClass {
  return HEROES[classId ?? ''] ?? 'warrior';
}
