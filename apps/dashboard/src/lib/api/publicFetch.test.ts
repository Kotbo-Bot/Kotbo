import { afterEach, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getLocale } from '../i18n';
import { publicFetch } from './publicFetch';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

describe('publicFetch', () => {
  test('annonce la langue de la page et garde la requête', async () => {
    const sent: RequestInit[] = [];
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      sent.push(init);
      return new Response('{}');
    }) as unknown as typeof fetch;

    await publicFetch('/api/public/x', { method: 'POST', body: 'a', headers: { 'Content-Type': 'application/json' } });

    const headers = new Headers(sent[0]!.headers);
    expect(headers.get('Accept-Language')).toBe(getLocale());
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(sent[0]!.method).toBe('POST');
    expect(sent[0]!.body).toBe('a');
  });

  /** Sans langue annoncée, le texte d'erreur affiché peut être dans une autre langue que la page. */
  test('aucun écran n\'affiche l\'erreur d\'un `fetch` direct', () => {
    const SRC = join(import.meta.dir, '../..');
    /** Leur `fetch` direct ne lit aucune erreur : celles qu'ils affichent viennent d'`authorizedFetch`. */
    const ALLOWED = ['lib/api/site.ts', 'pages/Profile.svelte'];
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return files(path);
      return /\.(?:svelte|ts)$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
    });
    const offenders = files(SRC)
      .filter((path) => !/(?:^|\/)(?:demo|admin|paraglide)\//.test(relative(SRC, path).replaceAll('\\', '/')))
      .filter((path) => {
        const code = readFileSync(path, 'utf-8');
        return /(?<![\w.])fetch\(/.test(code) && /\b(?:err|error|data|body)\??\.error\b/.test(code);
      })
      .map((path) => relative(SRC, path).replaceAll('\\', '/'));
    expect(offenders.filter((file) => !ALLOWED.includes(file))).toEqual([]);
  });
});
