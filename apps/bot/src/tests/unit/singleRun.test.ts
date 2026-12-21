import { describe, expect, test } from 'bun:test';
import { claimTick } from '../../infra/singleRun.js';

function fakeRedis() {
  const keys = new Set<string>();
  return {
    async set(key: string, _v: string, _px: 'PX', _ttl: number, _nx: 'NX') {
      if (keys.has(key)) return null;
      keys.add(key);
      return 'OK';
    },
  };
}

describe('claimTick', () => {
  test('un seul appelant obtient la fenêtre', async () => {
    const redis = fakeRedis();
    expect(await claimTick('t', 1000, redis)).toBe(true);
    expect(await claimTick('t', 1000, redis)).toBe(false);
    expect(await claimTick('autre', 1000, redis)).toBe(true);
  });

  test('sans Redis, la tâche tourne', async () => {
    expect(await claimTick('t', 1000, null)).toBe(true);
  });

  test('Redis en erreur : la tâche tourne', async () => {
    const redis = { set: async () => { throw new Error('down'); } };
    expect(await claimTick('t', 1000, redis)).toBe(true);
  });
});
