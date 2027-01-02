import { createHash } from 'node:crypto';
import { publicOriginOf, stripPublicBase } from '../../../../utils/publicUrl.js';
import { Hono, type Context } from 'hono';
import type { Client } from 'discord.js';
import { checkRateLimit, getDashboardUrl } from '../../../shared.js';
import { getAllInstances } from '../../../../utils/instanceResolver.js';
import { logger } from '../../../../utils/logger.js';
import { readPublicServer, readPublicShared } from '../../../../services/wrapped/wrappedReads.js';
import { genericSubject } from '../../../../services/wrapped/share/shareSubject.js';
import { DEFAULT_SHARE_LOCALE, parseShareLang, shareText, type ShareLocale } from '../../../../services/wrapped/share/shareText.js';
import { resolveGuildLocale } from '../../../../utils/i18n.js';
import {
  hasMosaic, renderGenericPoster, renderLaunchPoster, renderShareImage, slideCount, variantKey, type ShareVariant,
} from '../../../../services/wrapped/share/shareRender.js';
import {
  loadShareSubject, parseSharePath, type ShareReaders, type ShareTarget,
} from '../../../../services/wrapped/share/shareSource.js';
import { renderSharePage, shareOembed, type SharePageInput } from '../../../../services/wrapped/share/shareMeta.js';
import { ipOf } from './kit.js';
import { resolveApiOrigin, resolveDashboardOrigin } from './og.js';

// ============================================================================
// IMAGES ET PAGE DE PARTAGE DU KOTBO WRAPPED
//
//   GET /api/og/wrapped/:jeton.png                      affiche 1200x630 d'un Wrapped membre partagé
//   GET /api/og/wrapped/:jeton/card/:n.png              carte carrée 1080 (n = 0..3), mosaïque
//   GET /api/og/wrapped/:jeton/slide/:n.png|recap.png   image 1080x1920 par slide, et récap
//   GET /api/og/wrapped/server/:serveur.png (+ /card, /slide)   idem pour le Wrapped serveur public
//   GET /w/:jeton, /w/s/:serveur                        page Open Graph pour les robots, redirige les humains
//
// Sans authentification : tout passe par les lectures publiques du Wrapped. Un jeton privé, révoqué ou
// inconnu, comme un serveur non public, obtient la MÊME carte générique en 200, pour ne rien révéler.
// ============================================================================

const IMAGE_CACHE_SECONDS = 900;
const GENERIC_CACHE_SECONDS = 300;
const PAGE_CACHE_SECONDS = 300;
const LIMIT = 60;
const WINDOW_MS = 60_000;
const limiter = new Map<string, number[]>();

const etagOf = (key: string) => `"wr${createHash('sha1').update(key).digest('base64url').slice(0, 22)}"`;

const readersFor = (client: Client): ShareReaders => ({
  shared: (token) => readPublicShared(token),
  server: (guildId) => readPublicServer(client, guildId),
  locale: async (guildId) => resolveGuildLocale(guildId, client.guilds.cache.get(guildId)?.preferredLocale),
});

const imageBaseOf = (target: ShareTarget) =>
  target.type === 'token'
    ? `/api/og/wrapped/${encodeURIComponent(target.token.slice(0, 64))}`
    : `/api/og/wrapped/server/${encodeURIComponent(target.guildId.slice(0, 24))}`;

const canonicalPath = (target: ShareTarget) =>
  target.type === 'token' ? `/w/${encodeURIComponent(target.token.slice(0, 64))}` : `/w/s/${encodeURIComponent(target.guildId.slice(0, 24))}`;

