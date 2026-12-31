import { describe, expect, test } from 'bun:test';
import { toAutomodMessageView } from './automodMessageView';

const texts = { action: 'Message bloqué', rule: 'Règle', keyword: 'Mot retenu', memberAvatar: 'a.png', botAvatar: 'b.png', channelName: 'général' };
const event = {
  id: '1', ruleId: 'r', ruleName: 'Liens', triggerType: 1, action: 'BLOCK' as const, channelId: 'c', keyword: 'nitro',
  content: 'nitro gratuit', managed: true, createdAt: '2026-12-31T10:00:00Z', user: { userId: 'u', name: 'Nova', avatar: null },
};

describe('toAutomodMessageView', () => {
  test('met le mot retenu en gras et cite la règle', () => {
    const view = toAutomodMessageView(event, texts);
    expect(view.embeds?.[0].description).toBe('**nitro** gratuit');
    expect(view.embeds?.[0].footer?.text).toBe('Règle : Liens • Mot retenu : nitro');
  });

  test('reste lisible sans texte ni mot retenu', () => {
    const view = toAutomodMessageView({ ...event, content: null, keyword: null }, texts);
    expect(view.embeds?.[0].description).toBeUndefined();
  });
});
