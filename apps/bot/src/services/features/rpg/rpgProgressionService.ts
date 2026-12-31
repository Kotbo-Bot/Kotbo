/**
 * Progression du personnage : choix de classe, répartition des points de caractéristiques,
 * artisanat et amélioration d'équipement (forge).
 *
 * Ces quatre systèmes partagent la même règle : ils écrivent uniquement des stats de BASE
 * ou des références d'équipement. Aucun bonus n'est jamais incorporé aux colonnes, le calcul
 * final restant la responsabilité exclusive de `getEffectiveStats`.
 */

import type { Prisma } from '@prisma/client';
import prisma from '../../../utils/db.js';
import { trackMemberGain } from '../../analytics/analyticsService.js';
import { getRpgClass, isRpgClassId, type RpgClassId } from './rpgClasses.js';
import { getRpgRules } from '../economyService.js';
import { MAX_UPGRADE_LEVEL, upgradeCost, upgradeSuccessChance } from './rpgStats.js';
import { getWornInstance, getWornInstances, writeWornProgression } from './rpgItemInstanceService.js';
import { addInventoryQuantity, freePlainCopies, lockRpgProfile, takeInventoryQuantity, takeItemInstance } from './rpgInventoryWrites.js';
import { parseRecipeIngredients, preferGuildRecipes, salvageYield } from './rpgRecipePolicy.js';
import { listGuildMonsters, loadMonsterAliases } from './rpgBestiaryService.js';
import { parseMonsterDrops } from './rpgBestiaryPolicy.js';
import { resetSkillTreeForClassChange } from './rpgSkillTreeService.js';
import { loadGuildPerks } from './rpgGuildBuildingService.js';
import { NO_GUILD_PERKS } from './rpgGuildBuildings.js';

/**
 * Chance de réussite d'une amélioration, forge de guilde comprise.
 *
 * Le bonus du village ne peut pas pousser au-delà de 95 % : garantir la réussite
 * retirerait tout enjeu aux derniers paliers, qui sont le principal puits à pièces.
 * Les paliers déjà garantis par `upgradeSuccessChance` échappent à ce plafond.
 */
function forgeChance(currentLevel: number, guildBonus: number): number {
  const base = upgradeSuccessChance(currentLevel);
  if (base >= 1) return 1;
  return Math.min(0.95, base + guildBonus);
}
import {
  SLOT_ITEM_FIELD,
  equippedItemIds,
  unlockedSlots,
  type EquipmentSlot,
} from './rpgEquipment.js';
import { LocalizedError } from '../../../utils/userFacingError.js';
import * as m from '../../../lib/paraglide/messages.js';

// Le vocabulaire des emplacements vit dans `rpgEquipment.ts`. Il reste réexporté ici
// parce que la forge en est le principal consommateur historique, et que les modules
// qui l'importaient d'ici n'ont aucune raison de changer d'adresse.
export { SLOT_ITEM_FIELD, slotForItemType, type EquipmentSlot } from './rpgEquipment.js';

export type AllocatableStat = 'attack' | 'defense' | 'speed' | 'maxHealth';

/** Un point investi dans les PV vaut plusieurs PV, sinon l'option ne vaut jamais le coup. */
export const MAX_HEALTH_PER_POINT = 8;

// ════════════════════════════════════════════════════════════════════════════
// CLASSE
// ════════════════════════════════════════════════════════════════════════════

/**
 * Fixe la classe du personnage. Le premier choix est gratuit ; en changer ensuite coûte
 * `reclassCost` (réglé par serveur) pour que la décision garde du poids sans être définitive.
 */
