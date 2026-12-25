import prisma, { prismaRead } from '../../utils/db.js';
import { withoutCoinGain } from '../analytics/coinGainTracking.js';
import { logger } from '../../utils/logger.js';
import { publishGuildSignal } from '../site/siteLive.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { equippedItemIds } from '../features/rpg/rpgEquipment.js';
import type { MarketplaceListing, Prisma, RpgItem } from '@prisma/client';
import { marketSettings, type MarketSettings } from '@kotbo/shared';
import {
  extendedExpiry,
  LISTING_PRICE_RANGE,
  marketplaceTax,
  minimumBid,
  SUGGESTED_PRICE_WINDOW_DAYS,
  suggestedUnitPrice,
  type SuggestedPrice,
  unitPriceAllowed,
} from './marketplacePolicy.js';
import { parseEnchants } from '../features/rpg/rpgEnchantments.js';
import {
  addInventoryQuantity,
  addItemInstance,
  freePlainCopies,
  lockRpgProfile,
  takeInventoryQuantity,
  takeItemInstance,
} from '../features/rpg/rpgInventoryWrites.js';
import { LocalizedError } from '../../utils/userFacingError.js';
import * as m from '../../lib/paraglide/messages.js';
import { notifyMarket } from './marketplaceNotifier.js';

class MarketplacePurchaseError extends LocalizedError {}

/** Refus d'une opération du marché : `error` pour les appels en français, `reason` pour traduire. */
function marketFailure(reason: LocalizedError) {
  return { success: false, error: reason.message, reason };
}

/**
 * Réglages du marché, lus dans la transaction qui les applique : un réglage changé depuis le
 * dashboard vaut pour l'opération suivante, jamais à moitié d'une opération en cours.
 */
async function readMarketSettings(tx: Prisma.TransactionClient, guildId: string): Promise<MarketSettings> {
  return marketSettings(await tx.economyConfig.findUnique({ where: { guildId } }));
}

/** Rend sa mise à un enchérisseur qui n'aura pas l'objet. */
async function refundBid(tx: Prisma.TransactionClient, guildId: string, userId: string, amount: number): Promise<void> {
  await withoutCoinGain(() => tx.rpgProfile.updateMany({
    where: { guildId, userId },
    data: { balance: { increment: amount } },
  }));
}

/** L'annonce désigne son objet sans relation en base : il a pu être supprimé du catalogue depuis. */
async function itemExists(tx: Prisma.TransactionClient, itemId: string): Promise<boolean> {
  return (await tx.rpgItem.findUnique({ where: { id: itemId }, select: { id: true } })) !== null;
}

/**
 * Remet à un joueur ce que contenait une annonce : un exemplaire forgé garde sa progression,
 * des exemplaires ordinaires rejoignent sa pile. Un objet supprimé du catalogue n'est pas
 * remis (`false`) : l'écriture échouerait, et avec elle le remboursement et la fermeture de l'annonce.
 */
async function deliverListing(
  tx: Prisma.TransactionClient,
  rpgProfileId: string,
  listing: { itemId: string; quantity: number; upgrade?: number | null; enchants?: unknown },
): Promise<boolean> {
  if (!(await itemExists(tx, listing.itemId))) {
    logger.warn('Marketplace', `Objet ${listing.itemId} supprimé du catalogue : non remis.`);
    return false;
  }
  const progression = { upgrade: listing.upgrade ?? 0, enchants: parseEnchants(listing.enchants) };
  if (progression.upgrade > 0 || progression.enchants.length > 0) {
    for (let copy = 0; copy < listing.quantity; copy++) {
      await addItemInstance(tx, rpgProfileId, listing.itemId, progression);
    }
    return true;
  }
  await addInventoryQuantity(tx, rpgProfileId, listing.itemId, listing.quantity);
  return true;
}

export async function attachItemsToListings<T extends { itemId: string }>(listings: T[]) {
  const itemIds = [...new Set(listings.map((listing) => listing.itemId))];
  const items = itemIds.length > 0
    ? await prismaRead.rpgItem.findMany({
        where: { id: { in: itemIds } },
        select: { id: true, name: true, emoji: true },
      })
    : [];
  const itemsById = new Map(items.map((item) => [item.id, item]));

  return listings.map((listing) => ({
    ...listing,
    item: itemsById.get(listing.itemId) ?? null,
  }));
}

/**
 * Met en vente des exemplaires ordinaires, ou UN exemplaire forgé désigné par `instanceId`.
 * L'exemplaire forgé part avec sa progression, que l'acheteur reçoit telle quelle.
 */
