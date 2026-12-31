import { describe, expect, test } from 'bun:test';
import { splitAutomodMatch, toAutomodAlert, type AutomodAlertTexts } from './automodMessageView';

const texts: AutomodAlertTexts = {
  badge: 'Officiel', summary: (action, channel) => `${action} ${channel}`, unknownChannel: 'un salon',
  keyword: (k) => `Mot-clé : ${k}`, rule: (r) => `Règle : ${r}`, timeout: 'Exclusion temporaire',
  actions: [], memberAvatar: 'a.png', botAvatar: 'b.png',
};
const event = {
  id: '1', ruleId: 'r', ruleName: 'Insultes', triggerType: 1, action: 'TIMEOUT' as const, channelId: '123', keyword: 'ta gueule',
  matchedContent: 'TA GUEULE', content: 'TA GUEULE', managed: true, createdAt: '2026-12-31T10:00:00Z', user: { userId: 'u', name: 'Nova', avatar: null },
};

describe('toAutomodAlert', () => {
  test('cite le salon, le mot-clé, la règle et la sanction', () => {
    const view = toAutomodAlert(event, texts);
    expect(view.summary).toBe('TIMEOUT <#123>');
    expect(view.details).toEqual(['Mot-clé : ta gueule', 'Règle : Insultes', 'Exclusion temporaire']);
  });

  test('reste lisible sans salon, texte ni mot-clé', () => {
    const view = toAutomodAlert({ ...event, channelId: null, keyword: null, matchedContent: null, content: null }, texts);
    expect(view.summary).toBe('TIMEOUT un salon');
    expect(view.content).toBe('');
  });
});

describe('splitAutomodMatch', () => {
  test('surligne sans tenir compte de la casse et prend le mot-clé à la lettre', () => {
    expect(splitAutomodMatch('A.B axb', 'a.b')).toEqual([{ text: 'A.B', matched: true }, { text: ' axb', matched: false }]);
  });
});