export async function chooseRpgClass(guildId: string, userId: string, classId: string) {
  if (!isRpgClassId(classId)) throw new LocalizedError((locale) => m.rpg_err_class_unknown({}, { locale }));

  const [profile, { classUnlockLevel, reclassCost }] = await Promise.all([
    prisma.rpgProfile.findUnique({ where: { guildId_userId: { guildId, userId } } }),
    getRpgRules(guildId),
  ]);
  if (!profile) throw new LocalizedError((locale) => m.rpg_err_profile_missing({}, { locale }));

  if (profile.level < classUnlockLevel) {
    throw new LocalizedError((locale) => m.rpg_err_class_locked({ level: classUnlockLevel, current: profile.level }, { locale }));
  }
  if (profile.className === classId) {
    throw new LocalizedError((locale) => m.rpg_err_class_same({}, { locale }));
  }

  const isReclass = profile.className !== null;
  // Un bon de reconversion paie le changement à la place des pièces, et passe en premier :
  // le joueur l'a acheté pour ça.
  const voucher = isReclass && profile.reclassVouchers > 0;
  if (isReclass && !voucher && profile.balance < reclassCost) {
    throw new LocalizedError((locale) => m.rpg_err_reclass_cost({ cost: reclassCost, balance: profile.balance }, { locale }));
  }

  // Garde atomique sur le solde (ou les bons) : deux changements simultanés ne peuvent pas
  // être payés une seule fois.
  const updated = await prisma.rpgProfile.updateMany({
    where: !isReclass
      ? { id: profile.id, className: null }
      : voucher
        ? { id: profile.id, reclassVouchers: { gte: 1 }, className: profile.className }
        : { id: profile.id, balance: { gte: reclassCost }, className: profile.className },
    data: {
      className: classId,
      ...(voucher ? { reclassVouchers: { decrement: 1 } } : isReclass ? { balance: { decrement: reclassCost } } : {}),
    },
  });

  if (updated.count === 0) {
    throw new LocalizedError((locale) => m.rpg_err_class_change_failed({}, { locale }));
  }

  // Les branches de l'arbre appartiennent à une classe : garder les nœuds de l'ancienne
  // laisserait des bonus que le nouvel arbre ne sait plus expliquer ni retirer. Les points
  // sont intégralement rendus, le joueur paie déjà le changement de classe.
  const refundedSkillPoints = isReclass
    ? await resetSkillTreeForClassChange(profile.id)
    : 0;

  return {
    rpgClass: getRpgClass(classId)!,
    cost: isReclass && !voucher ? reclassCost : 0,
    voucher,
    refundedSkillPoints,
  };
}

// ════════════════════════════════════════════════════════════════════════════
// POINTS DE CARACTÉRISTIQUES
// ════════════════════════════════════════════════════════════════════════════

export async function allocateStatPoint(guildId: string, userId: string, stat: AllocatableStat, amount = 1) {
  if (!Number.isInteger(amount) || amount <= 0) throw new LocalizedError((locale) => m.rpg_err_quantity_invalid({}, { locale }));

  const profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
  });
  if (!profile) throw new LocalizedError((locale) => m.rpg_err_profile_missing({}, { locale }));
  if (profile.statPoints < amount) {
    throw new LocalizedError((locale) => m.rpg_err_stat_points_short({ points: profile.statPoints }, { locale }));
  }

  const gain = stat === 'maxHealth' ? amount * MAX_HEALTH_PER_POINT : amount;

  const data: Prisma.RpgProfileUpdateInput = {
    statPoints: { decrement: amount },
    [stat]: { increment: gain },
  };
  // Investir en vitalité soigne d'autant, sinon le gain reste invisible jusqu'au repos.
  if (stat === 'maxHealth') data.health = { increment: gain };

  // `updateMany` avec garde sur `statPoints` : deux clics rapides ne peuvent pas
  // dépenser le même point deux fois.
  const updated = await prisma.rpgProfile.updateMany({
    where: { id: profile.id, statPoints: { gte: amount } },
    data: data as Prisma.RpgProfileUpdateManyMutationInput,
  });

  if (updated.count === 0) {
    throw new LocalizedError((locale) => m.rpg_err_stat_points_spent({}, { locale }));
  }

  return { stat, spent: amount, gain, remaining: profile.statPoints - amount };
}

// ════════════════════════════════════════════════════════════════════════════
// ARTISANAT
// ════════════════════════════════════════════════════════════════════════════

export type RecipeIngredient = { itemName: string; quantity: number };

export type CraftableRecipe = {
  id: string;
  resultItemId: string;
  resultName: string;
  resultEmoji: string;
  resultRarity: string;
  resultType: string;
  coinCost: number;
  levelRequired: number;
  ingredients: (RecipeIngredient & { owned: number })[];
  craftable: boolean;
  missingReason: string | null;
};

