import { describe, expect, it } from 'bun:test';
import { nicknameIssue, planNicknameRestore, safeNickname, type NicknameRestoreInput } from '../../services/moderation/nicknameModerationService.js';

const SAFE = safeNickname('fr');
const WORDS = ['kill', 'connard'];
const rules = { whitelist: [] as string[], bypass: [] as string[], checkInvisible: true };

const plan = (over: Partial<NicknameRestoreInput> = {}) => planNicknameRestore({
  userId: '1', currentNickname: SAFE, profileName: 'Kill Bill',
  originalName: 'Kill Bill', originalNickname: null,
  rules, words: WORDS, customWords: [], ...over,
});

describe('nicknameIssue', () => {
  it('nomme le mot de la liste, même déguisé dans le pseudo', () => {
    expect(nicknameIssue('Kill Bill', WORDS)).toEqual({ word: 'kill' });
    expect(nicknameIssue('c0nn4rd', WORDS)).toEqual({ word: 'connard' });
    expect(nicknameIssue('pede', ['pédé'])).toEqual({ word: 'pédé' });
  });

  it('ne nomme aucun mot pour un pseudo invisible', () => {
    expect(nicknameIssue('\u200B', WORDS)).toEqual({ word: null });
  });

  it('ne trouve rien sur un pseudo correct', () => {
    expect(nicknameIssue('Nova', WORDS)).toBeNull();
  });
});

describe('planNicknameRestore', () => {
  it('retire le pseudo posé et autorise le nom d\'affichage', () => {
    expect(plan()).toEqual({ ok: true, nickname: null, authorize: 'kill bill' });
  });

  it('remet le pseudo de serveur d\'origine', () => {
    expect(plan({ originalName: 'Kill Bill', originalNickname: 'Kill Bill', profileName: 'Nova' }))
      .toEqual({ ok: true, nickname: 'Kill Bill', authorize: 'kill bill' });
  });

  it('n\'autorise rien quand le pseudo ne pose plus de problème', () => {
    expect(plan({ words: ['connard'] })).toEqual({ ok: true, nickname: null, authorize: null });
    expect(plan({ rules: { ...rules, whitelist: ['kill bill'] } })).toEqual({ ok: true, nickname: null, authorize: null });
    expect(plan({ rules: { ...rules, bypass: ['1'] } })).toEqual({ ok: true, nickname: null, authorize: null });
  });

  it('refuse si le membre a changé de pseudo entre-temps', () => {
    expect(plan({ currentNickname: 'Nova' })).toEqual({ ok: false, reason: 'NICKNAME_CHANGED' });
    expect(plan({ currentNickname: null })).toEqual({ ok: false, reason: 'NICKNAME_CHANGED' });
  });

  it('refuse d\'autoriser un nom d\'affichage que personne n\'a vu', () => {
    expect(plan({ profileName: 'connard' })).toEqual({ ok: false, reason: 'PROFILE_CHANGED' });
    // Le nouveau nom est correct : il suffit de retirer le pseudo posé.
    expect(plan({ profileName: 'Nova' })).toEqual({ ok: true, nickname: null, authorize: null });
  });

  it('refuse un pseudo invisible, qu\'aucune autorisation ne rend conforme', () => {
    expect(plan({ originalName: '\u200B', profileName: '\u200B' })).toEqual({ ok: false, reason: 'INVISIBLE' });
  });

  it('refuse un pseudo qui est exactement un mot banni du serveur', () => {
    expect(plan({ originalName: 'Kill', profileName: 'Kill', customWords: ['kill'] })).toEqual({ ok: false, reason: 'CUSTOM_WORD' });
  });

  it('refuse quand la liste des pseudos autorisés est pleine', () => {
    const whitelist = Array.from({ length: 250 }, (_, index) => `membre${index}`);
    expect(plan({ rules: { ...rules, whitelist } })).toEqual({ ok: false, reason: 'WHITELIST_FULL' });
  });
});