export async function createListing(guildId: string, sellerId: string, data: {
  itemId: string;
  instanceId?: string;
  quantity: number;
  price: number;
  type: 'FIXED_PRICE' | 'AUCTION';
  /** Achat immédiat d'une enchère, pour tout le lot. */
  buyoutPrice?: number | null;
  durationHours?: number;
}): Promise<{ success: boolean; error?: string; reason?: LocalizedError; listing?: MarketplaceListing }> {
  const quantity = data.instanceId ? 1 : Math.trunc(Number(data.quantity));
  if (!Number.isFinite(quantity) || quantity < 1) {
    return marketFailure(new MarketplacePurchaseError((locale) => m.mkt_err_quantity_min({}, { locale })));
  }
  if (!Number.isSafeInteger(data.price) || data.price < LISTING_PRICE_RANGE.min || data.price > LISTING_PRICE_RANGE.max) {
    return marketFailure(new MarketplacePurchaseError((locale) => m.mkt_err_price_range({ min: LISTING_PRICE_RANGE.min, max: LISTING_PRICE_RANGE.max }, { locale })));
  }

  const buyoutPrice = data.type === 'AUCTION' ? data.buyoutPrice ?? null : null;
  if (buyoutPrice !== null && (!Number.isSafeInteger(buyoutPrice) || buyoutPrice <= data.price || buyoutPrice > LISTING_PRICE_RANGE.max)) {
    return marketFailure(new MarketplacePurchaseError((locale) => m.mkt_err_buyout_range({ min: data.price + 1, max: LISTING_PRICE_RANGE.max }, { locale })));
  }

  try {
    const listing = await prisma.$transaction(async (tx) => {
      const settings = await readMarketSettings(tx, guildId);
      if (settings.marketBlockedItemIds.includes(data.itemId)) {
        throw new MarketplacePurchaseError((locale) => m.mkt_err_item_blocked({}, { locale }));
      }
      if (![data.price, buyoutPrice ?? data.price].every((total) => unitPriceAllowed(total, quantity, settings))) {
        throw new MarketplacePurchaseError((locale) => m.mkt_err_unit_price_range({ min: settings.marketMinUnitPrice, max: settings.marketMaxUnitPrice }, { locale }));
      }

      const found = await tx.rpgProfile.findUnique({
        where: { guildId_userId: { guildId, userId: sellerId } },
        select: { id: true },
      });
      if (!found) throw new MarketplacePurchaseError((locale) => m.rpg_err_profile_missing({}, { locale }));

      // Sous verrou : l'objet a pu être équipé depuis une autre fenêtre entre-temps.
      await lockRpgProfile(tx, found.id);
      const profile = await tx.rpgProfile.findUniqueOrThrow({ where: { id: found.id } });

      if (settings.marketMaxListings > 0) {
        const open = await tx.marketplaceListing.count({ where: { guildId, sellerId, status: 'ACTIVE', expiresAt: { gt: new Date() } } });
        if (open >= settings.marketMaxListings) {
          throw new MarketplacePurchaseError((locale) => m.mkt_err_too_many_listings({ max: settings.marketMaxListings }, { locale }));
        }
      }

      let progression = { upgrade: 0, enchants: [] as ReturnType<typeof parseEnchants> };
      if (data.instanceId) {
        // Un exemplaire forgé se vend seul et désigné : l'exemplaire porté est refusé.
        const copy = await takeItemInstance(tx, profile.id, data.instanceId).catch((error: unknown) => {
          throw error instanceof LocalizedError ? new MarketplacePurchaseError(error.translate) : error;
        });
        if (!copy || copy.item.id !== data.itemId) throw new MarketplacePurchaseError((locale) => m.rpg_err_copy_not_in_inventory({}, { locale }));
        progression = { upgrade: copy.upgrade, enchants: copy.enchants };
      } else {
        // Seuls des exemplaires ordinaires que le vendeur ne porte pas partent en vente : un
        // exemplaire forgé garde sa progression et ne se confond pas avec la pile.
        if ((await freePlainCopies(tx, profile.id, data.itemId)) < quantity) {
          throw equippedItemIds(profile).includes(data.itemId)
            ? new MarketplacePurchaseError((locale) => m.mkt_err_sell_equipped({}, { locale }))
            : new MarketplacePurchaseError((locale) => m.mkt_err_sell_not_enough_plain({}, { locale }));
        }
        const taken = await takeInventoryQuantity(tx, profile.id, data.itemId, quantity);
        if (!taken) throw new MarketplacePurchaseError((locale) => m.mkt_err_sell_not_enough({}, { locale }));
      }

      const hours = Math.min(settings.marketMaxDurationHours, Math.max(1, Math.trunc(data.durationHours ?? 24)));
      return tx.marketplaceListing.create({
        data: {
          guildId,
          sellerId,
          itemId: data.itemId,
          quantity,
          price: data.price,
          type: data.type,
          buyoutPrice,
          expiresAt: new Date(Date.now() + hours * 3_600_000),
          upgrade: progression.upgrade,
          enchants: progression.enchants,
        },
      });
    });

    publishGuildSignal(guildId, 'module:marketplace');
    notifyMarket({ kind: 'LISTED', listing });
    return { success: true, listing };
  } catch (error) {
    if (error instanceof MarketplacePurchaseError) return marketFailure(error);
    throw error;
  }
}

