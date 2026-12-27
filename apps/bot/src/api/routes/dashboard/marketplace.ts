/**
 * Routes dashboard du marché entre joueurs.
 *
 * - GET   /marketplace                               chiffres d'ensemble
 * - GET   /marketplace/listings                      annonces en cours : `page`, `search`, `type`, `sort`
 * - GET   /marketplace/history                       ventes conclues : `page`, `search`
 * - GET   /marketplace/stats                         période de `days` jours (7 ou 30) et ventes suspectes
 * - GET   /marketplace/settings                      réglages et objets du serveur
 * - PATCH /marketplace/settings                      enregistre les réglages
 * - POST  /marketplace/listings/:listingId/withdraw  retrait d'une annonce par le staff
 */
import { Hono, type Context } from 'hono';
import type { Client } from 'discord.js';
import { parseMarketSettingsPatch, type MarketSettings } from '@kotbo/shared';
import { logger } from '../../../utils/logger.js';
import { getGuildName, pushAudit } from '../../shared.js';
import { moderateListing } from '../../../services/economy/marketplaceService.js';
import {
  getMarketHistoryPage,
  getMarketItems,
  getMarketListingsPage,
  getMarketOverview,
  getMarketSettings,
  getMarketStats,
  MARKET_SORTS,
  updateMarketSettings,
  type MarketSort,
} from '../../../services/economy/marketplaceDashboard.js';
import { getMemberIdentities } from '../../../services/moderation/memberIdentityService.js';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';
import { getCachedFeatureAccess } from './featureGate.js';

const STATS_PERIODS = [7, 30];
const PAGE_MAX = 10_000;
const SEARCH_MAX = 100;
const REASON_MAX = 300;
const FORBIDDEN = { error: 'Permissions insuffisantes', code: 'mar_forbidden' } as const;

/** Noms des réglages au journal d'activité. */
const SETTING_NAMES: Record<keyof MarketSettings, string> = {
  marketplaceTaxPercent: 'taxe',
  marketMaxDurationHours: 'durée maximale',
  marketMaxListings: 'annonces par membre',
  marketMinUnitPrice: 'prix minimum',
  marketMaxUnitPrice: 'prix maximum',
  marketBlockedItemIds: 'objets interdits',
  marketLockBidAuctions: 'blocage du retrait',
  marketBidStepPercent: 'pas d\'enchère',
  marketAntiSnipeMin: 'prolongation de fin',
  marketDmEnabled: 'messages privés',
  marketAnnounceChannelId: 'salon des annonces',
  marketAnnounceListings: 'annonce des mises en vente',
  marketBigSalePrice: 'annonce des grosses ventes',
};

const isMarketSort = (value: string | undefined): value is MarketSort => value !== undefined && Object.hasOwn(MARKET_SORTS, value);

const listQuery = (c: Context) => ({
  page: Math.min(PAGE_MAX, Math.max(0, Number.parseInt(c.req.query('page') ?? '0', 10) || 0)),
  search: (c.req.query('search') ?? '').trim().slice(0, SEARCH_MAX),
});