/** Recettes visibles pour un joueur, avec l'état de ses matériaux. */
export async function listRecipesFor(guildId: string, userId: string): Promise<CraftableRecipe[]> {
  const profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
    include: { inventory: { where: { quantity: { gt: 0 } }, include: { item: true } } },
  });
  if (!profile) return [];

  const allRecipes = await prisma.rpgRecipe.findMany({
    where: { OR: [{ guildId: null }, { guildId }] },
    include: { resultItem: true },
    orderBy: { levelRequired: 'asc' },
  });

  // Une recette écrite par le serveur remplace celle fournie de base pour le même objet :
  // les deux côte à côte donnaient deux entrées identiques à un prix différent.
  const recipes = preferGuildRecipes(allRecipes);

  const ownedByName = new Map<string, number>();
  for (const entry of profile.inventory) {
    ownedByName.set(entry.item.name, (ownedByName.get(entry.item.name) ?? 0) + entry.quantity);
  }

  return recipes.map((recipe) => {
    const ingredients = parseRecipeIngredients(recipe.ingredients).map((ing) => ({
      ...ing,
      owned: ownedByName.get(ing.itemName) ?? 0,
    }));

    const missingMaterial = ingredients.find((ing) => ing.owned < ing.quantity);
    let missingReason: string | null = null;
    if (profile.level < recipe.levelRequired) missingReason = `Niveau ${recipe.levelRequired} requis`;
    else if (profile.balance < recipe.coinCost) missingReason = `${recipe.coinCost} pièces requises`;
    else if (missingMaterial) missingReason = `${missingMaterial.itemName} : ${missingMaterial.owned}/${missingMaterial.quantity}`;

    return {
      id: recipe.id,
      resultItemId: recipe.resultItemId,
      resultName: recipe.resultItem.name,
      resultEmoji: recipe.resultItem.emoji,
      resultRarity: recipe.resultItem.rarity,
      resultType: recipe.resultItem.type,
      coinCost: recipe.coinCost,
      levelRequired: recipe.levelRequired,
      ingredients,
      craftable: missingReason === null,
      missingReason,
    };
  });
}

/** Fabrique l'objet d'une recette : consomme les matériaux et les pièces. */
export async function craftRecipe(guildId: string, userId: string, recipeId: string) {
  const profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
    include: { inventory: { where: { quantity: { gt: 0 } }, include: { item: true } } },
  });
  if (!profile) throw new LocalizedError((locale) => m.rpg_err_profile_missing({}, { locale }));

  const recipe = await prisma.rpgRecipe.findUnique({
    where: { id: recipeId },
    include: { resultItem: true },
  });
  // Un ancien écran peut encore viser la recette livrée que le serveur a depuis remplacée.
  if (!recipe || (await findRecipeForItem(guildId, recipe.resultItemId))?.guildId !== recipe.guildId) {
    throw new LocalizedError((locale) => m.rpg_err_recipe_missing({}, { locale }));
  }
  if (profile.level < recipe.levelRequired) {
    throw new LocalizedError((locale) => m.rpg_err_recipe_level({ level: recipe.levelRequired }, { locale }));
  }
  if (profile.balance < recipe.coinCost) {
    throw new LocalizedError((locale) => m.rpg_err_recipe_coins({ cost: recipe.coinCost }, { locale }));
  }

  const ingredients = parseRecipeIngredients(recipe.ingredients);
  // Des ingrédients illisibles ne doivent pas donner l'objet pour rien.
  if (ingredients.length === 0) throw new LocalizedError((locale) => m.rpg_err_recipe_missing({}, { locale }));

  // Vérification complète AVANT toute écriture : on ne consomme jamais partiellement.
  // Un objet du serveur peut porter le nom d'un objet livré : leurs exemplaires comptent ensemble.
  const consumptions: { itemIds: string[]; itemName: string; quantity: number }[] = [];
  for (const ingredient of ingredients) {
    const entries = profile.inventory.filter((entry) => entry.item.name === ingredient.itemName);
    const owned = entries.reduce((sum, entry) => sum + entry.quantity, 0);
    if (owned < ingredient.quantity) {
      throw new LocalizedError((locale) => m.rpg_err_material_short({ item: ingredient.itemName, owned, needed: ingredient.quantity }, { locale }));
    }
    consumptions.push({ itemIds: entries.map((entry) => entry.itemId), itemName: ingredient.itemName, quantity: ingredient.quantity });
  }

  // Tout se rejoue sous verrou, par décréments conditionnels : la quantité restante était
  // calculée à l'avance puis réécrite, si bien qu'un double clic fabriquait deux objets
  // pour le prix d'un et qu'un achat fait entre-temps était effacé.
  await prisma.$transaction(async (tx) => {
    await lockRpgProfile(tx, profile.id);

    // Un ingrédient peut être une pièce d'équipement : ni l'exemplaire porté ni un
    // exemplaire forgé ne se consomment. Sinon l'emplacement désignerait un objet que le
    // joueur ne possède plus, ou une forge payée partirait dans le creuset.
    for (const consumption of consumptions) {
      let left = consumption.quantity;
      for (const itemId of consumption.itemIds) {
        const quantity = Math.min(left, await freePlainCopies(tx, profile.id, itemId));
        if (quantity <= 0) continue;
        const taken = await takeInventoryQuantity(tx, profile.id, itemId, quantity);
        if (!taken) throw new LocalizedError((locale) => m.rpg_err_material_missing({ item: consumption.itemName }, { locale }));
        left -= quantity;
      }
      // Lever annule aussi ce qui vient d'être pris.
      if (left > 0) throw new LocalizedError((locale) => m.rpg_err_material_plain({ item: consumption.itemName }, { locale }));
    }

    const paid = await tx.rpgProfile.updateMany({
      where: { id: profile.id, balance: { gte: recipe.coinCost } },
      data: { balance: { decrement: recipe.coinCost } },
    });
    if (paid.count === 0) throw new LocalizedError((locale) => m.rpg_err_recipe_coins({ cost: recipe.coinCost }, { locale }));

    await addInventoryQuantity(tx, profile.id, recipe.resultItemId, 1);
  });

  // Rien d'autre ne garde trace d'une fabrication.
  void trackMemberGain(profile.guildId, userId, { itemsCrafted: 1 }).catch(() => null);

  return {
    itemName: recipe.resultItem.name,
    itemEmoji: recipe.resultItem.emoji,
    rarity: recipe.resultItem.rarity,
    coinCost: recipe.coinCost,
  };
}