/** Achète une annonce à prix fixe, ou une enchère à son prix d'achat immédiat. */
export async function buyListing(
  guildId: string,
  buyerId: string,
  listingId: string,
): Promise<{
  success: boolean;
  error?: string;
  reason?: LocalizedError;
  /** Details de l'annonce achetee, utilises pour le message de confirmation. */
  listing?: { itemId: string; quantity: number; price: number; sellerId: string; tax: number };
}> {
  try {
    const purchased = await prisma.$transaction(async (tx) => {
      const listing = await tx.marketplaceListing.findFirst({
        where: { id: listingId, guildId, status: 'ACTIVE' },
      });
      const price = listing?.type === 'AUCTION' ? listing.buyoutPrice : listing?.price;

      if (!listing || !price) throw new MarketplacePurchaseError((locale) => m.mkt_err_listing_gone_or_sold({}, { locale }));
      if (listing.sellerId === buyerId) {
        throw new MarketplacePurchaseError((locale) => m.mkt_err_own_listing_buy({}, { locale }));
      }
      if (listing.expiresAt < new Date()) {
        throw new MarketplacePurchaseError((locale) => m.mkt_err_listing_expired({}, { locale }));
      }

      const buyerProfile = await tx.rpgProfile.findUnique({
        where: { guildId_userId: { guildId, userId: buyerId } },
        select: { id: true },
      });
      if (!buyerProfile) throw new MarketplacePurchaseError((locale) => m.mkt_err_funds({}, { locale }));

      // Sans objet à livrer ou sans personne à payer, la vente ne peut pas se conclure.
      const sellerProfile = await tx.rpgProfile.findUnique({
        where: { guildId_userId: { guildId, userId: listing.sellerId } },
        select: { id: true },
      });
      if (!sellerProfile || !(await itemExists(tx, listing.itemId))) {
        throw new MarketplacePurchaseError((locale) => m.mkt_err_listing_gone_or_sold({}, { locale }));
      }

      const claimed = await tx.marketplaceListing.updateMany({
        where: { id: listingId, guildId, status: 'ACTIVE', currentBid: listing.currentBid, bidderId: listing.bidderId },
        data: { status: 'SOLD' },
      });
      if (claimed.count === 0) {
        throw new MarketplacePurchaseError((locale) => m.mkt_err_listing_gone_or_sold({}, { locale }));
      }

      // Avant le débit : l'acheteur est peut-être le meilleur enchérisseur, et sa mise compte.
      const { bidderId, currentBid } = listing;
      if (bidderId && currentBid) await refundBid(tx, guildId, bidderId, currentBid);

      const debited = await tx.rpgProfile.updateMany({
        where: { id: buyerProfile.id, balance: { gte: price } },
        data: { balance: { decrement: price } },
      });
      if (debited.count === 0) throw new MarketplacePurchaseError((locale) => m.mkt_err_funds({}, { locale }));

      // L'acheteur paie le prix affiché ; le vendeur touche ce prix moins la taxe du marché.
      const tax = marketplaceTax(price, (await readMarketSettings(tx, guildId)).marketplaceTaxPercent);
      await withoutCoinGain(() => tx.rpgProfile.update({
        where: { id: sellerProfile.id },
        data: { balance: { increment: price - tax } },
      }));
      await deliverListing(tx, buyerProfile.id, listing);
      await tx.marketplaceTransaction.create({
        data: {
          guildId,
          listingId,
          sellerId: listing.sellerId,
          buyerId,
          itemId: listing.itemId,
          quantity: listing.quantity,
          price,
          tax,
          upgrade: listing.upgrade ?? 0,
        },
      });

      return {
        itemId: listing.itemId,
        quantity: listing.quantity,
        price,
        sellerId: listing.sellerId,
        tax,
        upgrade: listing.upgrade ?? 0,
        outbid: bidderId && currentBid && bidderId !== buyerId ? { userId: bidderId, amount: currentBid } : null,
      };
    });

    publishGuildSignal(guildId, 'module:marketplace');
    notifyMarket({ kind: 'SOLD', guildId, buyerId, sale: purchased });
    if (purchased.outbid) notifyMarket({ kind: 'BID_LOST', guildId, item: purchased, ...purchased.outbid });
    return { success: true, listing: purchased };
  } catch (error) {
    if (error instanceof MarketplacePurchaseError) return marketFailure(error);
    throw error;
  }
}

