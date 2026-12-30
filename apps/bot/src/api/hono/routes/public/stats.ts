import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { Client } from 'discord.js';
import prisma from '../../../../utils/db.js';
import { logger } from '../../../../utils/logger.js';
import { registerBotInstanceStats, cleanUpStaleStats } from '../../../../services/system/statsService.js';
import { isInstanceAuthEnforced, isRegistryIssuer, signLease } from '../../../../services/system/instanceRegistry.js';
import { isKotboPublicOrigin } from '../../../shared.js';
import { clientIp } from '../../../shared/clientIp.js';

// Rate limiter for stats pings (memory-based)
const statsPingRateLimiter = new Map<string, number[]>();
const PING_LIMIT_WINDOW = 10 * 60 * 1000; // 10 minutes
const PING_LIMIT_MAX = 5;

// ===========================================================================
// Schemas
// ===========================================================================

const BotPingPayloadSchema = z.object({
  botClientId: z.string().openapi({ description: 'Discord Client ID of the bot', example: '123456789012345678' }),
  botName: z.string().openapi({ description: 'Username / Display Name of the bot', example: 'Kotbo Bot' }),
  botAvatarUrl: z.string().nullable().openapi({ description: 'URL of the bot avatar', example: 'https://cdn.discordapp.com/avatars/...' }),
  dashboardUrl: z.string().nullable().openapi({ description: 'Custom dashboard URL if any', example: 'https://panel.kotbo.fr' }),
  guildCount: z.number().openapi({ description: 'Number of guilds the bot is on', example: 10 }),
  userCount: z.number().openapi({ description: 'Number of members managed by the bot', example: 500 }),
  version: z.string().nullable().openapi({ description: 'Codebase version of the bot', example: '1.0.0' }),
  isSelfHosted: z.boolean().openapi({ description: 'Whether this is a self-hosted instance', example: false }),
  machineFingerprint: z.string().min(1).max(128).optional().openapi({ description: 'Persistent per-installation identifier', example: 'a1b2c3d4-...' }),
});

const BotStatEntrySchema = z.object({
  botName: z.string(),
  botAvatarUrl: z.string().nullable(),
  dashboardUrl: z.string().nullable(),
  guildCount: z.number(),
  userCount: z.number(),
  isSelfHosted: z.boolean(),
});

const PublicServerStatsSchema = z.object({
  name: z.string(),
  iconUrl: z.string().nullable(),
  memberCount: z.number(),
  description: z.string().nullable(),
});

const StatsResponseSchema = z.object({
  totalGuilds: z.number(),
  totalUsers: z.number(),
  bots: z.array(BotStatEntrySchema),
  servers: z.array(PublicServerStatsSchema),
});

// ===========================================================================
// Icônes des serveurs mis en avant, relayées
// ===========================================================================
//
// kotbo.fr affiche ces icônes. Chargées directement depuis cdn.discordapp.com,
// elles donnaient à Discord l'adresse IP de chaque visiteur et lui laissaient
// poser un cookie (`__cf_bm`), alors que la landing promet de ne parler à aucun
// tiers. L'API va donc les chercher elle-même et les sert depuis son domaine.
// Seuls les serveurs de la table `featured_guilds` sont servis : ce n'est pas
// un proxy ouvert vers le CDN de Discord.

const ICON_CACHE_TTL = 6 * 60 * 60 * 1000; // 6 heures
/** Indexé par URL source : une icône changée sur Discord change de clé. */
const iconCache = new Map<string, { body: ArrayBuffer; type: string; at: number }>();

/** Chemin de l'icône relayée, relatif à l'origine de l'API. */
function featuredIconPath(guildId: string): string {
  return `/api/public/stats/icons/${guildId}`;
}

// ===========================================================================
// Routes Definition
// ===========================================================================

const getStatsRoute = createRoute({
  method: 'get',
  path: '/api/public/stats',
  summary: 'Retrieve aggregated statistics and active bot instances',
  tags: ['PublicStats'],
  responses: {
    200: {
      description: 'Statistics successfully retrieved',
      content: {
        'application/json': { schema: StatsResponseSchema },
      },
    },
    403: {
      description: 'Access denied due to invalid origin or iframe context',
      content: {
        'application/json': { schema: z.object({ error: z.string() }) },
      },
    },
    500: {
      description: 'Internal server error',
      content: {
        'application/json': { schema: z.object({ error: z.string() }) },
      },
    },
  },
});

