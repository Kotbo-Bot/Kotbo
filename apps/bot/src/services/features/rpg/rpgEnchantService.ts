/**
 * Autel d'enchantement : pose et retrait d'enchantements sur l'équipement porté.
 *
 * Même discipline que la forge : on n'écrit jamais de statistique, uniquement la liste
 * d'enchantements de l'instance d'objet. Le calcul final reste la responsabilité exclusive
 * de `getEffectiveStats`, et le catalogue (`rpgEnchantments.ts`) reste la seule source de
 * vérité sur ce que fait un enchantement.
 *
 * Coût d'une pose : un parchemin (objet de type `SCROLL`, obtenu en butin ou fabriqué) et
 * des pièces. Le parchemin est consommé même en cas d'échec, comme les pièces à la forge :
 * sans risque, l'autel ne serait qu'un bouton à cliquer jusqu'à la réussite.
 */

import prisma from '../../../utils/db.js';
import {
  enchantCapacity,
  formatEnchant,
  getEnchantment,
  type EnchantSlot,
  type EnchantStack,
  type RpgEnchantment,
} from './rpgEnchantments.js';
import { getWornInstance, getWornInstances, writeWornProgression } from './rpgItemInstanceService.js';
import { lockRpgProfile } from './rpgInventoryWrites.js';
import {
  SLOT_ITEM_FIELD,
  equippedItemIds,
  slotForItemType,
  unlockedSlots,
  type EquipmentSlot,
} from './rpgEquipment.js';
import { LocalizedError } from '../../../utils/userFacingError.js';
import { getRpgRules } from '../economyService.js';
import * as m from '../../../lib/paraglide/messages.js';

/** Type d'objet des parchemins d'enchantement. */
export const SCROLL_ITEM_TYPE = 'SCROLL';

/**
 * Coût en pièces d'une pose, par rareté du parchemin et par palier visé.
 * Le parchemin est la ressource rare ; les pièces empêchent seulement d'enchanter à
 * l'aveugle tout ce qui traîne dans le sac.
 */
const BASE_COST_BY_RARITY: Record<string, number> = {
  COMMON: 250,
  UNCOMMON: 500,
  RARE: 1_000,
  EPIC: 2_000,
  LEGENDARY: 3_500,
};

export function enchantCost(enchant: RpgEnchantment, tier: number): number {
  const base = BASE_COST_BY_RARITY[enchant.rarity] ?? 500;
  return Math.round(base * tier);
}

/**
 * Probabilité de réussite d'une pose. Le palier 1 est garanti ; au-delà, la difficulté
 * monte, sur le même principe que la forge.
 */
export function enchantSuccessChance(tier: number): number {
  if (tier <= 1) return 1;
  return Math.max(0.35, 1 - (tier - 1) * 0.2);
}

// ════════════════════════════════════════════════════════════════════════════
// LECTURE
// ════════════════════════════════════════════════════════════════════════════

export type EnchantedSlotView = {
  slot: EquipmentSlot;
  itemId: string;
  itemName: string;
  itemEmoji: string;
  rarity: string;
  enchants: (EnchantStack & { label: string })[];
  /** Emplacements d'enchantement offerts par la rareté de l'objet. */
  capacity: number;
  freeSlots: number;
};

export type ScrollView = {
  itemId: string;
  itemName: string;
  itemEmoji: string;
  quantity: number;
  enchantId: string;
  enchantName: string;
  enchantEmoji: string;
  enchantDescription: string;
  tier: number;
  /** Emplacements acceptant ce parchemin. */
  slots: EnchantSlot[];
  coinCost: number;
  successChance: number;
};

export type EnchantAltarState = {
  balance: number;
  pieces: EnchantedSlotView[];
  scrolls: ScrollView[];
};