/**
 * Pose une enchère : débite le nouvel enchérisseur et rend sa mise au précédent.
 *
 * Tout tient dans une transaction, sur le même patron que l'achat à prix fixe juste
 * au-dessus. Le remboursement du précédent se faisait auparavant dehors et *avant* le
 * débit : un incident entre les deux lui rendait sa mise sans lui retirer sa place, et
 * l'enchère suivante le remboursait une seconde fois.
 *
 * La lecture passe par la base primaire et non la réplique : c'est une décision d'écriture,
 * et une réplique en retard ferait accepter une enchère déjà dépassée.
 */
export async function placeBid(
  guildId: string,
  bidderId: string,
  listingId: string,
  amount: number,
): Promise<{ success: boolean; error?: string; reason?: LocalizedError; listing?: { itemId: string } }> {
  try {
    const listing = await prisma.$transaction(async (tx) => {
      const current = await tx.marketplaceListing.findFirst({
        where: { id: listingId, guildId, status: 'ACTIVE', type: 'AUCTION' },
      });

      if (!current) throw new MarketplacePurchaseError((locale) => m.mkt_err_auction_missing({}, { locale }));
      if (current.sellerId === bidderId) {
        throw new MarketplacePurchaseError((locale) => m.mkt_err_own_listing_bid({}, { locale }));
      }
      if (current.expiresAt < new Date()) throw new MarketplacePurchaseError((locale) => m.mkt_err_auction_expired({}, { locale }));

      const settings = await readMarketSettings(tx, guildId);
      const minBid = minimumBid(current.price, current.currentBid, settings.marketBidStepPercent);
      if (current.buyoutPrice && Math.max(amount, minBid) >= current.buyoutPrice) {
        const buyout = current.buyoutPrice;
        throw new MarketplacePurchaseError((locale) => m.mkt_err_bid_buyout({ price: buyout }, { locale }));
      }
      if (amount < minBid) {
        throw new MarketplacePurchaseError((locale) => m.mkt_err_bid_min({ min: minBid }, { locale }));
      }

      // L'annonce doit être restée dans l'état qui a servi à décider. Sans cette
      // condition, deux enchères simultanées passent le contrôle ensemble, se débitent
      // toutes les deux, et la seconde écrase la première - dont la mise n'est alors
      // rendue par personne.
      const claimed = await tx.marketplaceListing.updateMany({
        where: {
          id: listingId,
          status: 'ACTIVE',
          currentBid: current.currentBid,
          bidderId: current.bidderId,
        },
        data: {
          currentBid: amount,
          bidderId,
          expiresAt: extendedExpiry(current.expiresAt, new Date(), settings.marketAntiSnipeMin),
        },
      });
      if (claimed.count === 0) {
        throw new MarketplacePurchaseError((locale) => m.mkt_err_outbid({}, { locale }));
      }

      // Débit conditionnel, comme à l'achat : un solde lu puis décrémenté sans garde peut
      // passer sous zéro entre les deux.
      const debited = await tx.rpgProfile.updateMany({
        where: { guildId, userId: bidderId, balance: { gte: amount } },
        data: { balance: { decrement: amount } },
      });
      if (debited.count === 0) throw new MarketplacePurchaseError((locale) => m.mkt_err_funds({}, { locale }));

      const { bidderId: outbidId, currentBid: outbidAmount } = current;
      if (outbidId && outbidAmount) await refundBid(tx, guildId, outbidId, outbidAmount);

      return {
        itemId: current.itemId,
        upgrade: current.upgrade,
        quantity: current.quantity,
        outbid: outbidId && outbidAmount && outbidId !== bidderId ? { userId: outbidId, amount: outbidAmount } : null,
      };
    });

    publishGuildSignal(guildId, 'module:marketplace');
    if (listing.outbid) notifyMarket({ kind: 'OUTBID', guildId, item: listing, ...listing.outbid });
    return { success: true, listing };
  } catch (error) {
    if (error instanceof MarketplacePurchaseError) return marketFailure(error);
    throw error;
  }
}

