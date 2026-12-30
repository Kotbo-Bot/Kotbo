import { beforeEach, describe, expect, it, mock } from 'bun:test';

const ROWS = [
  { guildId: null, word: 'Kill', category: 'threat' },
  { guildId: null, word: 'connard', category: 'insult' },
  { guildId: 'g1', word: 'kill', category: 'custom' },
  { guildId: 'g1', word: 'patate', category: 'threat' },
];
const bannedWord = {
  findMany: async ({ where }: { where: { guildId: string | null } }) => ROWS.filter((row) => row.guildId === where.guildId),
};
const db = { bannedWord };
mock.module('../../utils/db.js', () => ({ default: db, prisma: db, prismaRead: db }));

const { cleanWordCategories, invalidateBannedWordsCache, loadBannedWords, loadSelectedWords } =
  await import('../../services/moderation/bannedWordsService.js');

describe('loadSelectedWords', () => {
  beforeEach(() => invalidateBannedWordsCache());

  it('réunit les deux listes sans doublon', async () => {
    expect(await loadBannedWords('g1')).toEqual(['kill', 'connard', 'patate']);
  });

  it('écarte une catégorie de la liste globale', async () => {
    expect(await loadSelectedWords('g2', { checkGlobal: true, checkCustom: true, disabledCategories: ['threat'] }))
      .toEqual(['connard']);
  });

  it('garde les mots du serveur, même dans une catégorie coupée', async () => {
    expect(await loadSelectedWords('g1', { checkGlobal: true, checkCustom: true, disabledCategories: ['threat'] }))
      .toEqual(['connard', 'kill', 'patate']);
  });

  it('suit les deux interrupteurs de liste', async () => {
    expect(await loadSelectedWords('g1', { checkGlobal: false, checkCustom: true, disabledCategories: [] })).toEqual(['kill', 'patate']);
    expect(await loadSelectedWords('g1', { checkGlobal: true, checkCustom: false, disabledCategories: [] })).toEqual(['kill', 'connard']);
    expect(await loadSelectedWords('g1', { checkGlobal: false, checkCustom: false, disabledCategories: [] })).toEqual([]);
  });
});

describe('cleanWordCategories', () => {
  it('retire les doublons et les catégories inconnues', () => {
    expect(cleanWordCategories(['insult', 'threat', 'insult', 'custom', 'x'])).toEqual(['threat', 'insult']);
  });
});
