import { describe, expect, test } from 'bun:test';
import { AegisClient, parseTopicResponse } from '../../services/moderation/aegis/aegisClient.js';
import { summarizeTopics } from '../../services/moderation/aegis/aegisInsights.js';

describe('sujets AegisAI', () => {
  test('lit la réponse et refuse ce qui n’est pas un sujet', () => {
    expect(parseTopicResponse({ topics: [{ label: 'jeux_video', score: 0.8 }] })).toEqual(['jeux_video']);
    expect(parseTopicResponse({ topics: [] })).toEqual([]);
    expect(parseTopicResponse({ topics: [{ label: '_all', score: 1 }] })).toBeNull();
    expect(parseTopicResponse({ error: 'x' })).toBeNull();
  });

  test('une panne de /topic n’ouvre pas le circuit', async () => {
    const client = new AegisClient({ apiKey: 'k', fetchImpl: async () => new Response('', { status: 503 }) });
    for (let i = 0; i < 10; i += 1) await expect(client.topic('bonjour')).rejects.toThrow();
    expect(client.status().circuit).toBe('closed');
    expect(client.takeWindow().overloaded).toBe(0);
  });

  test('classe les sujets, leur part et le sujet de chaque salon', () => {
    const row = (dateKey: string, channelId: string, topic: string, messages: number, toxic = 0) => ({ dateKey, channelId, topic, messages, toxic });
    const out = summarizeTopics(
      [
        row('2026-01-01', 'a', '_all', 10), row('2026-01-01', 'a', 'bavardage', 8), row('2026-01-01', 'a', 'sport', 2, 1),
        row('2026-01-02', 'a', '_all', 10), row('2026-01-02', 'a', 'musique', 3), row('2026-01-02', 'a', 'sport', 2),
      ],
      [{ topic: '_all', messages: 10 }, { topic: 'sport', messages: 1 }],
      ['2026-01-01', '2026-01-02'],
    );
    expect(out.classified).toBe(20);
    expect(out.items.find((t) => t.topic === 'sport')).toMatchObject({ messages: 4, share: 20, previousShare: 10, toxicRate: 25, spark: [2, 2] });
    expect(out.byChannel.get('a')).toBe('sport');
  });
});