/** Qui retire l'annonce : son vendeur, ou le staff depuis le dashboard. */
type Withdrawer = { sellerId: string } | 'STAFF';

/**
 * Retire une annonce : l'objet revient au vendeur, la mise en cours à l'enchérisseur.
 *
 * L'annonce est réclamée avant tout mouvement. Sans ça, deux clics sur « annuler » -
 * l'annonce n'étant fermée qu'à la fin - rendaient l'objet deux fois et remboursaient
 * l'enchérisseur deux fois : une duplication d'objet à la portée d'un double-clic.
 */
async function withdrawListing(guildId: string, listingId: string, by: Withdrawer) {
  const withdrawn = await prisma.$transaction(async (tx) => {
    const listing = await tx.marketplaceListing.findFirst({
      where: { id: listingId, guildId, status: 'ACTIVE', ...(by === 'STAFF' ? {} : { sellerId: by.sellerId }) },
    });
    if (!listing) throw new MarketplacePurchaseError((locale) => m.mkt_err_listing_missing({}, { locale }));

    const { bidderId, currentBid } = listing;
    if (by !== 'STAFF' && bidderId && (await readMarketSettings(tx, guildId)).marketLockBidAuctions) {
      throw new MarketplacePurchaseError((locale) => m.mkt_err_withdraw_has_bids({}, { locale }));
    }

    // L'offre lue est celle qu'on rembourse : une offre arrivée entre-temps fait échouer le retrait.
    const claimed = await tx.marketplaceListing.updateMany({
      where: { id: listingId, status: 'ACTIVE', currentBid, bidderId },
      data: { status: 'CANCELLED' },
    });
    if (claimed.count === 0) throw new MarketplacePurchaseError((locale) => m.mkt_err_listing_missing({}, { locale }));

    if (bidderId && currentBid) await refundBid(tx, guildId, bidderId, currentBid);

    const seller = await tx.rpgProfile.findUnique({
      where: { guildId_userId: { guildId, userId: listing.sellerId } },
      select: { id: true },
    });
    if (seller) await deliverListing(tx, seller.id, listing);

    return listing;
  });

  publishGuildSignal(guildId, 'module:marketplace');
  if (withdrawn.bidderId && withdrawn.currentBid) {
    notifyMarket({ kind: 'BID_LOST', guildId, item: withdrawn, userId: withdrawn.bidderId, amount: withdrawn.currentBid });
  }
  return withdrawn;
}

export async function cancelListing(
  guildId: string,
  userId: string,
  listingId: string,
): Promise<{ success: boolean; error?: string; reason?: LocalizedError; listing?: { itemId: string } }> {
  try {
    return { success: true, listing: await withdrawListing(guildId, listingId, { sellerId: userId }) };
  } catch (error) {
    if (error instanceof MarketplacePurchaseError) return marketFailure(error);
    throw error;
  }
}

/** Retrait par le staff, enchère en cours comprise. `null` si l'annonce est déjà close. */
export async function moderateListing(guildId: string, listingId: string, reason: string | null): Promise<MarketplaceListing | null> {
  try {
    const listing = await withdrawListing(guildId, listingId, 'STAFF');
    notifyMarket({ kind: 'REMOVED', guildId, item: listing, userId: listing.sellerId, reason });
    return listing;
  } catch (error) {
    if (error instanceof MarketplacePurchaseError) return null;
    throw error;
  }
}

type ExpiredListing = {
  id: string;
  guildId: string;
  sellerId: string;
  bidderId: string | null;
  currentBid: number | null;
  itemId: string;
  quantity: number;
  upgrade?: number | null;
  enchants?: unknown;
};

/**
 * Ferme une annonce expirée, si elle est restée telle que le cycle l'a lue. Une offre de
 * dernière minute change l'enchérisseur et repousse la fin : la solder sur l'ancienne lecture
 * donnerait l'objet au perdant et garderait la mise du gagnant.
 */
async function claimExpired(tx: Prisma.TransactionClient, listing: ExpiredListing, status: 'SOLD' | 'EXPIRED'): Promise<boolean> {
  const { count } = await tx.marketplaceListing.updateMany({
    where: {
      id: listing.id,
      status: 'ACTIVE',
      currentBid: listing.currentBid,
      bidderId: listing.bidderId,
      expiresAt: { lte: new Date() },
    },
    data: { status },
  });
  return count > 0;
}

/**
 * Solde une enchère remportée : le vendeur touche la mise moins la taxe du marché, l'acheteur reçoit l'objet.
 *
 * Le tout dans une transaction, réclamation de l'annonce comprise : un simple `update` du
 * statut laissait deux passages du cycle payer le vendeur deux fois, et la remise de
 * l'objet, faite après coup, pouvait échouer sur un acheteur qui avait déjà payé.
 */
