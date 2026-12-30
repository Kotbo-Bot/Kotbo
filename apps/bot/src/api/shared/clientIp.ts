import { BlockList, isIP } from 'node:net';
import type { Context } from 'hono';
import { SITE_PROXY_SECRET_HEADER, isTrustedSiteProxy } from '../../services/site/siteProxyAuth.js';

/** Plages publiées sur https://www.cloudflare.com/ips/ (relevées le 2026-12-30, elles ne changent presque jamais). */
const CLOUDFLARE_RANGES = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
  '2a06:98c0::/29', '2c0f:f248::/32',
];

const cloudflare = new BlockList();
for (const range of CLOUDFLARE_RANGES) {
  const [address = '', prefix] = range.split('/');
  cloudflare.addSubnet(address, Number(prefix), isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

const lastEntry = (header: string | undefined): string | null =>
  header?.split(',').at(-1)?.trim().replace(/^::ffff:/i, '') || null;

/**
 * IP du visiteur, `null` si rien ne la donne.
 *
 * Seule la dernière adresse de `X-Forwarded-For` est sûre : notre proxy
 * l'écrit, le visiteur choisit celles d'avant. Quand c'est une adresse de
 * Cloudflare, le vrai visiteur est dans `CF-Connecting-IP` ; sinon cet en-tête
 * a pu être inventé (appel direct au serveur, domaine perso) et on l'ignore.
 */
export function clientIp(c: Context): string | null {
  const nearest = lastEntry(c.req.header('x-forwarded-for'));
  if (!nearest) return (c.env as { ip?: string } | undefined)?.ip ?? null;
  const visitor = c.req.header('cf-connecting-ip')?.trim();
  const family = isIP(nearest);
  if (visitor && isIP(visitor) && family && cloudflare.check(nearest, family === 6 ? 'ipv6' : 'ipv4')) return visitor;
  return nearest;
}

/**
 * Même chose pour les routes que le nginx du dashboard relaie (`/s/`, aperçus
 * de liens) : vue d'ici, la requête vient du serveur lui-même, et tous les
 * visiteurs partageraient une seule limite. À réserver à ces routes, car
 * l'en-tête n'est prouvé que si `SITE_PROXY_SECRET` est défini.
 */
export function relayedClientIp(c: Context): string | null {
  const relayed = lastEntry(c.req.header('x-kotbo-visitor-ip'));
  if (relayed && isIP(relayed) && isTrustedSiteProxy(c.req.header(SITE_PROXY_SECRET_HEADER), process.env.SITE_PROXY_SECRET)) return relayed;
  return clientIp(c);
}
