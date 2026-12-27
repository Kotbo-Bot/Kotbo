import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

type MarketplaceState = {
  listingStatus: 'ACTIVE' | 'SOLD' | 'CANCELLED' | 'EXPIRED';
  buyerBalance: number;
  sellerBalance: number;
  inventoryQuantity: number;
  transactionCount: number;
  /** Cumul des mises rendues : c'est lui qui trahit un remboursement versé deux fois. */
  refunded: number;
};

let state: MarketplaceState;
/** Taxe du marché du serveur, en %. */
let taxPercent = 0;
/** Objet encore au catalogue, vendeur encore inscrit. */
let itemInCatalog = true;
let sellerExists = true;
/** Blocage du retrait dès la première enchère. */
let lockBidAuctions = true;
/** Champs qui transforment l'annonce en enchère. */
let auction: Record<string, unknown> = {};
let transactionQueue = Promise.resolve();

const listing = {
  id: 'listing-1',
  guildId: 'guild-1',
  sellerId: 'seller-1',
  itemId: 'item-1',
  quantity: 1,
  price: 100,
  type: 'FIXED_PRICE',
  expiresAt: new Date(Date.now() + 60_000),
};

const tx = {
  economyConfig: {
    findUnique: mock(async () => ({ marketplaceTaxPercent: taxPercent, marketLockBidAuctions: lockBidAuctions })),
  },
  rpgItem: {
    findUnique: mock(async () => (itemInCatalog ? { id: 'item-1' } : null)),
  },
  marketplaceListing: {
    findMany: mock(async () => (state.listingStatus === 'ACTIVE' ? [{ ...listing, ...auction, status: 'ACTIVE' }] : [])),
    findFirst: mock(async () => state.listingStatus === 'ACTIVE'
      ? { ...listing, ...auction, status: state.listingStatus }
      : null),
    updateMany: mock(async ({ where, data }: { where: { status?: string }; data: { status: MarketplaceState['listingStatus'] } }) => {
      if (where.status && state.listingStatus !== where.status) return { count: 0 };
      state.listingStatus = data.status;
      return { count: 1 };
    }),
  },
  rpgProfile: {
    findUnique: mock(async ({ where }: { where: { guildId_userId: { userId: string } } }) => {
      const userId = where.guildId_userId.userId;
      if (userId === 'buyer-1') return { id: 'buyer-profile' };
      if (userId === 'seller-1' && sellerExists) return { id: 'seller-profile' };
      return null;
    }),
    updateMany: mock(async ({ where, data }: {
      where: { id?: string; userId?: string; balance: { gte: number } };
      data: { balance: { increment?: number; decrement?: number } };
    }) => {
      // Remboursement : désigné par son couple serveur/membre, sans condition de solde.
      if (data.balance?.increment !== undefined) {
        state.refunded += data.balance.increment;
        if (where.userId === 'buyer-1') state.buyerBalance += data.balance.increment;
        return { count: 1 };
      }
      if (where.id !== 'buyer-profile' || state.buyerBalance < where.balance.gte) {
        return { count: 0 };
      }
      state.buyerBalance -= data.balance.decrement!;
      return { count: 1 };
    }),
    update: mock(async ({ data }: { data: { balance: { increment: number } } }) => {
      state.sellerBalance += data.balance.increment;
      return {};
    }),
  },
  rpgInventoryItem: {
    upsert: mock(async ({ update, create }: { update: { quantity: { increment: number } }; create: { quantity: number } }) => {
      state.inventoryQuantity += state.inventoryQuantity > 0
        ? update.quantity.increment
        : create.quantity;
      return {};
    }),
  },
  marketplaceTransaction: {
    create: mock(async () => {
      if (state.transactionCount > 0) throw new Error('unique listingId');
      state.transactionCount++;
      return {};
    }),
  },
};

const mockDb = {
  ...tx,
  $transaction: mock(<T>(callback: (client: typeof tx) => Promise<T>): Promise<T> => {
    const run = transactionQueue.then(async () => {
      const snapshot = { ...state };
      try {
        return await callback(tx);
      } catch (error) {
        state = snapshot;
        throw error;
      }
    });
    transactionQueue = run.then(() => undefined, () => undefined);
    return run;
  }),
};