export function createOgWrappedRouter(client: Client) {
  const router = new Hono();
  const readers = readersFor(client);

  const limited = (c: Context) => !checkRateLimit(limiter, ipOf(c), LIMIT, WINDOW_MS);
  const tooMany = (c: Context) => c.json({ error: 'Trop de requêtes' }, 429);

  /** `?lang=fr|en` ; toute autre valeur est ignorée. */
  const langOf = (c: Context): ShareLocale | undefined => parseShareLang(c.req.query('lang'));

  async function serveImage(c: Context, target: ShareTarget, wanted: ShareVariant) {
    if (limited(c)) return tooMany(c);
    const lang = langOf(c);
    let subject = await loadShareSubject(target, readers, lang);
    let variant = wanted;
    // Index hors bornes ou mosaïque indisponible : on retombe sur l'affiche, jamais sur une erreur parlante.
    if (variant.type === 'card' && !hasMosaic(subject)) variant = { type: 'poster' };
    if (variant.type === 'slide' && variant.index !== 'recap' && variant.index >= slideCount(subject)) subject = genericSubject(lang ?? DEFAULT_SHARE_LOCALE);
    if (variant.type === 'slide' && variant.index === 'recap' && slideCount(subject) === 0 && subject.figures.length === 0) subject = genericSubject(lang ?? DEFAULT_SHARE_LOCALE);

    const generic = subject.kind === 'generic';
    const etag = etagOf(variantKey(subject, generic && variant.type === 'card' ? { type: 'poster' } : variant));
    const headers = {
      'Cache-Control': `public, max-age=${generic ? GENERIC_CACHE_SECONDS : IMAGE_CACHE_SECONDS}`,
      ETag: etag,
      'Cross-Origin-Resource-Policy': 'cross-origin',
    };
    if (c.req.header('if-none-match') === etag) return c.body(null, 304, headers);

    const png = await renderShareImage(subject, generic && variant.type === 'card' ? { type: 'poster' } : variant);
    if (png) return c.body(new Uint8Array(png), 200, { ...headers, 'Content-Type': 'image/png' });

    // Repli : l'affiche générique, courte durée de vie, pour qu'un incident ne reste pas collé aux CDN.
    const fallback = await renderGenericPoster(lang);
    if (!fallback) return c.json({ error: 'Rendu indisponible' }, 503);
    return c.body(new Uint8Array(fallback), 200, {
      'Cache-Control': 'public, max-age=60', 'Content-Type': 'image/png', 'Cross-Origin-Resource-Policy': 'cross-origin',
    });
  }

  const png = (file: string | undefined): string | null => {
    const m = /^([A-Za-z0-9_-]{1,64})\.png$/.exec(file ?? '');
    return m ? m[1] : null;
  };
  const indexOf = (file: string | undefined): number | 'recap' | null => {
    const stem = png(file);
    if (stem === 'recap') return 'recap';
    return stem && /^\d{1,2}$/.test(stem) ? Number(stem) : null;
  };
  // Avant `:file` : « launch » n'est pas un jeton.
  router.get('/api/og/wrapped/launch.png', async (c) => {
    if (limited(c)) return tooMany(c);
    return c.body(new Uint8Array(await renderLaunchPoster(langOf(c))), 200, {
      'Cache-Control': `public, max-age=${IMAGE_CACHE_SECONDS}`, 'Content-Type': 'image/png', 'Cross-Origin-Resource-Policy': 'cross-origin',
    });
  });
  router.get('/api/og/wrapped/:file', (c) => {
    const token = png(c.req.param('file'));
    return serveImage(c, { type: 'token', token: token ?? 'x' }, { type: 'poster' });
  });
  router.get('/api/og/wrapped/server/:file', (c) => {
    const guildId = png(c.req.param('file'));
    return serveImage(c, { type: 'server', guildId: guildId ?? 'x' }, { type: 'poster' });
  });
  router.get('/api/og/wrapped/:token/card/:file', (c) => {
    const index = indexOf(c.req.param('file'));
    return serveImage(c, { type: 'token', token: c.req.param('token') }, typeof index === 'number' ? { type: 'card', index } : { type: 'poster' });
  });
  router.get('/api/og/wrapped/:token/slide/:file', (c) => {
    const index = indexOf(c.req.param('file'));
    return serveImage(c, { type: 'token', token: c.req.param('token') }, { type: 'slide', index: index ?? 9999 });
  });
  router.get('/api/og/wrapped/server/:guildId/card/:file', (c) => {
    const index = indexOf(c.req.param('file'));
    return serveImage(c, { type: 'server', guildId: c.req.param('guildId') }, typeof index === 'number' ? { type: 'card', index } : { type: 'poster' });
  });
  router.get('/api/og/wrapped/server/:guildId/slide/:file', (c) => {
    const index = indexOf(c.req.param('file'));
    return serveImage(c, { type: 'server', guildId: c.req.param('guildId') }, { type: 'slide', index: index ?? 9999 });
  });

  // ---- Page pour les robots -------------------------------------------------
  async function pageInput(c: Context, target: ShareTarget, mosaic: boolean, lang?: ShareLocale): Promise<SharePageInput> {
    const subject = await loadShareSubject(target, readers, lang);
    return {
      subject,
      canonicalUrl: `${resolveDashboardOrigin(c)}${canonicalPath(target)}`,
      apiOrigin: resolveApiOrigin(c),
      imageBase: imageBaseOf(target),
      mosaic,
      lang,
    };
  }

  async function servePage(c: Context, target: ShareTarget, mosaic: boolean, lang?: ShareLocale) {
    if (limited(c)) return tooMany(c);
    const html = renderSharePage(await pageInput(c, target, mosaic, lang));
    c.header('Content-Type', 'text/html; charset=utf-8');
    c.header('Cache-Control', `public, max-age=${PAGE_CACHE_SECONDS}`);
    c.header('X-Robots-Tag', 'noindex, nofollow');
    return c.body(html);
  }

  router.get('/w/:token', (c) => servePage(c, { type: 'token', token: c.req.param('token') }, c.req.query('layout') === 'mosaic', langOf(c)));
  router.get('/w/s/:guildId', (c) => servePage(c, { type: 'server', guildId: c.req.param('guildId') }, c.req.query('layout') === 'mosaic', langOf(c)));

  /** `/wrapped[?guild=…&lang=…]`, le lien que les membres collent dans Discord. `null` pour tout autre chemin. */
  function launchInput(c: Context, raw: string | undefined): SharePageInput | null {
    const url = URL.parse(raw ?? '', 'http://x');
    if (!url || url.pathname.replace(/\/$/, '') !== '/wrapped') return null;
    const guild = url.searchParams.get('guild') ?? '';
    const lang = parseShareLang(url.searchParams.get('lang'));
    const locale = lang ?? DEFAULT_SHARE_LOCALE;
    const { launch } = shareText(locale);
    return {
      subject: { ...genericSubject(locale), summary: launch.description },
      title: launch.heading,
      openLabel: launch.open,
      canonicalUrl: `${resolveDashboardOrigin(c)}/wrapped${/^\d{17,20}$/.test(guild) ? `?guild=${guild}` : ''}`,
      apiOrigin: resolveApiOrigin(c),
      imageBase: '/api/og/wrapped/launch',
      mosaic: false,
      lang,
    };
  }

  // Le proxy du dashboard envoie les robots sur /api/og/preview?path=<chemin demandé> : les chemins /w/... sont
  // pris ici avant le routeur OG général, sans toucher au dashboard.
  router.use('/api/og/preview', async (c, next) => {
    const path = c.req.query('path') ?? c.req.header('x-original-uri');
    const launch = launchInput(c, path);
    if (launch) {
      if (limited(c)) return tooMany(c);
      c.header('Content-Type', 'text/html; charset=utf-8');
      c.header('Cache-Control', `public, max-age=${PAGE_CACHE_SECONDS}`);
      return c.body(renderSharePage(launch));
    }
    const parsed = parseSharePath(path);
    return parsed ? servePage(c, parsed.target, parsed.mosaic, parsed.lang) : next();
  });

  router.use('/api/og/oembed', async (c, next) => {
    let target: URL;
    try {
      target = new URL(c.req.query('url') ?? '');
    } catch {
      return next();
    }
    const parsed = parseSharePath(`${stripPublicBase(target.pathname)}${target.search}`);
    const launch = launchInput(c, `${stripPublicBase(target.pathname)}${target.search}`);
    if (!parsed && !launch) return next();
    if (limited(c)) return tooMany(c);
    const known = new Set([getDashboardUrl().replace(/\/$/, ''), publicOriginOf(getDashboardUrl()), ...getAllInstances().map((instance) => instance.dashboardOrigin)]);
    if (!known.has(target.origin)) return c.json({ error: 'URL hors du domaine' }, 400);
    c.header('Cache-Control', `public, max-age=${PAGE_CACHE_SECONDS}`);
    return c.json(shareOembed(launch ?? await pageInput(c, parsed!.target, parsed!.mosaic, parsed!.lang)));
  });

  logger.debug('WrappedShare', 'Routes /api/og/wrapped/* et /w/* enregistrées');
  return router;
}