export type MaterialSource = {
  /** Créatures déjà affrontées par le joueur qui lâchent ce matériau. */
  known: string[];
  /** Créatures qui le lâchent mais que le joueur n'a jamais affrontées. */
  hidden: number;
};

/**
 * Où trouver chaque matériau demandé, d'après le butin du bestiaire du serveur.
 *
 * Les créatures jamais affrontées ne sont que comptées : les nommer ici dévoilerait ce que
 * le bestiaire garde caché tant que le joueur ne les a pas rencontrées.
 */
export async function listMaterialSources(
  guildId: string,
  userId: string,
  materialNames: string[],
): Promise<Map<string, MaterialSource>> {
  const sources = new Map<string, MaterialSource>();
  if (materialNames.length === 0) return sources;

  const wanted = new Set(materialNames);
  const [monsters, fought, aliases] = await Promise.all([
    listGuildMonsters(guildId),
    prisma.rpgBattle.findMany({ where: { guildId, userId }, distinct: ['monsterId'], select: { monsterId: true } }),
    loadMonsterAliases(guildId),
  ]);
  const foughtIds = new Set(fought.map((battle) => aliases.get(battle.monsterId) ?? battle.monsterId));

  for (const monster of monsters) {
    for (const drop of parseMonsterDrops(monster.drops)) {
      if (!wanted.has(drop.itemName)) continue;
      const source = sources.get(drop.itemName) ?? { known: [], hidden: 0 };
      if (foughtIds.has(monster.id)) source.known.push(`${monster.emoji} ${monster.name}`);
      else source.hidden += 1;
      sources.set(drop.itemName, source);
    }
  }

  return sources;
}

/** Recette effective d'un objet pour ce serveur, celle du serveur passant avant la livrée. */
async function findRecipeForItem(guildId: string, itemId: string) {
  const recipes = await prisma.rpgRecipe.findMany({
    where: { resultItemId: itemId, OR: [{ guildId: null }, { guildId }] },
  });
  return preferGuildRecipes(recipes)[0] ?? null;
}