export function createMarketplaceRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/marketplace';
  const gate = guildRoute(client);

  const rightsOf = (c: Context, guildId: string) =>
    getCachedFeatureAccess(client, guildId, c.var.effectiveAccess, c.var.dashboardUser.userId);

  /** Pseudo et avatar : la page n'affichait que des identifiants Discord, illisibles pour qui gère le marché. */
  async function membersOf(guildId: string, userIds: (string | null)[]) {
    const identities = await getMemberIdentities(client, guildId, userIds.filter((id): id is string => Boolean(id))).catch(() => new Map());
    return Object.fromEntries(
      [...identities].map(([id, identity]) => [id, { displayName: identity.displayName, avatarUrl: identity.avatarUrl }]),
    );
  }

  /** Lecture gardée : le marché suit aussi le droit de l'Économie, sinon l'interdire laisserait ses données accessibles. */
  function read(path: string, load: (c: Context, guildId: string) => Promise<object>) {
    router.get(`${base}${path}`, ...gate, async (c) => {
      const guildId = c.req.param('guildId')!;
      try {
        if (!(await rightsOf(c, guildId)).economy?.canView) {
          return send(c, { error: 'Accès refusé. Votre rôle ne donne pas accès à la marketplace.' }, 403);
        }
        return send(c, await load(c, guildId));
      } catch (err) {
        logger.error('MarketplaceAPI', 'Error fetching marketplace data:', err);
        return fail(c, err, 'Erreur lors de la récupération des données', 'MarketplaceAPI');
      }
    });
  }

  const audit = (c: Context, guildId: string, action: string, details: string) => pushAudit(guildId, {
    user: `${c.var.dashboardUser.username} (${c.var.dashboardUser.userId})`,
    action,
    context: getGuildName(client, guildId),
    module: 'Marché',
    eventType: 'Manuel',
    details,
    channelId: null,
  });

  read('', (_c, guildId) => getMarketOverview(guildId));

  read('/listings', async (c, guildId) => {
    const type = c.req.query('type');
    const sort = c.req.query('sort');
    const page = await getMarketListingsPage(guildId, {
      ...listQuery(c),
      type: type === 'AUCTION' || type === 'FIXED_PRICE' ? type : undefined,
      sort: isMarketSort(sort) ? sort : 'recent',
    });
    return { ...page, members: await membersOf(guildId, page.rows.flatMap((row) => [row.sellerId, row.bidderId])) };
  });

  read('/history', async (c, guildId) => {
    const page = await getMarketHistoryPage(guildId, listQuery(c));
    return { ...page, members: await membersOf(guildId, page.rows.flatMap((row) => [row.sellerId, row.buyerId])) };
  });

  read('/stats', async (c, guildId) => {
    const days = Number(c.req.query('days'));
    const stats = await getMarketStats(guildId, STATS_PERIODS.includes(days) ? days : STATS_PERIODS[0]);
    const members = await membersOf(guildId, [
      ...stats.topSellers.map((seller) => seller.userId),
      ...stats.suspiciousPrices.flatMap((sale) => [sale.sellerId, sale.buyerId]),
      ...stats.suspiciousPairs.flatMap((pair) => pair.memberIds),
    ]);
    return { ...stats, members };
  });

  read('/settings', async (_c, guildId) => {
    const [config, items] = await Promise.all([getMarketSettings(guildId), getMarketItems(guildId)]);
    return { config, items };
  });

  router.patch(`${base}/settings`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    if (!c.var.effectiveAccess.canManageSettings) return send(c, FORBIDDEN, 403);
    try {
      const patch = parseMarketSettingsPatch(await readBody<unknown>(c));
      if (!patch) return send(c, { error: 'Réglages invalides', code: 'mar_bad_settings' }, 400);
      // Serveur absent du cache : le salon n'est pas vérifiable, il pourrait appartenir à un autre serveur.
      const channels = client.guilds.cache.get(guildId)?.channels.cache;
      if (patch.marketAnnounceChannelId && !channels?.has(patch.marketAnnounceChannelId)) {
        return send(c, { error: 'Ce salon n\'existe plus sur le serveur', code: 'mar_channel_missing' }, 400);
      }

      const config = await updateMarketSettings(guildId, patch);
      if (!config) return send(c, { error: 'Le prix minimum dépasse le prix maximum', code: 'mar_price_range' }, 400);
      await audit(c, guildId, 'Mise à jour configuration Marché', `Réglages modifiés : ${(Object.keys(patch) as (keyof MarketSettings)[]).map((key) => SETTING_NAMES[key]).join(', ')}.`);
      return send(c, { config });
    } catch (err) {
      logger.error('MarketplaceAPI', 'Error saving marketplace settings:', err);
      return fail(c, err, 'Erreur lors de la mise à jour', 'MarketplaceAPI');
    }
  });

  router.post(`${base}/listings/:listingId/withdraw`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const access = c.var.effectiveAccess;
      const right = access.canManageSettings || (await rightsOf(c, guildId)).marketplace?.canModerate;
      const canModerate = right === true || (access.canModerateContent && right !== false);
      if (!canModerate) return send(c, FORBIDDEN, 403);

      const body = await readBody<{ reason?: unknown }>(c);
      const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, REASON_MAX) || null : null;
      const listing = await moderateListing(guildId, c.req.param('listingId')!, reason);
      if (!listing) return send(c, { error: 'Cette annonce n\'est plus en vente', code: 'mar_listing_closed' }, 409);

      await audit(c, guildId, 'Annonce du marché retirée', `Annonce ${listing.id} de ${listing.sellerId}. Motif : ${reason ?? 'aucun'}.`);
      return send(c, { ok: true });
    } catch (err) {
      logger.error('MarketplaceAPI', 'Error withdrawing listing:', err);
      return fail(c, err, 'Erreur lors du retrait de l\'annonce', 'MarketplaceAPI');
    }
  });

  return router;
}
