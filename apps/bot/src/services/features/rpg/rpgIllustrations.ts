/**
 * Réunit ce qu'il faut pour illustrer un écran : la tenue du joueur, le dessin d'un boss,
 * l'objet tombé.
 *
 * Tout ici est en LECTURE SEULE et ne lève jamais : une page est un décor, et aucun combat
 * ne doit échouer parce que son image manque.
 */
import { creatureArtwork, guessCreatureArtwork, type RpgArtwork } from '@kotbo/shared';
import * as m from '../../../lib/paraglide/messages.js';
import prisma from '../../../utils/db.js';
import type { BotLocale } from '../../../utils/i18n.js';
import { logger } from '../../../utils/logger.js';
import type { HeroLook } from './grimoire/creatures.js';
import { parseStyle } from './grimoire/finery.js';
import { type AltarScene, type BossPoster, type Companion, COMPANIONS_ON_PAGE, type GuildPageInput, renderBossPage, renderEnchantPage, renderGuildPage } from './grimoire/halls.js';
import { renderLevelPage, renderTrophyPage, renderWantedPage } from './grimoire/moments.js';
import { itemFigure } from './grimoire/objects.js';
import { type DungeonNode, renderDungeonHallPage, renderDungeonPage } from './grimoire/places.js';
import { renderFightPage } from './grimoire/pages.js';
import { piecesOnPage, RECIPES_ON_PAGE, renderChapterPage, renderCraftPage, renderForgePage } from './grimoire/workshops.js';
import type { CampaignState } from './rpgCampaignService.js';
import { fishRarityLabel } from './rpgFishCatalog.js';
import { type RelicRow, type RelicSection, renderGatePage, renderRelicPage, renderTalentsPage, type TalentNode } from './grimoire/rooms.js';
import { nodeArt } from './grimoire/skills.js';
import type { ItemCatalogDetail } from './rpgItemCatalogService.js';
import type { SkillNodeView, SkillTreeState } from './rpgSkillTreeService.js';
import type { EnchantAltarState } from './rpgEnchantService.js';
import type { CraftableRecipe, UpgradeQuote } from './rpgProgressionService.js';
import { MAX_UPGRADE_LEVEL } from './rpgStats.js';
import type { DungeonFloor, DungeonFloorResult, DungeonHallEntry, DungeonRunState, DungeonSettlement } from './rpgDungeonService.js';

/** Lecture de décor : un échec se journalise et laisse la page se dessiner sans. */
async function decor<T>(read: Promise<T>, fallback: T): Promise<T> {
  return read.catch((err: unknown) => {
    logger.warn('RpgIllustrations', 'Lecture pour une page du livre en échec :', err);
    return fallback;
  });
}

/** Ce qu'il faut lire d'un profil pour dessiner son héros. */
const WEARER = { className: true, weaponId: true, armorId: true, heroCape: true, heroCrest: true, heroHeadgear: true } as const;
type Wearer = Record<keyof typeof WEARER, string | null>;
const BARE: Wearer = { className: null, weaponId: null, armorId: null, heroCape: null, heroCrest: null, heroHeadgear: null };

/** Tenue d'un joueur : sa classe, et la rareté de l'arme et de l'armure portées. */
export async function heroLook({ className, weaponId, armorId, heroCape, heroCrest, heroHeadgear }: Wearer): Promise<HeroLook> {
  const ids = [weaponId, armorId].filter((id): id is string => id !== null);
  const worn = ids.length > 0
    ? await decor(prisma.rpgItem.findMany({ where: { id: { in: ids } }, select: { id: true, rarity: true } }), [])
    : [];
  const rarityOf = (id: string | null) => worn.find((item) => item.id === id)?.rarity ?? null;
  return {
    classId: className,
    weapon: rarityOf(weaponId),
    armor: rarityOf(armorId),
    style: parseStyle({ cape: heroCape, crest: heroCrest, headgear: heroHeadgear }),
  };
}

/** Tenue d'un membre désigné par son identifiant, comme l'adversaire d'un duel. */
export async function memberLook(guildId: string, userId: string): Promise<HeroLook> {
  const profile = await decor(prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: WEARER,
  }), null);
  return heroLook(profile ?? BARE);
}

/** Dessin du boss de raid. Le raid recopie son nom à l'ouverture, pas son dessin : il se lit sur la fiche. */
export async function raidBossArtwork(raid: { bossId: string | null; bossName: string }): Promise<RpgArtwork> {
  const boss = raid.bossId
    ? await decor(prisma.rpgRaidBoss.findUnique({ where: { id: raid.bossId }, select: { artwork: true } }), null)
    : null;
  return creatureArtwork({ name: raid.bossName, artwork: boss?.artwork });
}

