import { beforeEach, describe, expect, mock, test } from 'bun:test';

mock.module('../../services/moderation/sanctionService.js', () => ({
  getAutomodWarnWeight: async () => 1,
  registerBanSanction: async () => {},
  registerJailSanction: async () => {},
  registerKickSanction: async () => {},
  registerSoftbanSanction: async () => {},
  registerTimeoutSanction: async () => {},
  registerWarnSanction: async () => {},
}));
mock.module('../../services/moderation/jailService.js', () => ({ isJailConfigured: async () => true }));

const {
  MARK_TTL_MS,
  SANCTION_ORDER,
  deleteFilteredMessage,
  discordSanctionFor,
  isBlockedByDiscord,
  isHeavier,
  markDiscordAutoMod,
  resetDiscordAutoModMarks,
  shouldApplyAfterDiscord,
} = await import('../../services/moderation/discordAutoModMarks.js');
const { applyAutoSanction } = await import('../../services/moderation/autoSanction.js');

beforeEach(() => resetDiscordAutoModMarks());

describe('lourdeur des sanctions', () => {
  test('ordre DELETE < WARN < TIMEOUT < KICK < SOFTBAN < JAIL < BAN', () => {
    expect([...SANCTION_ORDER]).toEqual(['DELETE', 'WARN', 'TIMEOUT', 'KICK', 'SOFTBAN', 'JAIL', 'BAN']);
  });

  test('toutes les paires : plus lourde seulement si strictement après', () => {
    SANCTION_ORDER.forEach((a, i) => {
      SANCTION_ORDER.forEach((b, j) => {
        expect(isHeavier(a, b)).toBe(i > j);
      });
    });
  });
});

describe('marquage et expiration', () => {
  test('sans marque, tout est appliqué', () => {
    expect(discordSanctionFor('g', 'u')).toBeNull();
    for (const a of SANCTION_ORDER) expect(shouldApplyAfterDiscord('g', 'u', a)).toBe(true);
  });

  test('après un avertissement Discord, seule une sanction plus lourde passe', () => {
    markDiscordAutoMod({ guildId: 'g', userId: 'u', action: 'WARN', blocked: true });
    expect(shouldApplyAfterDiscord('g', 'u', 'DELETE')).toBe(false);
    expect(shouldApplyAfterDiscord('g', 'u', 'WARN')).toBe(false);
    expect(shouldApplyAfterDiscord('g', 'u', 'TIMEOUT')).toBe(true);
    expect(shouldApplyAfterDiscord('g', 'other', 'WARN')).toBe(true);
  });

  test('la marque garde la sanction la plus lourde', () => {
    markDiscordAutoMod({ guildId: 'g', userId: 'u', action: 'TIMEOUT', blocked: false });
    markDiscordAutoMod({ guildId: 'g', userId: 'u', action: 'DELETE', blocked: true });
    expect(discordSanctionFor('g', 'u')).toBe('TIMEOUT');
    expect(shouldApplyAfterDiscord('g', 'u', 'TIMEOUT')).toBe(false);
  });

  test('la marque expire après le TTL', () => {
    markDiscordAutoMod({ guildId: 'g', userId: 'u', action: 'TIMEOUT', blocked: true }, 1000);
    expect(discordSanctionFor('g', 'u', 1000 + MARK_TTL_MS)).toBe('TIMEOUT');
    expect(discordSanctionFor('g', 'u', 1001 + MARK_TTL_MS)).toBeNull();
    expect(shouldApplyAfterDiscord('g', 'u', 'WARN', 1001 + MARK_TTL_MS)).toBe(true);
  });

  test('le cache est borné', () => {
    for (let i = 0; i < 2100; i++) markDiscordAutoMod({ guildId: 'g', userId: `u${i}`, action: 'WARN', blocked: true });
    expect(discordSanctionFor('g', 'u0')).toBeNull();
    expect(discordSanctionFor('g', 'u2099')).toBe('WARN');
  });
});