const dbPath = path.resolve(import.meta.dir, '../../utils/db.ts');
const dbJsPath = path.resolve(import.meta.dir, '../../utils/db.js');
mock.module(dbPath, () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
mock.module(dbJsPath, () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));

const { buyListing, cancelListing, closeListingsAfterReset, closeListingsOfDeletedItems, moderateListing, processExpiredListings } = await import('../../services/economy/marketplaceService.js');

beforeEach(() => {
  state = {
    listingStatus: 'ACTIVE',
    buyerBalance: 100,
    sellerBalance: 0,
    inventoryQuantity: 0,
    transactionCount: 0,
    refunded: 0,
  };
  transactionQueue = Promise.resolve();
  taxPercent = 0;
  lockBidAuctions = true;
  itemInCatalog = true;
  sellerExists = true;
  auction = {};
});

describe('atomic marketplace purchase', () => {
  test('a listing can only be purchased once concurrently', async () => {
    const results = await Promise.all([
      buyListing('guild-1', 'buyer-1', 'listing-1'),
      buyListing('guild-1', 'buyer-1', 'listing-1'),
    ]);

    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success)).toHaveLength(1);
    expect(state.listingStatus).toBe('SOLD');
    expect(state.buyerBalance).toBe(0);
    expect(state.sellerBalance).toBe(100);
    expect(state.inventoryQuantity).toBe(1);
    expect(state.transactionCount).toBe(1);
  });

  test('le refus garde son texte français et se traduit pour le joueur', async () => {
    await buyListing('guild-1', 'buyer-1', 'listing-1');
    const refused = await buyListing('guild-1', 'buyer-1', 'listing-1');

    expect(refused.success).toBe(false);
    expect(refused.error).toBe('Annonce introuvable ou déjà vendue.');
    expect(refused.reason?.translate('en')).toBe('Listing not found or already sold.');
  });
});

describe('taxe du marché', () => {
  test('le vendeur touche le prix moins la taxe, l’acheteur paie le prix affiché', async () => {
    taxPercent = 10;
    const result = await buyListing('guild-1', 'buyer-1', 'listing-1');

    expect(result.success).toBe(true);
    expect(result.listing?.tax).toBe(10);
    expect(state.buyerBalance).toBe(0);
    expect(state.sellerBalance).toBe(90);
  });

  test('sans taxe, le vendeur touche tout', async () => {
    await buyListing('guild-1', 'buyer-1', 'listing-1');
    expect(state.sellerBalance).toBe(100);
  });
});

describe('retrait d’une annonce', () => {
  // L'annonce n'était fermée qu'après le remboursement et la remise de l'objet : deux
  // clics sur « annuler » rendaient donc l'objet deux fois. Une duplication à portée de
  // double-clic, sur un module qui brasse de la monnaie.
  test('deux retraits simultanés ne rendent l’objet qu’une fois', async () => {
    const results = await Promise.all([
      cancelListing('guild-1', 'seller-1', 'listing-1'),
      cancelListing('guild-1', 'seller-1', 'listing-1'),
    ]);

    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(state.listingStatus).toBe('CANCELLED');
    expect(state.inventoryQuantity).toBe(1);
  });

  test('un retrait rend l’objet à son vendeur', async () => {
    const result = await cancelListing('guild-1', 'seller-1', 'listing-1');

    expect(result.success).toBe(true);
    expect(state.inventoryQuantity).toBe(1);
    // Aucune enchère sur cette annonce : il n'y a personne à rembourser.
    expect(state.refunded).toBe(0);
  });
});