/** État complet de l'autel : équipement porté, enchantements posés, parchemins détenus. */
export async function getEnchantAltarState(guildId: string, userId: string): Promise<EnchantAltarState> {
  const profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
  });
  if (!profile) return { balance: 0, pieces: [], scrolls: [] };

  const equippedIds = equippedItemIds(profile);

  const [items, instances, scrollEntries] = await Promise.all([
    equippedIds.length > 0
      ? prisma.rpgItem.findMany({ where: { id: { in: equippedIds } } })
      : Promise.resolve([]),
    getWornInstances(profile.id, equippedIds),
    prisma.rpgInventoryItem.findMany({
      where: {
        rpgProfileId: profile.id,
        quantity: { gte: 1 },
        item: { type: SCROLL_ITEM_TYPE, enchantId: { not: null } },
      },
      include: { item: true },
    }),
  ]);

  const itemById = new Map(items.map((item) => [item.id, item]));

  const pieces: EnchantedSlotView[] = [];
  for (const slot of unlockedSlots(profile.level)) {
    const itemId = profile[SLOT_ITEM_FIELD[slot]];
    if (!itemId) continue;
    const item = itemById.get(itemId);
    if (!item) continue;

    const enchants = instances.get(itemId)?.enchants ?? [];
    const capacity = enchantCapacity(item.rarity);

    pieces.push({
      slot,
      itemId,
      itemName: item.name,
      itemEmoji: item.emoji,
      rarity: item.rarity,
      enchants: enchants.map((stack) => ({ ...stack, label: formatEnchant(stack) })),
      capacity,
      freeSlots: Math.max(0, capacity - enchants.length),
    });
  }

  const scrolls: ScrollView[] = [];
  for (const entry of scrollEntries) {
    // Un parchemin dont l'enchantement a disparu du catalogue reste dans le sac mais ne
    // s'affiche plus : il n'y a rien à poser, et l'annoncer serait promettre un échec.
    const enchant = entry.item.enchantId ? getEnchantment(entry.item.enchantId) : null;
    if (!enchant) continue;

    const tier = Math.min(enchant.maxTier, Math.max(1, entry.item.enchantTier));
    scrolls.push({
      itemId: entry.item.id,
      itemName: entry.item.name,
      itemEmoji: entry.item.emoji,
      quantity: entry.quantity,
      enchantId: enchant.id,
      enchantName: enchant.name,
      enchantEmoji: enchant.emoji,
      enchantDescription: enchant.description,
      tier,
      slots: enchant.slots,
      coinCost: enchantCost(enchant, tier),
      successChance: enchantSuccessChance(tier),
    });
  }

  return { balance: profile.balance, pieces, scrolls };
}

// ════════════════════════════════════════════════════════════════════════════
// ÉCRITURE
// ════════════════════════════════════════════════════════════════════════════

export type ApplyEnchantResult = {
  success: boolean;
  slot: EquipmentSlot;
  itemName: string;
  itemEmoji: string;
  enchantName: string;
  enchantEmoji: string;
  tier: number;
  /** Palier précédent du même enchantement, 0 s'il s'agit d'une première pose. */
  previousTier: number;
  coinCost: number;
  successChance: number;
  scrollName: string;
};

/**
 * Pose un parchemin sur l'objet porté dans un emplacement.
 *
 * Trois règles portent tout l'équilibre :
 *  - un enchantement déjà posé ne peut être que RENFORCÉ, jamais dupliqué ni rétrogradé ;
 *  - un objet n'accepte pas plus d'enchantements distincts que sa rareté n'en offre ;
 *  - un échec consomme le parchemin et les pièces sans rien retirer de ce qui est posé.
 */