const itemsByName = (guildId: string, names: string[]) => decor(prisma.rpgItem.findMany({
  where: { OR: [{ guildId: null }, { guildId }], name: { in: [...new Set(names)] } },
  select: { name: true, type: true, rarity: true, hpRestore: true, energyRestore: true },
  // Un objet du serveur passe avant celui de base du même nom : Postgres range les `null` en dernier.
  orderBy: { guildId: 'asc' },
}), []);
const itemByName = async (guildId: string, name: string) => (await itemsByName(guildId, [name]))[0] ?? null;

/** Raretés dont la trouvaille mérite sa page. */
const PRECIOUS = ['EPIC', 'LEGENDARY'];

export type Victory = {
  guildId: string;
  hero: { name: string; look: HeroLook };
  creature: { name: string; artwork: string | null; isBoss: boolean };
  /** Première victoire du serveur sur cette créature. */
  first: boolean;
  levelUp: number | null;
  itemDropped: string | null;
};

/** Page du plus grand moment d'une victoire, ou `null` si elle n'a rien d'exceptionnel. */
export async function victoryMomentPage({ guildId, hero, creature, first, levelUp, itemDropped }: Victory, locale: BotLocale): Promise<Buffer | null> {
  if (first && creature.isBoss) {
    return renderWantedPage({ creature: { name: creature.name, artwork: creatureArtwork(creature) }, hero }, locale);
  }
  if (levelUp) return renderLevelPage({ ...hero, level: levelUp }, locale);
  const item = itemDropped ? await itemByName(guildId, itemDropped) : null;
  if (!item || !PRECIOUS.includes(item.rarity)) return null;
  return renderTrophyPage({
    heading: m.rpg_book_loot({}, { locale }),
    figure: itemFigure(item),
    name: item.name,
    rarity: item.rarity,
    note: fishRarityLabel(item.rarity, locale),
    chest: true,
  });
}

// ─────────────────────────────────────────────────────────────
// Donjons
// ─────────────────────────────────────────────────────────────

/** Un boss retiré du bestiaire garde sa salle : son nom suffit à lui trouver un dessin. */
const floorArtwork = ({ boss, bossName }: DungeonFloor): RpgArtwork => (boss ? creatureArtwork(boss) : guessCreatureArtwork(bossName));

export const dungeonRunPage = ({ dungeon, floors, run }: DungeonRunState, look: HeroLook, locale: BotLocale): Promise<Buffer | null> =>
  renderDungeonPage({
    name: dungeon.name,
    floors: floors.map((floor): DungeonNode => ({ artwork: floorArtwork(floor), label: floor.boss?.name ?? floor.bossName })),
    cleared: run.floorsCleared,
    look,
  }, locale);

export const dungeonHallPage = (entries: DungeonHallEntry[], energy: number, locale: BotLocale): Promise<Buffer | null> =>
  renderDungeonHallPage(
    m.rpg_dungeon_hall_title({}, { locale }),
    m.rpg_dungeon_hall_energy({ energy }, { locale }),
    entries.map(({ dungeon, floors }) => {
      const master = floors.at(-1);
      return { artwork: master ? floorArtwork(master) : 'shade', label: dungeon.name };
    }),
  );

/** Fin de partie : la défaite face au boss, le niveau gagné, ou le coffre rapporté. */
export async function dungeonEndPage(
  { guildId, hero, settlement, lastFight }: {
    guildId: string;
    hero: { name: string; look: HeroLook };
    settlement: DungeonSettlement;
    lastFight: DungeonFloorResult | null;
  },
  locale: BotLocale,
): Promise<Buffer | null> {
  if (settlement.outcome === 'DEFEATED') {
    if (!lastFight) return null;
    const { boss, duel, maxHealth } = lastFight;
    return renderFightPage({
      hero: { ...hero, hp: { current: 0, max: maxHealth } },
      monster: { name: boss.name, artwork: creatureArtwork(boss), isBoss: true, hp: { current: Math.max(0, duel.monsterHp), max: boss.health } },
      turn: null,
      outcome: 'defeat',
    }, locale);
  }
  if (settlement.levelUp) return renderLevelPage({ ...hero, level: settlement.levelUp }, locale);
  const best = settlement.items.find((entry) => entry.granted);
  const item = best ? await itemByName(guildId, best.itemName) : null;
  return renderTrophyPage({
    heading: m.rpg_book_chest({}, { locale }),
    figure: item ? itemFigure(item) : 'item-pouch',
    name: item?.name ?? settlement.dungeon.name,
    rarity: item?.rarity ?? 'COMMON',
    note: m.rpg_book_floor({ floor: settlement.floorsCleared, total: settlement.totalFloors }, { locale }),
    chest: true,
  });
}

// ─────────────────────────────────────────────────────────────
// Forge, établi, campagne
// ─────────────────────────────────────────────────────────────

