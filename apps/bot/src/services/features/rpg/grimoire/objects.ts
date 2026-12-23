/** Quel dessin du livre représente quel objet, et quel poisson. Le nom décide, puis la famille. */

type Family = readonly [RegExp, string];
const plain = (name: string): string => name.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/œ/gi, 'oe').toLowerCase();
const pick = (families: readonly Family[], name: string, fallback: string): string =>
  families.find(([pattern]) => pattern.test(plain(name)))?.[1] ?? fallback;

const ITEMS: Record<string, { families: readonly Family[]; fallback: string }> = {
  WEAPON: {
    fallback: 'sword',
    families: [
      [/\barc\b|\bbow\b|arbalete|fronde/, 'bow'],
      [/faux|scythe/, 'scythe'],
      [/baton|sceptre|baguette|staff|wand/, 'staff'],
      [/codex|tome|grimoire|livre|book/, 'tome'],
      [/\bhache|\baxe\b/, 'axe'],
      [/marteau|masse\b|gourdin|fleau|hammer|mace/, 'hammer'],
      [/lance|pique|trident|hallebarde|spear/, 'spear'],
      [/katana|cimeterre|sabre/, 'katana'],
      [/dague|couteau|poignard|dagger|knife/, 'dagger'],
    ],
  },
  ARMOR: {
    fallback: 'plate',
    families: [
      [/robe|toge/, 'robe'],
      [/cape|manteau|voile|linceul|cloak/, 'cape'],
      [/cuir\b|veste|tunique|casaque|brigandine|leather/, 'leather'],
    ],
  },
  ACCESSORY: {
    fallback: 'ring',
    families: [
      [/\b(anneau|bague|ring)\b.*(rubis|feu|rouge|ruby)/, 'ring-red'],
      [/\b(anneau|bague|ring)\b.*(saphir|bleu|glace|sapphire)/, 'ring-blue'],
      [/\b(anneau|bague|ring)\b.*(emeraude|vert|emerald)/, 'ring-green'],
      [/\b(anneau|bague|ring|bracelet)\b/, 'ring'],
      [/botte|boots|sandale/, 'boots'],
      [/\bcape\b/, 'cape'],
      [/gant|glove/, 'gloves'],
      [/ceinture|belt/, 'belt'],
      [/couronne|diademe|crown/, 'crown'],
      [/larme|quartz|perle/, 'amulet-blue'],
      [/necromancien|ombre|neant/, 'amulet-dark'],
      [/croc|dent/, 'fangs'],
      [/ecaille/, 'hide'],
      [/coeur/, 'gem-dark'],
      [/amulette|pendentif|collier|talisman|broche|sceau|medaillon|oeil/, 'amulet'],
    ],
  },
  MATERIAL: {
    fallback: 'ingots',
    families: [
      [/coeur.*dragon|braise|cendre/, 'orb-fire'],
      [/gelee/, 'potion-green'],
      [/coeur.*givre/, 'gem-blue'],
      [/coeur|vide|phylactere/, 'gem-dark'],
      [/gemme|cristal|saphir|diamant/, 'gem-blue'],
      [/rubis/, 'gem-red'],
      [/orbe|perle|ectoplasme|oeil|oeuf/, 'orb'],
      [/plume|aile/, 'feather'],
      [/grimoire|livre/, 'book'],
      [/bourse|sable|poudre/, 'pouch'],
      [/\bcle\b/, 'key'],
      [/\bbois\b|buche/, 'logs'],
      [/mousse|herbe|fleur|racine/, 'herbs'],
      [/couronne/, 'crown'],
      [/dent|croc|defense|corne|aiguillon|\bos\b|griffe/, 'fangs'],
      [/fourrure|criniere|cuir|peau|soie|\bfil\b|queue|ecaille/, 'hide'],
      [/granite|pierre|minerai|charbon|obsidienne/, 'ore'],
    ],
  },
};

export type ItemFace = { name: string; type: string; hpRestore?: number; energyRestore?: number };

/** Une potion se reconnaît à ce qu'elle rend, jamais à son nom : « Tisane de Mousse » soigne. */
function potion({ hpRestore = 0, energyRestore = 0 }: ItemFace): string {
  if (hpRestore > 0 && energyRestore > 0) return 'potion-gold';
  if (energyRestore > 0) return 'potion-blue';
  return hpRestore > 0 ? 'potion-red' : 'potion-green';
}

export function itemFigure(item: ItemFace): string {
  if (item.type === 'POTION') return `item-${potion(item)}`;
  if (item.type === 'SCROLL') return 'item-scroll';
  const kind = ITEMS[item.type];
  return `item-${kind ? pick(kind.families, item.name, kind.fallback) : 'pouch'}`;
}

const FISH: readonly Family[] = [
  [/\bor\b|dore|gold/, 'golden'],
  [/leviathan|baleine|cachalot|whale/, 'whale'],
  [/kraken|pieuvre|calmar|poulpe|squid/, 'squid'],
  [/lune|moon/, 'moon'],
  [/espadon|swordfish|marlin/, 'swordfish'],
  [/barracuda|requin|shark/, 'shark'],
  [/coelacanthe|ancien|fossile/, 'ancient'],
  [/saumon|thon|salmon|tuna/, 'salmon'],
  [/perche|maquereau|rayure/, 'striped'],
  [/truite|carpe|brochet|trout/, 'trout'],
];
/** Une espèce inventée par le serveur prend l'allure de sa rareté. */
const FISH_BY_RARITY: Record<string, string> = { UNCOMMON: 'trout', RARE: 'striped', EPIC: 'ancient', LEGENDARY: 'golden' };

export const fishFigure = ({ name, rarity }: { name: string; rarity: string }): string =>
  `fish-${pick(FISH, name, FISH_BY_RARITY[rarity] ?? 'small')}`;