export async function applyEnchantScroll(
  guildId: string,
  userId: string,
  slot: EquipmentSlot,
  scrollItemId: string,
): Promise<ApplyEnchantResult> {
  const profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
  });
  if (!profile) throw new LocalizedError((locale) => m.rpg_err_profile_missing({}, { locale }));

  const itemId = profile[SLOT_ITEM_FIELD[slot]];
  if (!itemId) throw new LocalizedError((locale) => m.rpg_err_slot_empty({}, { locale }));

  const [item, scrollEntry] = await Promise.all([
    prisma.rpgItem.findUnique({ where: { id: itemId } }),
    prisma.rpgInventoryItem.findUnique({
      where: { rpgProfileId_itemId: { rpgProfileId: profile.id, itemId: scrollItemId } },
      include: { item: true },
    }),
  ]);

  if (!item) throw new LocalizedError((locale) => m.rpg_err_equipped_missing({}, { locale }));
  if (!scrollEntry || scrollEntry.quantity <= 0) throw new LocalizedError((locale) => m.rpg_err_scroll_not_owned({}, { locale }));

  const scroll = scrollEntry.item;
  if (scroll.type !== SCROLL_ITEM_TYPE || !scroll.enchantId) {
    throw new LocalizedError((locale) => m.rpg_err_scroll_invalid({}, { locale }));
  }

  const enchant = getEnchantment(scroll.enchantId);
  if (!enchant) throw new LocalizedError((locale) => m.rpg_err_enchant_gone({}, { locale }));

  // L'emplacement de l'objet doit figurer dans ceux acceptés par l'enchantement : c'est la
  // seule barrière qui empêche de poser « Rempart » sur une épée.
  const itemSlot = slotForItemType(item.type);
  if (!itemSlot || !enchant.slots.includes(itemSlot)) {
    throw new LocalizedError((locale) => m.rpg_err_enchant_wrong_slot({ enchant: enchant.name, item: item.name }, { locale }));
  }

  // Un exemplaire ordinaire porté n'a encore aucun enchantement : la première pose le
  // détache de la pile, les autres exemplaires du sac restant ordinaires.
  const instance = (await getWornInstance(profile.id, itemId)) ?? { upgrade: 0, enchants: [] as EnchantStack[] };
  const existing = instance.enchants.find((stack) => stack.id === enchant.id) ?? null;
  const previousTier = existing?.tier ?? 0;
  const tier = Math.min(enchant.maxTier, Math.max(1, scroll.enchantTier));

  if (existing && tier <= previousTier) {
    throw new LocalizedError((locale) => m.rpg_err_enchant_already({ item: item.name, enchant: enchant.name }, { locale }));
  }

  const capacity = enchantCapacity(item.rarity);
  if (!existing && instance.enchants.length >= capacity) {
    throw new LocalizedError((locale) => m.rpg_err_enchant_no_slot({ item: item.name, capacity }, { locale }));
  }

  const coinCost = enchantCost(enchant, tier);
  if (profile.balance < coinCost) {
    throw new LocalizedError((locale) => m.rpg_err_enchant_cost({ cost: coinCost, balance: profile.balance }, { locale }));
  }

  const successChance = enchantSuccessChance(tier);
  /** Enchantements après la pose, ou `null` quand elle n'apporterait plus rien. */
  const enchanted = (current: EnchantStack[]): EnchantStack[] | null => {
    const held = current.find((stack) => stack.id === enchant.id);
    if (held) return held.tier >= tier ? null : current.map((stack) => (stack === held ? { ...stack, tier } : stack));
    return current.length >= capacity ? null : [...current, { id: enchant.id, tier }];
  };

  // Paiement, tirage et pose sous le même verrou : un double clic payait deux fois la même
  // pose. Lever annule tout, le débit comme le parchemin.
  const success = await prisma.$transaction(async (tx) => {
    await lockRpgProfile(tx, profile.id);
    const worn = await getWornInstance(profile.id, itemId, tx);
    if (!enchanted(worn?.enchants ?? [])) throw new LocalizedError((locale) => m.rpg_err_enchant_failed({}, { locale }));

    const paid = await tx.rpgProfile.updateMany({
      where: { id: profile.id, balance: { gte: coinCost }, [SLOT_ITEM_FIELD[slot]]: itemId },
      data: { balance: { decrement: coinCost } },
    });
    if (paid.count === 0) throw new LocalizedError((locale) => m.rpg_err_enchant_failed({}, { locale }));

    const consumed = await tx.rpgInventoryItem.updateMany({
      where: { id: scrollEntry.id, quantity: { gte: 1 } },
      data: { quantity: { decrement: 1 } },
    });
    if (consumed.count === 0) throw new LocalizedError((locale) => m.rpg_err_enchant_failed({}, { locale }));
    await tx.rpgInventoryItem.deleteMany({ where: { id: scrollEntry.id, quantity: { lte: 0 } } });

    if (Math.random() >= successChance) return false;
    return writeWornProgression(tx, profile.id, itemId, (current) => {
      const enchants = enchanted(current.enchants);
      return enchants && { ...current, enchants };
    });
  });

  return {
    success,
    slot,
    itemName: item.name,
    itemEmoji: item.emoji,
    enchantName: enchant.name,
    enchantEmoji: enchant.emoji,
    tier,
    previousTier,
    coinCost,
    successChance,
    scrollName: scroll.name,
  };
}

