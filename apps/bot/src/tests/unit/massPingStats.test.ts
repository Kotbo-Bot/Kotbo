import { describe, expect, test } from 'bun:test';
import { MassPingTracker, summarizePings } from '../../services/analytics/massPingStatsService.js';

const MIN = 60_000;
const ping = (at: number) => ({ guildId: 'g', channelId: 'c', authorId: 'a', kind: 'everyone' as const, at });

describe('MassPingTracker', () => {
  test("compare l'heure d'après à l'heure d'avant", () => {
    const tracker = new MassPingTracker(0);
    tracker.onMessage('g', 'old', 1 * MIN); // plus d'une heure avant : ignoré
    tracker.onMessage('g', 'u1', 100 * MIN);
    tracker.onLeave('g', 101 * MIN);
    tracker.onMessage('g', 'a', 120 * MIN); // le message qui mentionne
    tracker.onPing(ping(120 * MIN));
    tracker.onMessage('g', 'u1', 121 * MIN);
    tracker.onMessage('g', 'u2', 122 * MIN);
    tracker.onMessage('g', 'u2', 123 * MIN);
    tracker.onLeave('g', 130 * MIN);
    tracker.onMessage('other', 'x', 131 * MIN);
    tracker.onMessage('g', 'late', 181 * MIN);

    expect(tracker.sweep(150 * MIN)).toEqual([]);
    const [done] = tracker.sweep(182 * MIN);
    expect(done).toMatchObject({ messagesBefore: 1, activeBefore: 1, leavesBefore: 1, messagesAfter: 3, activeAfter: 2, leavesAfter: 1 });
    expect(tracker.sweep(183 * MIN)).toEqual([]);
  });

  test('une mention en cours de mesure survit à un redémarrage', () => {
    const before = new MassPingTracker(0);
    before.onPing(ping(10 * MIN));
    before.onMessage('g', 'u1', 11 * MIN);
    const after = new MassPingTracker(12 * MIN);
    after.restore(JSON.parse(JSON.stringify(before.snapshot())));
    after.onMessage('g', 'u1', 13 * MIN);
    after.onMessage('g', 'u2', 14 * MIN);
    expect(after.sweep(71 * MIN)[0]).toMatchObject({ messagesAfter: 3, activeAfter: 2 });
  });

  test("serveur suivi depuis moins d'une heure : pas de comparaison", () => {
    const tracker = new MassPingTracker(0);
    tracker.markUnseen('g', 100 * MIN);
    tracker.onPing(ping(120 * MIN));
    tracker.onPing(ping(161 * MIN));
    expect(tracker.sweep(300 * MIN).map((p) => p.messagesBefore)).toEqual([null, 0]);
  });

  test("sans heure d'observation avant, pas de comparaison", () => {
    const tracker = new MassPingTracker(0);
    tracker.onPing(ping(10 * MIN));
    const rows = tracker.sweep(71 * MIN).map((r, i) => ({ ...r, id: String(i) }));
    expect(rows[0]).toMatchObject({ messagesBefore: null, leavesBefore: null });
    expect(summarizePings(rows)).toMatchObject({ pings: 1, compared: 0, messagesAfter: null });
  });
});
