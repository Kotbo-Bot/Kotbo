import { expect, test } from 'bun:test';
import { Hono } from 'hono';
import { labelHiddenChannels } from '../../api/hono/middleware/hiddenChannels.js';

const app = new Hono();
app.use('*', labelHiddenChannels);
app.get('/list', (c) => c.json([{ name: '___hidden___' }, { name: 'général' }]));
app.get('/export', (c) => c.body('{"name":"___hidden___"}', 200, {
  'Content-Type': 'application/json',
  'Content-Disposition': 'attachment; filename="b.json"',
}));

test('les listes reçoivent un libellé dans la langue demandée', async () => {
  for (const [lang, word] of [['fr', 'masqué'], ['en', 'Hidden']]) {
    const [hidden, visible] = await (await app.request('/list', { headers: { 'accept-language': lang! } })).json();
    expect(hidden.name).toContain(word);
    expect(visible.name).toBe('général');
  }
});

test('un fichier téléchargé garde la valeur brute', async () => {
  expect(await (await app.request('/export')).text()).toContain('___hidden___');
});