/**
 * Retire un enchantement pour libérer un emplacement. Le parchemin n'est pas rendu :
 * c'est un renoncement payant, pas une reprise.
 */
export async function removeEnchant(
  guildId: string,
  userId: string,
  slot: EquipmentSlot,
  enchantId: string,
): Promise<{ itemName: string; itemEmoji: string; enchantName: string; coinCost: number }> {
  // Coût du retrait réglé par serveur (`disenchantCost`), pour libérer un emplacement.
  const [profile, { disenchantCost }] = await Promise.all([
    prisma.rpgProfile.findUnique({ where: { guildId_userId: { guildId, userId } } }),
    getRpgRules(guildId),
  ]);
  if (!profile) throw new LocalizedError((locale) => m.rpg_err_profile_missing({}, { locale }));

  const itemId = profile[SLOT_ITEM_FIELD[slot]];
  if (!itemId) throw new LocalizedError((locale) => m.rpg_err_slot_empty({}, { locale }));

  const [item, current] = await Promise.all([
    prisma.rpgItem.findUnique({ where: { id: itemId } }),
    getWornInstance(profile.id, itemId),
  ]);

  if (!item) throw new LocalizedError((locale) => m.rpg_err_equipped_missing({}, { locale }));

  const enchant = getEnchantment(enchantId);
  if (!enchant) throw new LocalizedError((locale) => m.rpg_err_enchant_gone({}, { locale }));

  if (!current || !current.enchants.some((stack) => stack.id === enchantId)) {
    throw new LocalizedError((locale) => m.rpg_err_enchant_not_on({ item: item.name, enchant: enchant.name }, { locale }));
  }

  if (profile.balance < disenchantCost) {
    throw new LocalizedError((locale) => m.rpg_err_disenchant_cost({ cost: disenchantCost, balance: profile.balance }, { locale }));
  }

  // Relu sous verrou avant de payer : un double clic payait deux fois le même retrait.
  // Un exemplaire qui perd son dernier enchantement sans être forgé redevient ordinaire.
  await prisma.$transaction(async (tx) => {
    await lockRpgProfile(tx, profile.id);
    const worn = await getWornInstance(profile.id, itemId, tx);
    const paid = worn?.enchants.some((stack) => stack.id === enchantId)
      ? await tx.rpgProfile.updateMany({
        where: { id: profile.id, balance: { gte: disenchantCost } },
        data: { balance: { decrement: disenchantCost } },
      })
      : { count: 0 };
    if (paid.count === 0) throw new LocalizedError((locale) => m.rpg_err_disenchant_failed({}, { locale }));

    await writeWornProgression(tx, profile.id, itemId, (current) => ({
      ...current,
      enchants: current.enchants.filter((stack) => stack.id !== enchantId),
    }));
  });

  return {
    itemName: item.name,
    itemEmoji: item.emoji,
    enchantName: enchant.name,
    coinCost: disenchantCost,
  };
}