export type ForgeAttempt = { slot: string; success: boolean; newLevel: number };

export async function forgePage(guildId: string, quotes: UpgradeQuote[], purse: string, attempt: ForgeAttempt | undefined, locale: BotLocale): Promise<Buffer | null> {
  const shown = piecesOnPage(quotes, attempt?.slot);
  const faces = shown.length > 0 ? await itemsByName(guildId, shown.map(({ itemName }) => itemName)) : [];
  return renderForgePage({
    items: shown.map(({ itemName, currentLevel, maxed, cost, successChance }) => {
      const item = faces.find(({ name }) => name === itemName) ?? { name: itemName, type: 'MATERIAL', rarity: 'COMMON' };
      return { figure: itemFigure(item), name: itemName, rarity: item.rarity, level: currentLevel, maxed, cost, chance: Math.round(successChance * 100) };
    }),
    hidden: quotes.length - shown.length,
    maxLevel: MAX_UPGRADE_LEVEL,
    purse,
    outcome: attempt && { success: attempt.success, level: attempt.newLevel },
  }, locale);
}

/** `recipes` : toutes celles du joueur, dans l'ordre de l'écran. */
export async function craftPage(guildId: string, recipes: CraftableRecipe[], locale: BotLocale): Promise<Buffer | null> {
  const shown = recipes.slice(0, RECIPES_ON_PAGE);
  const faces = await itemsByName(guildId, shown.flatMap(({ resultName, ingredients }) => [resultName, ...ingredients.map(({ itemName }) => itemName)]));
  const figure = (name: string, type: string) => itemFigure(faces.find((face) => face.name === name) ?? { name, type });
  return renderCraftPage(
    shown.map((recipe) => ({
      figure: figure(recipe.resultName, recipe.resultType),
      name: recipe.resultName,
      rarity: recipe.resultRarity,
      level: recipe.levelRequired,
      cost: recipe.coinCost,
      craftable: recipe.craftable,
      ingredients: recipe.ingredients.map(({ itemName, owned, quantity }) => ({ figure: figure(itemName, 'MATERIAL'), owned, quantity })),
    })),
    recipes.filter(({ craftable }) => craftable).length,
    locale,
  );
}

/** Page de l'objet qui sort de l'établi. */
export async function craftedPage(guildId: string, itemName: string, locale: BotLocale): Promise<Buffer | null> {
  const item = await itemByName(guildId, itemName);
  if (!item) return null;
  return renderTrophyPage({
    heading: m.rpg_book_crafted({}, { locale }),
    figure: itemFigure(item),
    name: item.name,
    rarity: item.rarity,
    note: fishRarityLabel(item.rarity, locale),
  });
}

export function campaignPage({ chapter, steps, current, chapterNumber, totalChapters }: CampaignState, look: HeroLook, locale: BotLocale): Promise<Buffer | null> {
  return renderChapterPage(chapter && {
    id: chapter.id,
    number: chapterNumber,
    total: totalChapters,
    title: chapter.title,
    intro: chapter.intro,
    steps: steps.map(({ step, index, counter, target, done }) => ({
      title: step.title,
      state: done ? 'done' : index === current?.index ? 'current' : 'next',
      progress: { current: Math.min(counter, target), max: target },
    })),
    reward: chapter.reward,
  }, look, locale);
}

// ─────────────────────────────────────────────────────────────
// Autel, guilde, boss
// ─────────────────────────────────────────────────────────────

/** `worked` : emplacement de l'objet que le joueur vient d'enchanter ou de purifier. */
export async function enchantPage(guildId: string, { pieces, scrolls }: EnchantAltarState, scene: AltarScene | undefined, worked: string | undefined, locale: BotLocale): Promise<Buffer | null> {
  const shown = piecesOnPage(pieces, worked);
  const faces = shown.length > 0 ? await itemsByName(guildId, shown.map(({ itemName }) => itemName)) : [];
  return renderEnchantPage({
    items: shown.map(({ itemName, rarity, enchants, freeSlots }) => ({
      figure: itemFigure(faces.find(({ name }) => name === itemName) ?? { name: itemName, type: 'MATERIAL' }),
      name: itemName,
      rarity,
      enchants: enchants.map(({ label }) => label),
      freeSlots,
    })),
    hidden: pieces.length - shown.length,
    scrolls: scrolls.reduce((sum, { quantity }) => sum + quantity, 0),
    scene,
  }, locale);
}

/** Les membres les plus avancés de la guilde, dans leur tenue. */
async function companionsOf(rpgGuildId: string): Promise<Companion[]> {
  const members = await decor(prisma.rpgProfile.findMany({
    where: { rpgGuildId },
    select: { level: true, ...WEARER },
    orderBy: { level: 'desc' },
    take: COMPANIONS_ON_PAGE,
  }), []);
  return Promise.all(members.map(async ({ level, ...worn }) => ({ level, look: await heroLook(worn) })));
}

