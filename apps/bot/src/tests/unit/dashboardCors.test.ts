import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { dashboardCors } from '../../api/hono/middleware/cors.js';

describe('dashboardCors', () => {
  const app = new Hono();
  app.use('*', dashboardCors());
  app.get('/api/public/stats', (c) => c.json({ ok: true }));
  app.post('/api/user/rank-card/preview', (c) =>
    c.body(new Uint8Array([1, 2, 3]), 200, {
      'Content-Type': 'image/png',
      'X-Rank-Card-Preview': 'sample',
    }),
  );
  app.get('/api/public/forms/sample', () =>
    new Response(JSON.stringify({ id: 'sample', name: 'Formulaire' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  const csp = "default-src 'none'; img-src https:; frame-ancestors *";
  app.get('/api/site/page', () => new Response('<p></p>', { headers: { 'Content-Security-Policy': csp } }));
  app.get('/api/site/context', (c) => c.body('<p></p>', 200, { 'Content-Security-Policy': csp }));

  test('reflects dash.kotbo.fr origin in Access-Control-Allow-Origin', async () => {
    const res = await app.request('/api/public/stats', {
      headers: { Origin: 'https://dash.kotbo.fr' },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://dash.kotbo.fr');
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true');
  });

  test('reflects kotbo.fr landing origin', async () => {
    const res = await app.request('/api/public/stats', {
      headers: { Origin: 'https://kotbo.fr' },
    });

    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://kotbo.fr');
  });

  test('handles OPTIONS preflight for dash.kotbo.fr', async () => {
    const res = await app.request('/api/public/stats', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://dash.kotbo.fr',
        'Access-Control-Request-Method': 'GET',
      },
    });

    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://dash.kotbo.fr');
  });

  test('preserves CORS headers on binary c.body response for beta.kotbo.fr', async () => {
    const res = await app.request('/api/user/rank-card/preview', {
      method: 'POST',
      headers: { Origin: 'https://beta.kotbo.fr' },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://beta.kotbo.fr');
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain('X-Rank-Card-Preview');
  });

  test('preserves CORS headers on raw Response for beta.kotbo.fr', async () => {
    const res = await app.request('/api/public/forms/sample', {
      headers: { Origin: 'https://beta.kotbo.fr' },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://beta.kotbo.fr');
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'self';");
  });

  // Régression : la CSP commune écrasait celle des sites (avatars et appels à l'API bloqués).
  test('keeps the Content-Security-Policy set by the route', async () => {
    for (const path of ['/api/site/page', '/api/site/context']) {
      const res = await app.request(path);
      expect(res.headers.get('Content-Security-Policy')).toBe(csp);
      expect(res.headers.get('X-Frame-Options')).toBeNull();
    }
  });
});