function fakeMessage(over: { id?: string; channelId?: string } = {}) {
  const deleted: number[] = [];
  const message = {
    id: over.id ?? 'm1',
    channelId: over.channelId ?? 'c1',
    guildId: 'g',
    author: { id: 'u' },
    delete: async () => {
      deleted.push(1);
    },
  };
  return { message: message as never, deleted };
}

describe('suppression', () => {
  test('message non bloqué par Discord : supprimé comme avant', async () => {
    const { message, deleted } = fakeMessage();
    await deleteFilteredMessage(message);
    expect(deleted.length).toBe(1);
  });

  test('message bloqué par Discord : pas de seconde suppression', async () => {
    markDiscordAutoMod({ guildId: 'g', userId: 'u', action: 'DELETE', blocked: true, channelId: 'c1', messageId: 'm1' });
    const { message, deleted } = fakeMessage();
    expect(isBlockedByDiscord(message)).toBe(true);
    await deleteFilteredMessage(message);
    expect(deleted.length).toBe(0);
  });

  test('un autre message du membre est supprimé normalement', async () => {
    markDiscordAutoMod({ guildId: 'g', userId: 'u', action: 'DELETE', blocked: true, channelId: 'c1', messageId: 'm1' });
    const { message, deleted } = fakeMessage({ id: 'm2' });
    await deleteFilteredMessage(message);
    expect(deleted.length).toBe(1);
  });

  test('un blocage sans id de message ne retient pas la suppression du message suivant', async () => {
    markDiscordAutoMod({ guildId: 'g', userId: 'u', action: 'DELETE', blocked: true, channelId: 'c1' });
    const { message, deleted } = fakeMessage({ channelId: 'c1' });
    expect(isBlockedByDiscord(message)).toBe(false);
    await deleteFilteredMessage(message);
    expect(deleted.length).toBe(1);
  });

  test('un timeout Discord sans blocage ne retient pas la suppression', async () => {
    markDiscordAutoMod({ guildId: 'g', userId: 'u', action: 'TIMEOUT', blocked: false, channelId: 'c1' });
    const { message, deleted } = fakeMessage();
    await deleteFilteredMessage(message);
    expect(deleted.length).toBe(1);
  });
});

describe('applyAutoSanction', () => {
  const params = (action: 'WARN' | 'TIMEOUT' | 'BAN') => ({
    client: { user: { id: 'bot', tag: 'bot#0' } } as never,
    guild: { id: `g` } as never,
    user: { id: 'u', tag: 'u#0' } as never,
    member: null,
    action,
    durationMin: null,
    reason: 'test',
  });

  test('DELETE reste inchangé, avec ou sans marque', async () => {
    markDiscordAutoMod({ guildId: 'g', userId: 'u', action: 'TIMEOUT', blocked: true });
    const r = await applyAutoSanction({ ...params('WARN'), action: 'DELETE' });
    expect(r).toEqual({ applied: 'DELETE', done: true });
  });

  test('sanction non plus lourde que Discord : pas appliquée', async () => {
    markDiscordAutoMod({ guildId: 'g', userId: 'u', action: 'TIMEOUT', blocked: true });
    expect(await applyAutoSanction(params('WARN'))).toEqual({ applied: 'WARN', done: false });
    expect(await applyAutoSanction(params('TIMEOUT'))).toEqual({ applied: 'TIMEOUT', done: false });
  });

  test('sans marque, chemin normal (warn appliqué)', async () => {
    expect(await applyAutoSanction({ ...params('WARN'), user: { id: 'fresh', tag: 'f#0' } as never })).toEqual({ applied: 'WARN', done: true });
  });

  test('sanction plus lourde que Discord : appliquée', async () => {
    markDiscordAutoMod({ guildId: 'g', userId: 'u2', action: 'WARN', blocked: true });
    const r = await applyAutoSanction({ ...params('BAN'), user: { id: 'u2', tag: 'x#0' } as never, guild: { id: 'g', members: { ban: async () => {}, unban: async () => {} } } as never });
    expect(r).toEqual({ applied: 'BAN', done: true });
  });
});
