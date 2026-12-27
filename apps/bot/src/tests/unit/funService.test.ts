import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Message } from 'discord.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

type Data = Record<string, unknown>;

let state: Data;
let words: Set<string>;
let players: Map<string, { score: number; rewardedDay: string | null; rewardedToday: number }>;
let credited: number[];
let xpGiven: number[];
let enabledModules: Set<string>;

const playerKey = (where: Data) => `${where.userId}:${where.game}`;

const prismaMock = {
  funGameState: {
    findUnique: async () => ({ ...state }),
    update: async ({ data }: { data: Data }) => Object.assign(state, data),
    upsert: async ({ update }: { update: Data }) => ({ ...Object.assign(state, update) }),
    updateMany: async ({ where, data }: { where: Data; data: Data }) => {
      const found = Object.entries(where).every(([key, value]) => key === 'guildId' || state[key] === value);
      if (found) Object.assign(state, data);
      return { count: found ? 1 : 0 };
    },
  },
  funWordChainWord: {
    createMany: async ({ data }: { data: Array<{ word: string }> }) => {
      const fresh = data.filter(({ word }) => !words.has(word));
      for (const { word } of fresh) words.add(word);
      return { count: fresh.length };
    },
    deleteMany: async () => { words.clear(); return { count: 0 }; },
  },
  funGamePlayer: {
    upsert: async ({ where }: { where: { guildId_userId_game: Data } }) => {
      const key = playerKey(where.guildId_userId_game);
      const player = players.get(key) ?? { score: 0, rewardedDay: null, rewardedToday: 0 };
      player.score += 1;
      players.set(key, player);
      return { score: player.score };
    },
    updateMany: async ({ where, data }: { where: Data; data: { rewardedDay?: string } }) => {
      const player = players.get(playerKey(where))!;
      if (data.rewardedDay) {
        if (player.rewardedDay === data.rewardedDay) return { count: 0 };
        Object.assign(player, data);
        return { count: 1 };
      }
      if (player.rewardedToday >= (where.rewardedToday as { lt: number }).lt) return { count: 0 };
      player.rewardedToday += 1;
      return { count: 1 };
    },
  },
  funEmojiRiddle: { findMany: async () => [] },
  guild: { findUnique: async () => ({ funEmojiRiddleUseDefaults: true }) },
  $transaction: async (queries: Array<Promise<unknown>>) => Promise.all(queries),
};

function mockSource(relative: string, overrides: Record<string, unknown>): void {
  for (const extension of ['ts', 'js']) {
    mock.module(path.resolve(import.meta.dir, `${relative}.${extension}`), () =>
      completeModuleMock(path.resolve(import.meta.dir, `${relative}.ts`), overrides));
  }
}

mockSource('../../utils/db', { default: prismaMock, prisma: prismaMock, prismaRead: prismaMock });
mockSource('../../utils/cache', { getCachedGuild: async () => ({ language: 'fr' }) });
mockSource('../../services/core/moduleGate', { isModuleEnabled: async (_guildId: string, key: string) => enabledModules.has(key) });
mockSource('../../services/progression/levelingService', {
  addXp: async (_guildId: string, _userId: string, amount: number) => { xpGiven.push(amount); },
});
mockSource('../../services/features/economyService', {
  creditBalance: async (_profileId: string, amount: number) => { credited.push(amount); return amount; },
  getOrCreateEconomyConfig: async () => ({ currencyEmoji: 'pièces' }),
  getOrCreateRpgProfile: async () => ({ id: 'profil' }),
});

const {
  handleCountingTampered,
  handleEmojiRiddleMessage,
  handleGuessNumberMessage,
  handleNeverSayMessage,
  handleOneWordStoryMessage,
  handleWordChainMessage,
  skipEmojiRiddle,
} = await import('../../services/features/funService.js');

let sent: string[];
let deleted: string[];

function say(userId: string, content: string): Message {
  const send = async (payload: unknown) => {
    sent.push(typeof payload === 'string' ? payload : JSON.stringify(payload));
    return { delete: async () => undefined };
  };
  return {
    id: `m-${content}`,
    content,
    guildId: 'guild-1',
    channelId: 'salon',
    guild: { preferredLocale: 'fr' },
    author: { id: userId, toString: () => `<@${userId}>` },
    channel: { isSendable: () => true, send },
    client: {},
    react: async () => undefined,
    reply: send,
    delete: async () => { deleted.push(content); },
  } as unknown as Message;
}

const NO_REWARD = { coins: 0, xp: 0 };

beforeEach(() => {
  state = {
    guildId: 'guild-1',
    countingCurrent: 12,
    countingLastMessageId: 'm-12',
    oneWordStoryLastUserId: null,
    oneWordStoryText: '',
    oneWordStoryAuthorIds: [],
    guessNumberTarget: 7,
    wordChainLastWord: null,
    wordChainLastUserId: null,
    wordChainLength: 0,
    wordChainRecord: 0,
    emojiRiddleEmojis: '🦇👨',
    emojiRiddleAnswer: JSON.stringify(['batman']),
    emojiRiddleStartedAt: null,
  };
  words = new Set();
  players = new Map();
  credited = [];
  xpGiven = [];
  enabledModules = new Set(['economy', 'leveling']);
  sent = [];
  deleted = [];
});