/** Matériaux que rendrait le démantèlement de l'objet, ou `null` s'il ne se fabrique pas. */
export async function getSalvageQuote(guildId: string, itemId: string): Promise<RecipeIngredient[] | null> {
  const item = await prisma.rpgItem.findUnique({ where: { id: itemId }, select: { salvageable: true } });
  if (!item?.salvageable) return null;
  const recipe = await findRecipeForItem(guildId, itemId);
  if (!recipe) return null;
  const returned = salvageYield(parseRecipeIngredients(recipe.ingredients));
  return returned.length > 0 ? returned : null;
}

/**
 * Démantèle un exemplaire d'un objet fabricable contre une partie de ses matériaux.
 *
 * Mêmes garde-fous que la revente : un objet porté doit d'abord être retiré, et le dernier
 * exemplaire emporte sa progression (forge, enchantements) avec lui.
 */
/** `instanceId` démantèle un exemplaire forgé précis ; sans lui, un exemplaire ordinaire libre. */
export async function salvageItem(guildId: string, userId: string, itemId: string, instanceId?: string) {
  const profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { id: true },
  });
  if (!profile) throw new LocalizedError((locale) => m.rpg_err_profile_missing({}, { locale }));

  const returned = await getSalvageQuote(guildId, itemId);
  if (!returned) throw new LocalizedError((locale) => m.rpg_err_salvage_impossible({}, { locale }));

  // Les matériaux sont désignés par leur nom : l'objet du serveur l'emporte sur le livré
  // du même nom, comme partout ailleurs.
  const materials = await prisma.rpgItem.findMany({
    where: { name: { in: returned.map((ingredient) => ingredient.itemName) }, OR: [{ guildId: null }, { guildId }] },
    select: { id: true, name: true, emoji: true, guildId: true },
  });
  const byName = new Map<string, (typeof materials)[number]>();
  for (const material of materials) {
    if (!byName.has(material.name) || material.guildId !== null) byName.set(material.name, material);
  }
  const missing = returned.find((ingredient) => !byName.has(ingredient.itemName));
  if (missing) throw new LocalizedError((locale) => m.rpg_err_material_gone({ item: missing.itemName }, { locale }));

  const item = await prisma.$transaction(async (tx) => {
    await lockRpgProfile(tx, profile.id);

    // Relu sous verrou : l'objet a pu être équipé depuis une autre fenêtre entre-temps.
    // Même règle que la revente : l'exemplaire porté est protégé, un exemplaire forgé ne
    // part que désigné.
    let taken;
    if (instanceId) {
      const copy = await takeItemInstance(tx, profile.id, instanceId);
      if (!copy || copy.item.id !== itemId) throw new LocalizedError((locale) => m.rpg_err_copy_gone({}, { locale }));
      taken = copy;
    } else {
      const current = await tx.rpgProfile.findUniqueOrThrow({ where: { id: profile.id } });
      if ((await freePlainCopies(tx, profile.id, itemId)) < 1) {
        throw equippedItemIds(current).includes(itemId)
          ? new LocalizedError((locale) => m.rpg_err_salvage_equipped({}, { locale }))
          : new LocalizedError((locale) => m.rpg_err_salvage_forged_only({}, { locale }));
      }
      taken = await takeInventoryQuantity(tx, profile.id, itemId, 1);
      if (!taken) throw new LocalizedError((locale) => m.rpg_err_item_not_owned({}, { locale }));
    }

    for (const ingredient of returned) {
      await addInventoryQuantity(tx, profile.id, byName.get(ingredient.itemName)!.id, ingredient.quantity);
    }
    return taken.item;
  });

  return {
    itemName: item.name,
    itemEmoji: item.emoji,
    returned: returned.map((ingredient) => ({ ...ingredient, emoji: byName.get(ingredient.itemName)!.emoji })),
  };
}

// ════════════════════════════════════════════════════════════════════════════
// FORGE (amélioration d'équipement)
// ════════════════════════════════════════════════════════════════════════════

export type UpgradeQuote = {
  slot: EquipmentSlot;
  itemName: string;
  itemEmoji: string;
  currentLevel: number;
  maxed: boolean;
  cost: number;
  successChance: number;
};

