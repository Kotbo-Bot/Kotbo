import { describe, expect, test } from 'bun:test';
import { fetchShareImage, shareImageUrl, sharePageUrl, shareSlideIndex, shareSource } from './shareImages';

const member = { slides: [{ id: 'intro' }, { id: 'messages' }, { id: 'voice' }, { id: 'accomplices' }, { id: 'personality' }, { id: 'end' }] } as never;
const server = { slides: [{ id: 'intro' }, { id: 'activity' }, { id: 'podium' }, { id: 'climate', data: { pulseAverage: null } }, { id: 'staffSummary' }] } as never;

describe('shareSlideIndex', () => {
  test('numérote parmi les slides qui ont une image', () => {
    expect(shareSlideIndex('member', member, 'messages')).toBe(0);
    expect(shareSlideIndex('member', member, 'voice')).toBe(1);
    expect(shareSlideIndex('member', member, 'personality')).toBe(2);
  });
  test('les slides sans image donnent null', () => {
    for (const id of ['intro', 'accomplices', 'end', 'absente']) expect(shareSlideIndex('member', member, id)).toBeNull();
  });
  test('serveur : le podium et un climat sans moyenne sont écartés', () => {
    expect(shareSlideIndex('server', server, 'intro')).toBe(0);
    expect(shareSlideIndex('server', server, 'staffSummary')).toBe(2);
    expect(shareSlideIndex('server', server, 'podium')).toBeNull();
    expect(shareSlideIndex('server', server, 'climate')).toBeNull();
  });
  test('global, staff et bande-annonce n’ont pas d’image serveur', () => {
    expect(shareSlideIndex('global', member, 'messages')).toBeNull();
    expect(shareSlideIndex('member', null, 'messages')).toBeNull();
  });
});

describe('shareSource et URLs', () => {
  test('un Wrapped privé n’a pas de source', () => {
    expect(shareSource('member', 'g', { shared: false, token: null, sharedAt: null }, null)).toBeNull();
    expect(shareSource('server', 'g', null, { publicEnabled: false })).toBeNull();
    expect(shareSource('staff', 'g', null, null)).toBeNull();
  });
  test('URLs des images et des pages', () => {
    const token = shareSource('member', 'g', { shared: true, token: 'abc', sharedAt: null }, null)!;
    const srv = shareSource('server', '123', null, { publicEnabled: true })!;
    expect(shareImageUrl(token, 2, '')).toBe('/api/og/wrapped/abc/slide/2.png');
    expect(shareImageUrl(srv, 'recap', 'https://api.x')).toBe('https://api.x/api/og/wrapped/server/123/slide/recap.png');
    expect(sharePageUrl('https://d.x', token, 'mosaic')).toBe('https://d.x/w/abc');
    expect(sharePageUrl('https://d.x', srv, 'mosaic')).toBe('https://d.x/w/s/123?layout=mosaic');
    expect(sharePageUrl('https://d.x', srv)).toBe('https://d.x/w/s/123');
  });
});

describe('fetchShareImage', () => {
  const answer = (init: ResponseInit, body: BlobPart = 'x') => (async () => new Response(new Blob([body], { type: (init.headers as Record<string, string>)?.['Content-Type'] ?? '' }), init)) as unknown as typeof fetch;
  test('renvoie le PNG', async () => {
    const blob = await fetchShareImage('/x', answer({ status: 200, headers: { 'Content-Type': 'image/png' } }));
    expect(blob.size).toBe(1);
  });
  test('une erreur HTTP ou un autre type de contenu est une erreur', async () => {
    await expect(fetchShareImage('/x', answer({ status: 503 }))).rejects.toThrow();
    await expect(fetchShareImage('/x', answer({ status: 200, headers: { 'Content-Type': 'text/html' } }))).rejects.toThrow();
  });
});