const pingStatsRoute = createRoute({
  method: 'post',
  path: '/api/public/stats/ping',
  summary: 'Report statistics from a bot instance',
  tags: ['PublicStats'],
  request: {
    body: {
      content: {
        'application/json': { schema: BotPingPayloadSchema },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Ping received and statistics updated. `banned` reflects an active admin ban on this botClientId or machineFingerprint.',
      content: {
        'application/json': {
          schema: z.object({
            ok: z.boolean(),
            banned: z.boolean().optional(),
            mode: z.enum(['SHUTDOWN', 'DISABLE_FEATURES']).optional(),
            reason: z.string().nullable().optional(),
            lease: z.string().optional().openapi({ description: 'Signed lease, delivered to authorized instances' }),
          }),
        },
      },
    },
    400: {
      description: 'Invalid payload',
      content: {
        'application/json': { schema: z.object({ error: z.string() }) },
      },
    },
    401: {
      description: 'Invalid or missing ping secret',
      content: {
        'application/json': { schema: z.object({ error: z.string() }) },
      },
    },
    429: {
      description: 'Too many pings',
      content: {
        'application/json': { schema: z.object({ error: z.string() }) },
      },
    },
    500: {
      description: 'Internal server error',
      content: {
        'application/json': { schema: z.object({ error: z.string() }) },
      },
    },
  },
});

// ===========================================================================
// Router Factory
// ===========================================================================

export function createPublicStatsRouter(client: Client) {
  const router = new OpenAPIHono();

  // GET /api/public/stats
  router.openapi(getStatsRoute, async (c) => {
    const origin = c.req.header('origin');
    const referer = c.req.header('referer');
    const secFetchSite = c.req.header('Sec-Fetch-Site');
    const secFetchDest = c.req.header('Sec-Fetch-Dest');

    // 1. Strict Origin & Referer Checks (landing kotbo.fr, dash.kotbo.fr, *.kotbo.fr, localhost)
    let isAllowed = false;

    if (origin) {
      isAllowed = isKotboPublicOrigin(origin);
    } else if (referer) {
      try {
        isAllowed = isKotboPublicOrigin(new URL(referer).origin);
      } catch {
        // Ignore invalid URL format in Referer header
      }
    }

    // Hors origine Kotbo : seuls les totaux sont servis (pas de détail par serveur ni par instance).

    // 2. Iframe / Clickjacking Prevention
    // Reject direct loading in frame/iframe
    if (secFetchDest === 'iframe' || secFetchDest === 'frame') {
      logger.warn('StatsAPI', `Rejected request with Sec-Fetch-Dest = ${secFetchDest}`);
      return c.json({ error: 'Access forbidden: iframe context blocked' }, 403);
    }

    // Detect if nested in cross-origin iframe (Sec-Fetch-Site is downgraded to cross-site)
    if (secFetchSite === 'cross-site') {
      const isKotboOrigin = origin && isKotboPublicOrigin(origin);
      if (isKotboOrigin) {
        logger.warn('StatsAPI', 'Rejected request: same-site origin detected in cross-site context (iframe check)');
        return c.json({ error: 'Access forbidden: iframe nesting detected' }, 403);
      }
    }

    // Add security headers to prevent framing the response itself
    c.header('X-Frame-Options', 'DENY');
    c.header('Content-Security-Policy', "frame-ancestors 'none'");

    try {
      // Clean up stale stats (older than 48h) on request
      await cleanUpStaleStats().catch((err) => {
        logger.error('StatsAPI', 'Failed to clean up stale stats:', err);
      });

      // Retrieve all active bot stats
      const activeBots = await prisma.botInstanceStats.findMany({
        orderBy: { guildCount: 'desc' },
      });

      // Aggregate totals
      const totalGuilds = activeBots.reduce((sum, b) => sum + b.guildCount, 0);
      const totalUsers = activeBots.reduce((sum, b) => sum + b.userCount, 0);

      // Map to safe public structure
      const bots = activeBots.map((b) => ({
        botName: b.botName,
        botAvatarUrl: b.botAvatarUrl,
        dashboardUrl: b.dashboardUrl,
        guildCount: b.guildCount,
        userCount: b.userCount,
        isSelfHosted: b.isSelfHosted,
      }));

      // Serveurs de 1000 membres et plus, tenus à jour par syncFeaturedGuilds
      const featured = await prisma.featuredGuild.findMany({ orderBy: { memberCount: 'desc' } });
      const servers = featured.map((f) => ({
        name: f.name,
        iconUrl: f.iconUrl ? featuredIconPath(f.guildId) : null,
        memberCount: f.memberCount,
        description: f.description,
      }));

      if (!isAllowed) {
        c.header('Cache-Control', 'public, max-age=300');
        return c.json({ totalGuilds, totalUsers, bots: [], servers: [] }, 200);
      }

      return c.json({
        totalGuilds,
        totalUsers,
        bots,
        servers,
      }, 200);
    } catch (err) {
      logger.error('StatsAPI', 'Error returning aggregated stats:', err);
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  // GET /api/public/stats/icons/:guildId
  router.get('/api/public/stats/icons/:guildId', async (c) => {
    const guildId = c.req.param('guildId');
    const featured = await prisma.featuredGuild.findUnique({
      where: { guildId },
      select: { iconUrl: true },
    }).catch(() => null);
    if (!featured?.iconUrl) return c.json({ error: 'Not found' }, 404);
    // L'URL en base date de la dernière synchro : une icône changée depuis
    // donne un 404 sur Discord. Le cache du bot, quand il voit le serveur, est à jour.
    // Image fixe : une icône animée sort en GIF de 280 Kio pour une vignette de 44 px.
    const source = client.guilds.cache.get(guildId)?.iconURL({ size: 128, extension: 'webp', forceStatic: true }) ?? featured.iconUrl;

    let entry = iconCache.get(source);
    if (!entry || Date.now() - entry.at > ICON_CACHE_TTL) {
      try {
        const res = await fetch(source, { signal: AbortSignal.timeout(5000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const type = res.headers.get('content-type') ?? '';
        if (!type.startsWith('image/')) throw new Error(`type inattendu : ${type}`);
        entry = { body: await res.arrayBuffer(), type, at: Date.now() };
        iconCache.set(source, entry);
      } catch (err) {
        logger.warn('StatsAPI', `Icône ${guildId} injoignable sur Discord : ${err instanceof Error ? err.message : err}`);
        // Une icône périmée vaut mieux qu'une icône cassée.
        // 404 et non 502 : Cloudflare remplace les 502 par sa propre page.
        if (!entry) return c.json({ error: 'Icon unavailable' }, 404);
      }
    }

    c.header('Content-Type', entry.type);
    c.header('Cache-Control', 'public, max-age=86400');
    // Affichée par kotbo.fr, autre origine que l'API.
    c.header('Cross-Origin-Resource-Policy', 'cross-origin');
    return c.body(entry.body);
  });

  // POST /api/public/stats/ping
  router.openapi(pingStatsRoute, async (c) => {
    // Shared-secret check: if the master has configured STATS_PING_SECRET,
    // require it. This only deters naive spoofing/spam of a public endpoint —
    // the check (and any documented default) lives in this open-source repo,
    // so it is not a cryptographic guarantee against a determined reader of
    // the source. If unset, behavior is unchanged (open, as before).
    const expectedSecret = process.env.STATS_PING_SECRET;
    if (expectedSecret && c.req.header('X-Kotbo-Ping-Secret') !== expectedSecret) {
      logger.warn('StatsAPI', 'Rejected ping due to invalid or missing ping secret');
      return c.json({ error: 'Invalid ping secret' }, 401);
    }

    // Apply IP-based rate limiting
    const ip = clientIp(c) ?? 'unknown';
    const now = Date.now();
    const timestamps = statsPingRateLimiter.get(ip) ?? [];
    const validTimestamps = timestamps.filter((t) => now - t < PING_LIMIT_WINDOW);

    if (validTimestamps.length >= PING_LIMIT_MAX) {
      logger.warn('StatsAPI', `Rate limit exceeded for IP: ${ip}`);
      return c.json({ error: 'Too many pings. Please wait before retrying.' }, 429);
    }

    validTimestamps.push(now);
    statsPingRateLimiter.set(ip, validTimestamps);

    // Clean up empty rate limiter entries occasionally
    if (Math.random() < 0.1) {
      for (const [key, list] of statsPingRateLimiter.entries()) {
        const active = list.filter((t) => now - t < PING_LIMIT_WINDOW);
        if (active.length === 0) {
          statsPingRateLimiter.delete(key);
        } else {
          statsPingRateLimiter.set(key, active);
        }
      }
    }

    try {
      const payload = c.req.valid('json');
      await registerBotInstanceStats(payload);

      const ban = await prisma.bannedInstance.findFirst({
        where: {
          unbannedAt: null,
          OR: [
            { botClientId: payload.botClientId },
            ...(payload.machineFingerprint ? [{ machineFingerprint: payload.machineFingerprint }] : []),
          ],
        },
        orderBy: { createdAt: 'desc' },
      });

      if (!ban) {
        // Sans clé d'émission ce process n'est pas le master : aucun bail à délivrer.
        if (!isRegistryIssuer()) return c.json({ ok: true, banned: false }, 200);

        // Le bot du master pingue sa propre API : il n'a pas à se faire autoriser.
        const isOwnBot = payload.botClientId === client.user?.id;
        const authorized = isOwnBot || !!(await prisma.authorizedInstance.findFirst({
          where: { botClientId: payload.botClientId, revokedAt: null },
          select: { botClientId: true },
        }));

        if (!authorized && isInstanceAuthEnforced()) {
          logger.warn('StatsAPI', `Instance non autorisée refusée : ${payload.botName} (${payload.botClientId})`);
          return c.json({
            ok: true,
            banned: true,
            mode: 'SHUTDOWN' as const,
            reason: "Instance non autorisée : demande une autorisation à l'administration Kotbo.",
          }, 200);
        }

        // Hors enforcement, on délivre quand même un bail : les instances en place
        // en reçoivent un avant que la liste blanche ne devienne obligatoire.
        return c.json({
          ok: true,
          banned: false,
          lease: signLease(payload.botClientId, payload.machineFingerprint ?? null),
        }, 200);
      }

      return c.json({
        ok: true,
        banned: true,
        mode: ban.mode as 'SHUTDOWN' | 'DISABLE_FEATURES',
        reason: ban.reason,
      }, 200);
    } catch (err) {
      logger.error('StatsAPI', 'Error storing stats ping:', err);
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  return router;
}
