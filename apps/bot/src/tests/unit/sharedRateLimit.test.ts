/**
 * Limite partagée entre les instances du bot : un compteur Redis par fenêtre,
 * et la limite locale du processus quand Redis manque ou ne répond pas.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { completeModuleMock } from '../helpers/moduleMock.js';

let counters: Map<string, number>;
let redisAvailable = true;
let redisFails = false;
const pexpire = mock(async (_key: string, _ms: number) => 1);

const redis = {
  incr: async (key: string) => {
    if (redisFails) throw new Error('ECONNREFUSED');
    const next = (counters.get(key) ?? 0) + 1;
    counters.set(key, next);
    return next;
  },
  pexpire,
};

const source = path.resolve(import.meta.dir, '../../infra/redis.ts');
for (const suffixe of ['.ts', '.js']) {
  mock.module(path.resolve(import.meta.dir, `../../infra/redis${suffixe}`), () => completeModuleMock(source, {
    getRedis: () => (redisAvailable ? redis : null),
  }));
}

const { checkSharedRateLimit } = await import('../../api/shared/rateLimit.js');

const NOW = 1_800_000_000_000;

beforeEach(() => {
  counters = new Map();
  redisAvailable = true;
  redisFails = false;
  pexpire.mockClear();
});

describe('checkSharedRateLimit', () => {
  test('accepte jusqu\'à la limite, puis refuse dans la même fenêtre', async () => {
    const local = new Map<string, number[]>();
    expect(await checkSharedRateLimit('bday-test:1', 2, 60_000, local, NOW)).toBe(true);
    expect(await checkSharedRateLimit('bday-test:1', 2, 60_000, local, NOW + 1)).toBe(true);
    expect(await checkSharedRateLimit('bday-test:1', 2, 60_000, local, NOW + 2)).toBe(false);
  });

  test('le compteur est commun à toutes les instances, chacune ayant sa propre mémoire locale', async () => {
    expect(await checkSharedRateLimit('bday-test:1', 1, 60_000, new Map(), NOW)).toBe(true);
    expect(await checkSharedRateLimit('bday-test:1', 1, 60_000, new Map(), NOW + 1)).toBe(false);
  });

  test('la fenêtre suivante repart de zéro, et le compteur expire avec sa fenêtre', async () => {
    const local = new Map<string, number[]>();
    expect(await checkSharedRateLimit('bday-test:1', 1, 60_000, local, NOW)).toBe(true);
    expect(await checkSharedRateLimit('bday-test:1', 1, 60_000, local, NOW + 60_000)).toBe(true);
    expect(pexpire).toHaveBeenCalledTimes(2);
    expect(pexpire.mock.calls[0]?.[1]).toBe(60_000);
  });

  test('sans Redis, la limite locale du processus prend le relais', async () => {
    redisAvailable = false;
    const local = new Map<string, number[]>();
    expect(await checkSharedRateLimit('bday-test:1', 1, 60_000, local, NOW)).toBe(true);
    expect(await checkSharedRateLimit('bday-test:1', 1, 60_000, local, NOW)).toBe(false);
  });

  test('Redis en panne : la limite locale prend le relais au lieu de tout refuser', async () => {
    redisFails = true;
    const local = new Map<string, number[]>();
    expect(await checkSharedRateLimit('bday-test:1', 1, 60_000, local, NOW)).toBe(true);
    expect(await checkSharedRateLimit('bday-test:1', 1, 60_000, local, NOW)).toBe(false);
  });
});
