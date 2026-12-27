import { describe, expect, mock, test } from 'bun:test';
import type { APIContainerComponent } from 'discord.js';
import { actionCard } from '../../utils/actionMenu.js';
import { actionsOf, nodesOf } from '../helpers/actionNodes.js';

mock.module('../../utils/db.js', () => ({ default: {}, prisma: {}, prismaRead: {} }));

const { alertRows, decidedCard, parseAegisButton, toxicCard } = await import('../../services/moderation/aegis/aegisAlerts');

describe('parseAegisButton', () => {
  test('lit le geste et la détection', () => {
    expect(parseAegisButton('aegis:confirm:abc')).toEqual({ action: 'confirm', detectionId: 'abc' });
    expect(parseAegisButton('aegis:unslow:abc')).toEqual({ action: 'unslow', detectionId: 'abc' });
  });

  test('refuse le reste', () => {
    expect(parseAegisButton('aegis:ban:abc')).toBeNull();
    expect(parseAegisButton('aegis:confirm')).toBeNull();
    expect(parseAegisButton('ticket:confirm:abc')).toBeNull();
  });
});

const base = { id: 'd1', guildId: 'g', channelId: 'c', messageId: 'm', source: 'MESSAGE' };

describe('alertRows', () => {
  const actions = (...args: Parameters<typeof alertRows>) => {
    const { buttons, staffItems } = actionsOf({ components: alertRows(...args) });
    return { buttons, links: staffItems.map((item) => item.url) };
  };
  const messageLink = 'https://discord.com/channels/g/c/m';

  test('en attente : les décisions en boutons, le message et la preuve dans le menu', () => {
    expect(actions({ ...base, kind: 'TOXIC', status: 'PENDING', evidenceUrl: 'https://kotbo.test/t/1' }))
      .toEqual({ buttons: ['confirm', 'dismiss'], links: [messageLink, 'https://kotbo.test/t/1'] });
  });

  test('action automatique : faux positif seul, pas de lien vers un message retiré', () => {
    expect(actions({ ...base, kind: 'TOXIC', status: 'AUTO' })).toEqual({ buttons: ['dismiss'], links: [] });
  });

  test('décision prise : plus d’action', () => {
    expect(alertRows({ ...base, kind: 'TOXIC', status: 'DISMISSED', messageId: null })).toEqual([]);
  });

  test('escalade : bouton pour lever le mode lent', () => {
    expect(actions({ ...base, kind: 'CONFLICT', status: 'AUTO' }, { canUnslow: true }).buttons).toEqual(['unslow', 'dismiss']);
  });
});

describe('decidedCard', () => {
  const detection = {
    ...base, kind: 'TOXIC', status: 'PENDING', authorId: 'a1', targetUserId: null, toxicity: 0.9,
    emotion: null, emotionScore: null, excerpt: 'propos signalé', action: 'REVIEW', late: false,
  };
  const published = JSON.parse(JSON.stringify(
    actionCard({ ...toxicCard(detection), meta: ['pied'], rows: alertRows(detection) }).components[0],
  )) as APIContainerComponent;

  test('garde le contenu de la carte, ajoute la décision et retire les actions', () => {
    const payload = decidedCard(published, 'Faux positif');
    const texts = nodesOf(payload).flatMap((node) => node.content ?? []);
    expect(texts.some((text) => text.includes('propos signalé'))).toBe(true);
    expect(texts.slice(-2)).toEqual(['Faux positif', '-# pied']);
    expect(actionsOf(payload)).toMatchObject({ buttons: [], menu: [] });
  });

  test('remplace les actions quand il en reste', () => {
    expect(actionsOf(decidedCard(published, 'Mode lent levé', alertRows({ ...base, kind: 'CONFLICT', status: 'AUTO' }))).buttons).toEqual(['dismiss']);
  });
});