async function settleAuction(listing: ExpiredListing & { bidderId: string; currentBid: number }): Promise<void> {
  const tax = await prisma.$transaction(async (tx) => {
    if (!(await claimExpired(tx, listing, 'SOLD'))) return null;

    const [seller, buyer] = await Promise.all([
      tx.rpgProfile.findUnique({
        where: { guildId_userId: { guildId: listing.guildId, userId: listing.sellerId } },
        select: { id: true },
      }),
      tx.rpgProfile.findUnique({
        where: { guildId_userId: { guildId: listing.guildId, userId: listing.bidderId } },
        select: { id: true },
      }),
    ]);

    // Vendeur ou objet disparu : la vente ne peut pas se conclure. La mise revient à
    // l'enchérisseur plutôt que de rester gelée, et l'annonce se ferme au lieu d'être
    // reprise en échec à chaque tour du cycle.
    if (!seller || !(await itemExists(tx, listing.itemId))) {
      await refundBid(tx, listing.guildId, listing.bidderId, listing.currentBid);
      await tx.marketplaceListing.updateMany({ where: { id: listing.id }, data: { status: 'EXPIRED' } });
      logger.warn('Marketplace', `Vendeur ou objet introuvable pour l'enchère ${listing.id} : mise rendue.`);
      return null;
    }

    const retained = marketplaceTax(listing.currentBid, (await readMarketSettings(tx, listing.guildId)).marketplaceTaxPercent);
    await withoutCoinGain(() => tx.rpgProfile.update({
      where: { id: seller.id },
      data: { balance: { increment: listing.currentBid - retained } },
    }));

    if (buyer) {
      await deliverListing(tx, buyer.id, listing);
    } else {
      // L'acheteur a payé au moment d'enchérir : sans profil, l'objet n'a nulle part où
      // aller, mais la vente reste due au vendeur.
      logger.warn('Marketplace', `Acheteur introuvable pour l'enchère ${listing.id} : objet non remis.`);
    }

    await tx.marketplaceTransaction.create({
      data: {
        guildId: listing.guildId,
        listingId: listing.id,
        sellerId: listing.sellerId,
        buyerId: listing.bidderId,
        itemId: listing.itemId,
        quantity: listing.quantity,
        price: listing.currentBid,
        tax: retained,
        upgrade: listing.upgrade ?? 0,
      },
    });
    return retained;
  });
  if (tax === null) return;

  const { guildId, bidderId, currentBid, itemId, quantity, sellerId } = listing;
  const upgrade = listing.upgrade ?? 0;
  notifyMarket({ kind: 'SOLD', guildId, buyerId: bidderId, sale: { itemId, quantity, upgrade, sellerId, price: currentBid, tax } });
  notifyMarket({ kind: 'WON', guildId, item: { itemId, quantity, upgrade }, userId: bidderId, amount: currentBid });
}

/** Rend l'objet à son vendeur et la mise en cours à l'enchérisseur. `false` si rien n'a été rendu au vendeur. */
async function returnListingToSeller(listing: ExpiredListing): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    if (!(await claimExpired(tx, listing, 'EXPIRED'))) return false;

    const { bidderId, currentBid } = listing;
    if (bidderId && currentBid) await refundBid(tx, listing.guildId, bidderId, currentBid);

    const seller = await tx.rpgProfile.findUnique({
      where: { guildId_userId: { guildId: listing.guildId, userId: listing.sellerId } },
      select: { id: true },
    });
    if (!seller) {
      logger.warn('Marketplace', `Vendeur introuvable pour l'annonce ${listing.id} : objet non rendu.`);
      return false;
    }

    return deliverListing(tx, seller.id, listing);
  });
}

/**
 * Ferme les annonces d'objets supprimés du catalogue. Il n'y a plus rien à rendre au vendeur,
 * mais chaque mise revient à son enchérisseur, sans attendre l'expiration.
 */