describe('chaîne de mots', () => {
  const play = (userId: string, word: string, punitive = true) => handleWordChainMessage(say(userId, word), 'guild-1', punitive);

  test('un mot déjà joué est refusé sans casser la chaîne, même en mode punitif', async () => {
    await play('a', 'été');
    await play('b', 'école');
    await play('a', 'Été');
    expect(state).toMatchObject({ wordChainLastWord: 'école', wordChainLength: 2 });
    expect(deleted).toEqual(['Été']);
  });

  test('une erreur punitive vide la chaîne et garde le record', async () => {
    await play('a', 'chat');
    await play('b', 'tigre');
    await play('a', 'zèbre');
    expect(state).toMatchObject({ wordChainLastWord: null, wordChainLength: 0, wordChainRecord: 2 });
    expect(words.size).toBe(0);
  });

  test('une discussion ne casse rien', async () => {
    await play('a', 'chat');
    await play('b', 'mdr');
    expect(state).toMatchObject({ wordChainLastWord: 'chat', wordChainLength: 1 });
    expect(sent).toHaveLength(0);
  });
});

describe('histoire en un mot', () => {
  test('un point final publie l’histoire et en ouvre une autre', async () => {
    const story = ['Il', 'était', 'une', 'fois', 'Kotbo.'];
    for (const [index, word] of story.entries()) await handleOneWordStoryMessage(say(index % 2 ? 'b' : 'a', word), 'guild-1');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Il était une fois Kotbo.');
    expect(state).toMatchObject({ oneWordStoryText: '', oneWordStoryAuthorIds: [] });
  });
});

describe('comptage modifié ou supprimé', () => {
  test('le dernier nombre supprimé est rappelé une seule fois', async () => {
    await handleCountingTampered(say('a', '12'), 'guild-1', null);
    await handleCountingTampered(say('a', '12'), 'guild-1', null);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('13');
  });

  test('un message plus ancien ou un nombre inchangé ne dit rien', async () => {
    await handleCountingTampered(say('a', '11'), 'guild-1', null);
    await handleCountingTampered(say('a', '12'), 'guild-1', '12');
    expect(sent).toHaveLength(0);
  });

  test('un nombre modifié est rappelé', async () => {
    await handleCountingTampered(say('a', '12'), 'guild-1', '99');
    expect(sent).toHaveLength(1);
  });
});

describe('récompenses', () => {
  const win = async (reward: { coins: number; xp: number }) => {
    state.guessNumberTarget = 7;
    await handleGuessNumberMessage(say('a', '7'), 'guild-1', reward);
  };

  test('le gain s’arrête après cinq victoires dans la journée, pas le score', async () => {
    for (let index = 0; index < 7; index += 1) await win({ coins: 50, xp: 20 });
    expect(credited).toEqual([50, 50, 50, 50, 50]);
    expect(xpGiven).toHaveLength(5);
    expect(players.get('a:guess_number')!.score).toBe(7);
  });

  test('sans gain réglé, ou module éteint, rien n’est versé ni décompté', async () => {
    await win(NO_REWARD);
    enabledModules.clear();
    await win({ coins: 50, xp: 20 });
    expect(credited).toHaveLength(0);
    expect(xpGiven).toHaveLength(0);
    expect(players.get('a:guess_number')).toMatchObject({ score: 2, rewardedToday: 0 });
  });
});

describe('rébus', () => {
  test('une bonne réponse enchaîne sur un autre rébus', async () => {
    await handleEmojiRiddleMessage(say('a', 'Batman !'), 'guild-1', NO_REWARD);
    expect(state.emojiRiddleEmojis).not.toBe('🦇👨');
    expect(players.get('a:emoji_riddle')!.score).toBe(1);
  });

  test('un rébus ne se passe qu’après son délai', async () => {
    state.emojiRiddleStartedAt = new Date();
    expect(await skipEmojiRiddle('guild-1')).toMatchObject({ ok: false });
    state.emojiRiddleStartedAt = new Date(Date.now() - 6 * 60 * 1000);
    expect(await skipEmojiRiddle('guild-1')).toMatchObject({ ok: true, answer: 'batman' });
    expect(await skipEmojiRiddle('guild-1')).toMatchObject({ ok: false });
  });
});

describe('ni oui ni non', () => {
  test('un piégé perd son message et son compte monte', async () => {
    await handleNeverSayMessage(say('a', 'ouais'), 'guild-1');
    await handleNeverSayMessage(say('a', 'peut-être'), 'guild-1');
    expect(deleted).toEqual(['ouais']);
    expect(players.get('a:never_say')!.score).toBe(1);
  });
});