describe('enchère en cours', () => {
  const bidBy = (bidderId: string) => ({ type: 'AUCTION', currentBid: 60, bidderId, buyoutPrice: 150 });

  test('le vendeur ne retire plus son annonce, sauf si le serveur l’autorise', async () => {
    auction = bidBy('bidder-1');
    expect((await cancelListing('guild-1', 'seller-1', 'listing-1')).success).toBe(false);
    expect(state.listingStatus).toBe('ACTIVE');
    expect(state.refunded).toBe(0);

    lockBidAuctions = false;
    expect((await cancelListing('guild-1', 'seller-1', 'listing-1')).success).toBe(true);
    expect(state.refunded).toBe(60);
  });

  test('le staff retire l’annonce une seule fois : objet rendu, mise remboursée', async () => {
    auction = bidBy('bidder-1');
    const results = await Promise.all([
      moderateListing('guild-1', 'listing-1', 'abus'),
      moderateListing('guild-1', 'listing-1', 'abus'),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(state.listingStatus).toBe('CANCELLED');
    expect(state.inventoryQuantity).toBe(1);
    expect(state.refunded).toBe(60);
  });

  test('l’achat immédiat paie le prix demandé et rend sa mise à l’enchérisseur', async () => {
    auction = bidBy('bidder-1');
    state.buyerBalance = 150;
    const result = await buyListing('guild-1', 'buyer-1', 'listing-1');

    expect(result.listing?.price).toBe(150);
    expect(state.buyerBalance).toBe(0);
    expect(state.sellerBalance).toBe(150);
    expect(state.refunded).toBe(60);
  });

  test('la mise déjà posée compte dans l’achat immédiat de son auteur', async () => {
    auction = bidBy('buyer-1');
    state.buyerBalance = 90;
    expect((await buyListing('guild-1', 'buyer-1', 'listing-1')).success).toBe(true);
    expect(state.buyerBalance).toBe(0);
  });

  test('une enchère sans achat immédiat ne s’achète pas', async () => {
    auction = { ...bidBy('bidder-1'), buyoutPrice: null };
    expect((await buyListing('guild-1', 'buyer-1', 'listing-1')).success).toBe(false);
    expect(state.listingStatus).toBe('ACTIVE');
  });
});

describe('objet supprimé ou économie remise à zéro', () => {
  const bid = { type: 'AUCTION', currentBid: 60, bidderId: 'bidder-1' };

  test('la suppression d’un objet ferme son annonce et rend la mise, une seule fois', async () => {
    auction = bid;
    itemInCatalog = false;
    await closeListingsOfDeletedItems([{ id: 'item-1', name: 'Épée' }]);
    await closeListingsOfDeletedItems([{ id: 'item-1', name: 'Épée' }]);

    expect(state.listingStatus).toBe('CANCELLED');
    expect(state.refunded).toBe(60);
    expect(state.inventoryQuantity).toBe(0);
  });

  test('une enchère expirée dont l’objet a disparu se rembourse au lieu de se vendre', async () => {
    auction = bid;
    itemInCatalog = false;
    await processExpiredListings('guild-1');

    expect(state.listingStatus).toBe('EXPIRED');
    expect(state.refunded).toBe(60);
    expect(state.sellerBalance).toBe(0);
    expect(state.transactionCount).toBe(0);
  });

  test('le staff peut retirer l’annonce d’un objet disparu', async () => {
    auction = bid;
    itemInCatalog = false;
    expect(await moderateListing('guild-1', 'listing-1', null)).not.toBeNull();
    expect(state.refunded).toBe(60);
    expect(state.inventoryQuantity).toBe(0);
  });

  test('sans objet ou sans vendeur, l’achat est refusé et rien n’est débité', async () => {
    itemInCatalog = false;
    expect((await buyListing('guild-1', 'buyer-1', 'listing-1')).success).toBe(false);
    itemInCatalog = true;
    sellerExists = false;
    expect((await buyListing('guild-1', 'buyer-1', 'listing-1')).success).toBe(false);

    expect(state.listingStatus).toBe('ACTIVE');
    expect(state.buyerBalance).toBe(100);
  });

  test('la remise à zéro ferme les annonces sans rien rendre', async () => {
    auction = bid;
    await closeListingsAfterReset('guild-1');

    expect(state.listingStatus).toBe('CANCELLED');
    expect(state.refunded).toBe(0);
    expect(state.inventoryQuantity).toBe(0);
  });
});