export async function closeListingsOfDeletedItems(items: { id: string; name: string }[]): Promise<void> {
  const names = new Map(items.map((item) => [item.id, item.name]));
  const listings = await prisma.marketplaceListing.findMany({ where: { itemId: { in: [...names.keys()] }, status: 'ACTIVE' } });

  for (const listing of listings) {
    const { guildId, bidderId, currentBid } = listing;
    try {
      const closed = await prisma.$transaction(async (tx) => {
        // Une offre arrivée depuis la lecture laisse l'annonce au cycle d'expiration, qui remboursera la bonne mise.
        const { count } = await tx.marketplaceListing.updateMany({
          where: { id: listing.id, status: 'ACTIVE', currentBid, bidderId },
          data: { status: 'CANCELLED' },
        });
        if (count > 0 && bidderId && currentBid) await refundBid(tx, guildId, bidderId, currentBid);
        return count > 0;
      });
      if (closed && bidderId && currentBid) {
        notifyMarket({ kind: 'BID_LOST', guildId, item: { ...listing, name: names.get(listing.itemId) }, userId: bidderId, amount: currentBid });
      }
    } catch (error) {
      logger.error('Marketplace', `Annonce ${listing.id} d'un objet supprimé non fermée :`, error);
    }
  }
  for (const guildId of new Set(listings.map((listing) => listing.guildId))) publishGuildSignal(guildId, 'module:marketplace');
}

/**
 * Ferme toutes les annonces d'un serveur dont les profils viennent d'être effacés. Rien n'est
 * rendu : un objet ou une mise d'avant la remise à zéro n'a pas à revenir après elle.
 */
export async function closeListingsAfterReset(guildId: string): Promise<void> {
  await prisma.marketplaceListing.updateMany({ where: { guildId, status: 'ACTIVE' }, data: { status: 'CANCELLED' } });
  publishGuildSignal(guildId, 'module:marketplace');
}

export async function processExpiredListings(guildId?: string): Promise<void> {
  const expired = await prisma.marketplaceListing.findMany({
    where: {
      status: 'ACTIVE',
      expiresAt: { lt: new Date() },
      ...(guildId ? { guildId } : {}),
    },
  });

  for (const listing of expired) {
    try {
      // Marché coupé : aucune vente ne se conclut, mais chacun reprend son bien. Laisser
      // l'annonce en l'état gelait la mise de l'enchérisseur jusqu'à la réactivation.
      if (!(await isModuleEnabled(listing.guildId, 'marketplace'))) {
        await returnListingToSeller(listing);
      } else if (listing.type === 'AUCTION' && listing.bidderId && listing.currentBid) {
        await settleAuction({ ...listing, bidderId: listing.bidderId, currentBid: listing.currentBid });
      } else if (await returnListingToSeller(listing)) {
        notifyMarket({ kind: 'EXPIRED', guildId: listing.guildId, item: listing, userId: listing.sellerId });
      }
    } catch (error) {
      logger.error('Marketplace', `Erreur traitement expiration listing ${listing.id}:`, error);
    }
  }
}

