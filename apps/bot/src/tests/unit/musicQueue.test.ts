import { describe, expect, test } from 'bun:test';
import { MusicQueue, QUEUE_LIMIT, type QueuedTrack } from '../../services/music/musicQueue.js';
import { formatDuration, parsePosition } from '../../services/music/musicFormat.js';

describe('formats musique', () => {
  test('formatDuration', () => {
    expect(formatDuration(174_000)).toBe('2:54');
    expect(formatDuration(3_774_000)).toBe('1:02:54');
    expect(formatDuration(-5)).toBe('0:00');
  });

  test('parsePosition accepte secondes et m:s, refuse le reste', () => {
    expect(parsePosition('90')).toBe(90_000);
    expect(parsePosition(' 1:30 ')).toBe(90_000);
    expect(parsePosition('1:02:30')).toBe(3_750_000);
    expect(parsePosition('abc')).toBeNull();
    expect(parsePosition('1:2:3:4')).toBeNull();
    expect(parsePosition('')).toBeNull();
  });
});

const track = (title: string): QueuedTrack => ({
  encoded: title, title, author: 'a', length: 1000, isStream: false, sourceName: 'youtube', requesterId: 'u',
});

function queueOf(...titles: string[]): MusicQueue {
  const q = new MusicQueue();
  q.add(titles.map(track));
  return q;
}

describe('MusicQueue', () => {
  test('enchaîne les pistes puis se termine', () => {
    const q = queueOf('a', 'b');
    expect(q.next()?.title).toBe('a');
    expect(q.next()?.title).toBe('b');
    expect(q.next()).toBeNull();
    expect(q.history.map((t) => t.title)).toEqual(['a', 'b']);
  });

  test('la boucle titre rejoue la piste, sauf si on la passe', () => {
    const q = queueOf('a', 'b');
    q.next();
    q.loop = 'track';
    expect(q.next()?.title).toBe('a');
    expect(q.skip()?.title).toBe('b');
  });

  test('la boucle file remet la piste jouée en fin de file', () => {
    const q = queueOf('a', 'b');
    q.loop = 'queue';
    q.next();
    q.next();
    expect(q.next()?.title).toBe('a');
  });

  test('skip(n) saute plusieurs pistes sans les mettre dans l’historique', () => {
    const q = queueOf('a', 'b', 'c', 'd');
    q.next();
    expect(q.skip(3)?.title).toBe('d');
    expect(q.history.map((t) => t.title)).toEqual(['a']);
  });

  test('back revient en arrière et remet la piste courante en tête', () => {
    const q = queueOf('a', 'b', 'c');
    q.next();
    q.next();
    expect(q.back()?.title).toBe('a');
    expect(q.upcoming.map((t) => t.title)).toEqual(['b', 'c']);
    expect(queueOf('x').back()).toBeNull();
  });

  test('cycleLoop tourne sur les trois modes', () => {
    const q = new MusicQueue();
    expect([q.cycleLoop(), q.cycleLoop(), q.cycleLoop()]).toEqual(['track', 'queue', 'off']);
  });

  test('add respecte le plafond de la file', () => {
    const q = new MusicQueue();
    const many = Array.from({ length: QUEUE_LIMIT + 10 }, (_, i) => track(String(i)));
    expect(q.add(many)).toBe(QUEUE_LIMIT);
    expect(q.add([track('x')])).toBe(0);
  });

  test('shuffle garde les mêmes pistes', () => {
    const q = queueOf('a', 'b', 'c', 'd');
    q.shuffle(() => 0);
    expect(q.upcoming.map((t) => t.title).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(q.upcoming[0].title).toBe('b');
  });
});
