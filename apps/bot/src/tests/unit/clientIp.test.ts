import { afterEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { clientIp, relayedClientIp } from '../../api/shared/clientIp.js';

const app = new Hono();
app.get('/direct', (c) => c.json(clientIp(c)));
app.get('/relayed', (c) => c.json(relayedClientIp(c)));

const read = async (path: string, headers: Record<string, string> = {}, env: object = {}) =>
  (await app.request(path, { headers }, env)).json();

const CLOUDFLARE_EDGE = '172.70.1.2';
const savedSecret = process.env.SITE_PROXY_SECRET;

afterEach(() => {
  if (savedSecret === undefined) delete process.env.SITE_PROXY_SECRET;
  else process.env.SITE_PROXY_SECRET = savedSecret;
});

describe('IP du visiteur', () => {
  test('derrière Cloudflare, celle que Cloudflare annonce', async () => {
    expect(await read('/direct', { 'x-forwarded-for': CLOUDFLARE_EDGE, 'cf-connecting-ip': '203.0.113.7' })).toBe('203.0.113.7');
    expect(await read('/direct', { 'x-forwarded-for': '2606:4700::1', 'cf-connecting-ip': '2001:db8::7' })).toBe('2001:db8::7');
  });

  test('une adresse glissée en tête de X-Forwarded-For ne compte pas', async () => {
    expect(await read('/direct', { 'x-forwarded-for': `1.1.1.1, ${CLOUDFLARE_EDGE}`, 'cf-connecting-ip': '203.0.113.7' })).toBe('203.0.113.7');
    expect(await read('/direct', { 'x-forwarded-for': '1.1.1.1, 198.51.100.4' })).toBe('198.51.100.4');
  });

  test('hors Cloudflare, CF-Connecting-IP est ignoré', async () => {
    expect(await read('/direct', { 'x-forwarded-for': '198.51.100.4', 'cf-connecting-ip': '203.0.113.7' })).toBe('198.51.100.4');
  });

  test('sans proxy, celle de la connexion', async () => {
    expect(await read('/direct', { 'cf-connecting-ip': '203.0.113.7' }, { ip: '127.0.0.1' })).toBe('127.0.0.1');
    expect(await read('/direct')).toBeNull();
  });

  test("l'IP relayée par le dashboard n'est lue que sur ses routes, et avec le secret s'il existe", async () => {
    const headers = { 'x-forwarded-for': '198.51.100.4', 'x-kotbo-visitor-ip': '203.0.113.7' };
    delete process.env.SITE_PROXY_SECRET;
    expect(await read('/relayed', headers)).toBe('203.0.113.7');
    expect(await read('/direct', headers)).toBe('198.51.100.4');

    process.env.SITE_PROXY_SECRET = 'secret';
    expect(await read('/relayed', headers)).toBe('198.51.100.4');
    expect(await read('/relayed', { ...headers, 'x-kotbo-site-proxy-secret': 'secret' })).toBe('203.0.113.7');
  });
});
