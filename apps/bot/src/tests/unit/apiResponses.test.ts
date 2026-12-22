import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { useApiResponses } from '../../api/hono/middleware/responses.js';
import { HIDDEN_CHANNEL_NAME } from '../../utils/hiddenChannel.js';

const app = new Hono();
useApiResponses(app);
for (const area of ['dashboard', 'public', 'verify', 'user']) {
  app.get(`/api/${area}/refus`, (c) => c.json({ error: 'Accès refusé' }, 403));
  app.get(`/api/${area}/salon`, (c) => c.json({ name: HIDDEN_CHANNEL_NAME }));
  app.get(`/api/${area}/panne`, () => { throw new Error('panne'); });
}
app.onError((_err, c) => c.json({ error: 'Erreur interne du serveur' }, 500));

async function read(path: string) {
  const res = await app.request(path, { headers: { 'Accept-Encoding': 'gzip', 'Accept-Language': 'en' } });
  const compressed = res.headers.get('content-encoding') === 'gzip';
  const body = compressed ? res.body!.pipeThrough(new DecompressionStream('gzip')) : res.body;
  return { compressed, body: await new Response(body).json() };
}

describe('réponses de l\'API', () => {
  test('les erreurs sont traduites partout, y compris une panne', async () => {
    for (const area of ['dashboard', 'public', 'verify', 'user']) {
      expect((await read(`/api/${area}/refus`)).body).toEqual({ error: 'Access denied' });
      expect((await read(`/api/${area}/panne`)).body.error).not.toContain('Erreur');
    }
  });

  test('le nom d\'un salon masqué est remplacé avant la compression', async () => {
    const { compressed, body } = await read('/api/dashboard/salon');
    expect(compressed).toBe(true);
    expect(body.name).not.toBe(HIDDEN_CHANNEL_NAME);
  });
});
