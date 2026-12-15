import { describe, it, expect, mock, beforeEach } from 'bun:test';

const keyRows = new Map<string, { id: string; revokedAt: Date | null; lastUsedAt: Date | null }>();
const update = mock(async () => ({}));

mock.module('../../utils/db.js', () => ({
  default: {
    adminWidgetKey: {
      findUnique: async ({ where }: { where: { keyHash: string } }) => keyRows.get(where.keyHash) ?? null,
      update,
    },
    guild: { findMany: async () => [{ id: '1', plan: 'PLUS' }, { id: '2', plan: 'PLUS' }, { id: '9', plan: 'PLUS' }] },
    botInstanceStats: { findMany: async () => [{ guildCount: 5, userCount: 500 }, { guildCount: 1, userCount: 10 }] },
  },
}));
mock.module('../../utils/cache.js', () => ({ cache: { wrap: async (_k: string, _t: number, load: () => unknown) => load() } }));
mock.module('../../api/shared/sharding.js', () => ({
  collectShardGuilds: async () => [
    { id: '1', name: 'Petit', memberCount: 10 },
    { id: '2', name: 'Gros', memberCount: 100 },
    { id: '3', name: 'Gratuit', memberCount: 50 },
  ],
}));

const { generateWidgetKey, hashWidgetKey, verifyWidgetKey, getWidgetSummary } = await import('../../services/system/adminWidgetService.js');

beforeEach(() => {
  keyRows.clear();
  update.mockClear();
});

describe('clé de widget', () => {
  it('a le format attendu par la route publique', () => {
    expect(generateWidgetKey().fullKey).toMatch(/^kbw_[a-f0-9]{64}$/);
  });

  it('accepte une clé active et refuse une clé inconnue ou révoquée', async () => {
    const { fullKey } = generateWidgetKey();
    expect(await verifyWidgetKey(fullKey)).toBe(false);

    keyRows.set(hashWidgetKey(fullKey), { id: 'k', revokedAt: null, lastUsedAt: null });
    expect(await verifyWidgetKey(fullKey)).toBe(true);
    expect(update).toHaveBeenCalledTimes(1);

    keyRows.set(hashWidgetKey(fullKey), { id: 'k', revokedAt: new Date(), lastUsedAt: null });
    expect(await verifyWidgetKey(fullKey)).toBe(false);
  });

  it('n\'écrit pas lastUsedAt à chaque appel', async () => {
    const { fullKey } = generateWidgetKey();
    keyRows.set(hashWidgetKey(fullKey), { id: 'k', revokedAt: null, lastUsedAt: new Date() });
    await verifyWidgetKey(fullKey);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('getWidgetSummary', () => {
  it('compte les serveurs couverts, le réseau et les payants présents, du plus gros au plus petit', async () => {
    const s = await getWidgetSummary({} as never);
    expect(s.covered).toEqual({ servers: 3, members: 160 });
    expect(s.network).toEqual({ servers: 6, members: 510 });
    // Le serveur 9, payant mais absent du bot, n'est pas compté.
    expect(s.paid.servers).toBe(2);
    expect(s.paid.members).toBe(110);
    expect(s.paid.top.map((g) => g.name)).toEqual(['Gros', 'Petit']);
  });
});
