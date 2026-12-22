import { expect, test } from 'bun:test';
import { Hono } from 'hono';
import { requestLocale } from '../../api/shared/requestLocale.js';

const app = new Hono().get('/', (c) => c.text(requestLocale(c)));
const read = async (lang?: string) => (await app.request('/', lang ? { headers: { 'Accept-Language': lang } } : {})).text();

test('suit la langue annoncée, le français à défaut', async () => {
  expect(await read('en-US,en;q=0.9')).toBe('en');
  expect(await read('fr-FR,fr;q=0.9,en;q=0.8')).toBe('fr');
  expect(await read()).toBe('fr');
});