/** État de la forge pour les trois emplacements du joueur. */
export async function getUpgradeQuotes(guildId: string, userId: string): Promise<UpgradeQuote[]> {
  const profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
  });
  if (!profile) return [];

  const ids = equippedItemIds(profile);
  if (ids.length === 0) return [];

  // La forge de guilde relève les chances affichées ici comme celles du tirage : sinon
  // le devis annoncerait un taux que la tentative ne respecterait pas.
  const perks = profile.rpgGuildId ? await loadGuildPerks(profile.rpgGuildId) : NO_GUILD_PERKS;

  const [items, worn] = await Promise.all([
    prisma.rpgItem.findMany({ where: { id: { in: ids } } }),
    getWornInstances(profile.id, ids),
  ]);
  const itemById = new Map(items.map((item) => [item.id, item]));
  const upgradeByItemId = new Map([...worn.values()].map((instance) => [instance.itemId, instance.upgrade]));

  const quotes: UpgradeQuote[] = [];
  for (const slot of unlockedSlots(profile.level)) {
    const itemId = profile[SLOT_ITEM_FIELD[slot]];
    if (!itemId) continue;
    const item = itemById.get(itemId);
    if (!item) continue;

    // Sans exemplaire forgé porté, c'est un exemplaire ordinaire : il part de zéro.
    const currentLevel = upgradeByItemId.get(itemId) ?? 0;
    quotes.push({
      slot,
      itemName: item.name,
      itemEmoji: item.emoji,
      currentLevel,
      maxed: currentLevel >= MAX_UPGRADE_LEVEL,
      cost: upgradeCost(item.price, currentLevel),
      successChance: forgeChance(currentLevel, perks.forgeSuccess),
    });
  }

  return quotes;
}

/**
 * Tente d'améliorer l'objet porté dans un emplacement.
 * Un échec ne détruit ni ne rétrograde l'objet : seules les pièces sont perdues.
 */
export async function upgradeEquipment(guildId: string, userId: string, slot: EquipmentSlot) {
  const profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
  });
  if (!profile) throw new LocalizedError((locale) => m.rpg_err_profile_missing({}, { locale }));

  const itemId = profile[SLOT_ITEM_FIELD[slot]];
  if (!itemId) throw new LocalizedError((locale) => m.rpg_err_slot_empty({}, { locale }));

  const item = await prisma.rpgItem.findUnique({ where: { id: itemId } });
  if (!item) throw new LocalizedError((locale) => m.rpg_err_equipped_missing({}, { locale }));

  // Un exemplaire ordinaire porté part de zéro : sa première réussite le détache de la
  // pile, les autres exemplaires du sac restant ordinaires.
  const instance = await getWornInstance(profile.id, itemId);

  const currentLevel = instance?.upgrade ?? 0;
  if (currentLevel >= MAX_UPGRADE_LEVEL) {
    throw new LocalizedError((locale) => m.rpg_err_upgrade_max({ item: item.name, max: MAX_UPGRADE_LEVEL }, { locale }));
  }

  const cost = upgradeCost(item.price, currentLevel);
  if (profile.balance < cost) {
    throw new LocalizedError((locale) => m.rpg_err_upgrade_cost({ cost, balance: profile.balance }, { locale }));
  }

  const perks = profile.rpgGuildId ? await loadGuildPerks(profile.rpgGuildId) : NO_GUILD_PERKS;
  const chance = forgeChance(currentLevel, perks.forgeSuccess);

  // Débit et tirage sous le même verrou : un double clic payait deux fois le même palier,
  // la seconde réussite étant ensuite écartée sans remboursement.
  const success = await prisma.$transaction(async (tx) => {
    await lockRpgProfile(tx, profile.id);
    const worn = await getWornInstance(profile.id, itemId, tx);
    const paid = (worn?.upgrade ?? 0) === currentLevel
      ? await tx.rpgProfile.updateMany({
        where: { id: profile.id, balance: { gte: cost }, [SLOT_ITEM_FIELD[slot]]: itemId },
        data: { balance: { decrement: cost } },
      })
      : { count: 0 };
    if (paid.count === 0) throw new LocalizedError((locale) => m.rpg_err_upgrade_failed({}, { locale }));

    if (Math.random() >= chance) return false;
    return writeWornProgression(tx, profile.id, itemId, (current) => ({ ...current, upgrade: currentLevel + 1 }));
  });

  return {
    success,
    itemName: item.name,
    itemEmoji: item.emoji,
    cost,
    newLevel: success ? currentLevel + 1 : currentLevel,
    successChance: chance,
  };
}

export type { RpgClassId };