/** `villageOpen` : les bâtiments ne se comptent que si le serveur a ouvert le village. */
export async function guildPage({ villageOpen, ...guild }: Omit<GuildPageInput, 'companions' | 'buildings'> & { villageOpen: boolean }, locale: BotLocale): Promise<Buffer | null> {
  const [companions, buildings] = await Promise.all([
    companionsOf(guild.id),
    villageOpen ? decor<number | undefined>(prisma.rpgGuildBuilding.count({ where: { rpgGuildId: guild.id } }), undefined) : undefined,
  ]);
  return renderGuildPage({ ...guild, companions, buildings }, locale);
}

type ListedBoss = { boss: { name: string; artwork: string | null; level: number }; readiness: { kind: BossPoster['state'] }; kills: number };

export const bossPage = (rows: ListedBoss[], energy: number, locale: BotLocale): Promise<Buffer | null> =>
  renderBossPage(rows.map(({ boss, readiness, kills }) => ({
    artwork: creatureArtwork(boss),
    name: boss.name,
    level: boss.level,
    state: readiness.kind,
    kills,
  })), energy, locale);

// ─────────────────────────────────────────────────────────────
// Arbre de compétences, départ de guilde, fiche d'objet
// ─────────────────────────────────────────────────────────────

const talentState = ({ rank, maxed, affordable }: SkillNodeView): TalentNode['state'] =>
  maxed ? 'maxed' : affordable ? 'ready' : rank > 0 ? 'started' : 'locked';

export async function talentsPage(guildId: string, userId: string, state: SkillTreeState, title: string, locale: BotLocale): Promise<Buffer | null> {
  return renderTalentsPage({
    title,
    look: await memberLook(guildId, userId),
    points: state.points,
    branches: state.branches.map(({ name, nodes }) => ({
      name,
      nodes: nodes.map((view) => ({
        art: nodeArt(view.node),
        name: view.node.name,
        tier: view.node.tier,
        rank: view.rank,
        maxRank: view.node.maxRank,
        state: talentState(view),
      })),
    })),
    ...(state.open ? {} : { lockedAtLevel: state.unlockLevel }),
  }, locale);
}

export const gatePage = async (guildId: string, userId: string, locale: BotLocale): Promise<Buffer | null> =>
  renderGatePage(await memberLook(guildId, userId), locale);

/** Lignes d'une rubrique faite d'objets : ingrédients d'une recette, ou ce que l'objet permet de fabriquer. */
const itemRows = (faces: Awaited<ReturnType<typeof itemsByName>>, items: { itemName: string; side: string; done?: boolean }[]): RelicRow[] =>
  items.map(({ itemName, side, done }) => ({
    sprite: itemFigure(faces.find(({ name }) => name === itemName) ?? { name: itemName, type: 'MATERIAL' }),
    text: itemName,
    side,
    done,
  }));

type RelicTexts = {
  heading: string;
  description: string | null;
  /** Provenances qui ne sont pas des créatures : boutique, campagne, premier vainqueur... */
  origins: { sprite: string; text: string; side?: string }[];
  chanceLabel: (chance: number) => string;
};

export async function relicPage(guildId: string, { entry: { item }, drops, recipe, usedIn }: ItemCatalogDetail, owned: ReadonlyMap<string, number>, texts: RelicTexts, locale: BotLocale): Promise<Buffer | null> {
  const names = [...(recipe?.ingredients ?? []), ...usedIn].map(({ itemName }) => itemName);
  const faces = names.length > 0 ? await itemsByName(guildId, [...new Set(names)]) : [];
  const sections: RelicSection[] = [
    {
      title: m.rpg_itembook_detail_sources({}, { locale }),
      rows: [...texts.origins, ...drops.map(({ name, chance }) => ({ head: guessCreatureArtwork(name), text: name, side: texts.chanceLabel(chance) }))],
    },
    {
      title: m.rpg_itembook_detail_recipe({}, { locale }),
      rows: itemRows(faces, (recipe?.ingredients ?? []).map(({ itemName, quantity }) => {
        const have = owned.get(itemName) ?? 0;
        return { itemName, side: `${have}/${quantity}`, done: have >= quantity };
      })),
    },
    {
      title: m.rpg_itembook_detail_used_in({}, { locale }),
      rows: itemRows(faces, usedIn.map(({ itemName, quantity }) => ({ itemName, side: `×${quantity}` }))),
    },
  ];
  return renderRelicPage({
    heading: texts.heading,
    figure: itemFigure(item),
    name: item.name,
    rarity: item.rarity,
    level: item.levelRequired,
    owned: owned.get(item.name) ?? 0,
    description: texts.description,
    sections,
  }, locale);
}