/** Prix unitaire proposé à la mise en vente d'un objet, au niveau de forge donné. */
export async function getSuggestedPrice(guildId: string, itemId: string, upgrade: number): Promise<SuggestedPrice> {
  const since = new Date(Date.now() - SUGGESTED_PRICE_WINDOW_DAYS * 24 * 3600000);
  const [samples, item] = await Promise.all([
    prismaRead.marketplaceTransaction.findMany({
      where: { guildId, itemId, upgrade, createdAt: { gte: since } },
      select: { price: true, quantity: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    prismaRead.rpgItem.findUnique({ where: { id: itemId }, select: { price: true } }),
  ]);
  return suggestedUnitPrice(samples, item?.price ?? 0, upgrade);
}

export type MarketListing = {
  id: string;
  sellerId: string;
  itemId: string;
  quantity: number;
  type: 'FIXED_PRICE' | 'AUCTION';
  price: number;
  currentBid: number | null;
  bidderId: string | null;
  buyoutPrice: number | null;
  expiresAt: Date;
  upgrade: number;
  enchants: ReturnType<typeof parseEnchants>;
  item: RpgItem | null;
};

async function withFullItems(listings: MarketplaceListing[]): Promise<MarketListing[]> {
  const itemIds = [...new Set(listings.map((listing) => listing.itemId))];
  const items = itemIds.length > 0 ? await prismaRead.rpgItem.findMany({ where: { id: { in: itemIds } } }) : [];
  const itemsById = new Map(items.map((item) => [item.id, item]));
  return listings.map((listing) => ({
    id: listing.id,
    sellerId: listing.sellerId,
    itemId: listing.itemId,
    quantity: listing.quantity,
    type: listing.type,
    price: listing.price,
    currentBid: listing.currentBid,
    bidderId: listing.bidderId,
    buyoutPrice: listing.buyoutPrice,
    expiresAt: listing.expiresAt,
    upgrade: listing.upgrade,
    enchants: parseEnchants(listing.enchants),
    item: itemsById.get(listing.itemId) ?? null,
  }));
}

/**
 * Annonces actives du panneau `/market`, d'un type (boutique ou enchères), filtrées par
 * famille d'objet. Les plus récentes d'abord ; `sellerId` réduit aux annonces d'un joueur.
 */
export async function getMarketListings(guildId: string, options: {
  type?: 'FIXED_PRICE' | 'AUCTION';
  itemType?: string;
  sellerId?: string;
  page: number;
  pageSize: number;
}): Promise<{ listings: MarketListing[]; total: number }> {
  const where: Prisma.MarketplaceListingWhereInput = {
    guildId,
    status: 'ACTIVE',
    expiresAt: { gt: new Date() },
    ...(options.type ? { type: options.type } : {}),
    ...(options.sellerId ? { sellerId: options.sellerId } : {}),
  };
  // Le type d'objet vit sur `RpgItem`, sans relation depuis l'annonce : on passe par les
  // identifiants des objets de ce type.
  if (options.itemType) {
    const ids = await prismaRead.rpgItem.findMany({ where: { type: options.itemType }, select: { id: true } });
    where.itemId = { in: ids.map((item) => item.id) };
  }

  // Base primaire : l'étal se réaffiche juste après un achat ou un retrait, qu'une réplique
  // en retard montrerait encore.
  const [rows, total] = await Promise.all([
    prisma.marketplaceListing.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: options.page * options.pageSize,
      take: options.pageSize,
    }),
    prisma.marketplaceListing.count({ where }),
  ]);
  return { listings: await withFullItems(rows), total };
}

/** Annonce encore ouverte : une annonce vendue, retirée ou expirée ne se montre plus. */
export async function getMarketListing(guildId: string, listingId: string): Promise<MarketListing | null> {
  // Base primaire : juste après une enchère ou un achat, une réplique en retard montrerait
  // encore l'état d'avant.
  const row = await prisma.marketplaceListing.findFirst({ where: { id: listingId, guildId, status: 'ACTIVE' } });
  if (!row) return null;
  return (await withFullItems([row]))[0] ?? null;
}

/** Choix du joueur : recevoir ou non les messages privés du marché. */
export async function setMarketDm(guildId: string, userId: string, enabled: boolean): Promise<void> {
  await prisma.rpgProfile.updateMany({ where: { guildId, userId }, data: { marketDmEnabled: enabled } });
}

/** Dernières ventes conclues par un joueur, en tant que vendeur. */
export async function getRecentSales(guildId: string, sellerId: string, limit = 5) {
  const sales = await prismaRead.marketplaceTransaction.findMany({
    where: { guildId, sellerId },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  return attachItemsToListings(sales);
}

export type SellableCopy = {
  item: RpgItem;
  /** `null` pour des exemplaires ordinaires, sinon l'exemplaire forgé désigné. */
  instanceId: string | null;
  upgrade: number;
  enchants: ReturnType<typeof parseEnchants>;
  /** Exemplaires disponibles : ordinaires non portés, ou 1 pour un exemplaire forgé. */
  available: number;
};

/**
 * Ce qu'un joueur peut mettre en vente : ses exemplaires ordinaires non portés, et chacun de
 * ses exemplaires forgés qu'il ne porte pas. Les plus précieux d'abord.
 */
export async function getMarketSellableCopies(guildId: string, userId: string): Promise<SellableCopy[]> {
  // Base primaire : la liste se relit juste après une vente ou un équipement.
  const profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
    include: { inventory: { where: { quantity: { gt: 0 } }, include: { item: true } } },
  });
  if (!profile) return [];

  const instances = await prisma.rpgItemInstance.findMany({ where: { rpgProfileId: profile.id } });
  const worn = new Set(equippedItemIds(profile));
  const copies: SellableCopy[] = [];

  for (const entry of profile.inventory) {
    const forged = instances.filter((instance) => instance.itemId === entry.itemId);
    const wornForged = worn.has(entry.itemId) && forged.some((instance) => instance.equipped);
    const plainFree = entry.quantity - forged.length - (worn.has(entry.itemId) && !wornForged ? 1 : 0);
    if (plainFree > 0) {
      copies.push({ item: entry.item, instanceId: null, upgrade: 0, enchants: [], available: plainFree });
    }
    for (const instance of forged) {
      if (worn.has(entry.itemId) && instance.equipped) continue;
      copies.push({
        item: entry.item,
        instanceId: instance.id,
        upgrade: instance.upgrade,
        enchants: parseEnchants(instance.enchants),
        available: 1,
      });
    }
  }

  return copies.sort((a, b) =>
    b.item.price * (1 + b.upgrade) - a.item.price * (1 + a.upgrade)
    || a.item.name.localeCompare(b.item.name));
}
