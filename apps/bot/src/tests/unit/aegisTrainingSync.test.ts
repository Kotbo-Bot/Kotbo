import { describe, expect, mock, test } from 'bun:test';

// Le service importe le module Discord et la base : on ne teste ici que la logique pure.
mock.module('../../utils/db.js', () => ({ default: {}, prisma: {}, prismaRead: {} }));
mock.module('../../modules/aegis.module.js', () => ({ buildMessageJob: async () => null, isHumanGuildMessage: () => true }));

const { HEARTBEAT_STALE_MS, compareSnowflakes, isStale, nextState, readTrainingSync } = await import('../../services/moderation/aegis/aegisTrainingSync');

const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
const state = (overrides: Record<string, unknown> = {}) => readTrainingSync({ status: 'IN_PROGRESS', startedAt: at(1000), heartbeatAt: at(1000), doneThrough: '200', current: { channelId: '300', name: 'général', before: '999' }, scanned: 50, queued: 40, ...overrides })!;

describe('aegisTrainingSync', () => {
  test('compare les identifiants comme des nombres, pas comme du texte', () => {
    expect(compareSnowflakes('999', '1000')).toBe(-1);
    expect(compareSnowflakes('1000', '999')).toBe(1);
    expect(compareSnowflakes('5', '5')).toBe(0);
  });

  test('un état illisible est ignoré', () => {
    expect(readTrainingSync(null)).toBeNull();
    expect(readTrainingSync({ status: 'IN_PROGRESS' })).toBeNull();
  });

  test("un renvoi en cours dont plus rien n'écrit est interrompu, un renvoi terminé jamais", () => {
    expect(isStale(state())).toBe(false);
    expect(isStale(state({ heartbeatAt: at(HEARTBEAT_STALE_MS + 1000) }))).toBe(true);
    expect(isStale(state({ status: 'COMPLETED', heartbeatAt: at(HEARTBEAT_STALE_MS * 10) }))).toBe(false);
  });

  test('un renvoi interrompu ou en échec reprend ses curseurs', () => {
    for (const status of ['IN_PROGRESS', 'FAILED']) {
      const next = nextState(state({ status, error: 'boum' }));
      expect(next.status).toBe('PENDING');
      expect(next.error).toBeUndefined();
      expect(next.doneThrough).toBe('200');
      expect(next.current?.before).toBe('999');
      expect(next.scanned).toBe(50);
    }
  });

  test('un renvoi terminé, annulé ou jamais lancé repart de zéro', () => {
    for (const previous of [state({ status: 'COMPLETED' }), state({ status: 'CANCELLED' }), null]) {
      const next = nextState(previous);
      expect(next.status).toBe('PENDING');
      expect(next.doneThrough).toBeNull();
      expect(next.current).toBeNull();
      expect(next.scanned).toBe(0);
      expect(next.queued).toBe(0);
    }
  });
});
