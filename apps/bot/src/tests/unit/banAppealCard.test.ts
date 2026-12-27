import { describe, expect, test } from 'bun:test';
import * as m from '../../lib/paraglide/messages.js';
import { appealCard, type AppealItemRecord, type AppealRecord } from '../../services/moderation/banAppealCard.js';
import { actionsOf, nodesOf } from '../helpers/actionNodes.js';

const locale = 'fr' as const;
const DASHBOARD = 'https://kotbo.test/appeals';

const appeal = (overrides: Partial<AppealRecord> = {}): AppealRecord => ({
  id: 'a1', guildId: 'g1', userId: 'u1', userTag: 'membre', data: { appeal_why: 'Je regrette.' }, status: 'PENDING',
  banReason: 'Spam', infoRequest: null, infoResponse: null, decidedByTag: null, decisionReason: null,
  staffChannelId: null, staffMessageId: null, createdAt: new Date(0), ...overrides,
});
const items = (count: number): AppealItemRecord[] => Array.from({ length: count }, (_, index) => ({
  id: `i${index}`, sanctionId: `s${index}`, sanctionType: 'WARN', sanctionReason: 'r'.repeat(300), sanctionCreatedAt: new Date(0),
  moderatorTag: null, moderatorUserId: null, memberStatement: 'd'.repeat(300), outcome: 'PENDING', outcomeNote: null,
}));
const card = (value: AppealRecord, sanctions: AppealItemRecord[] = []) => appealCard(value, sanctions, locale, DASHBOARD);
const texts = (payload: unknown) => nodesOf(payload).flatMap((node) => node.content ?? []);

describe('carte d’un appel', () => {
  test('en attente : accepter et refuser en boutons, le reste dans le menu du staff', () => {
    const { buttons, menu, staffItems } = actionsOf(card(appeal()));
    expect(buttons).toEqual(['accept', 'deny']);
    expect(menu).toEqual([{ label: m.action_menu_staff({}, { locale }), actions: ['info', 'permdeny'] }]);
    expect(staffItems.at(-1)?.url).toBe(DASHBOARD);
  });

  test('un menu de verdict par sanction, quatre au plus', () => {
    const verdicts = nodesOf(card(appeal(), items(6))).filter((node) => node.custom_id?.startsWith('appeal_item:'));
    expect(verdicts.map((node) => node.custom_id)).toEqual(['appeal_item:a1:i0', 'appeal_item:a1:i1', 'appeal_item:a1:i2', 'appeal_item:a1:i3']);
  });

  test.each(['ACCEPTED', 'DENIED', 'DENIED_PERMANENT'])('tranché (%s) : il ne reste que le lien vers le dashboard', (status) => {
    const nodes = nodesOf(card(appeal({ status }), items(2)));
    expect(nodes.some((node) => node.custom_id)).toBe(false);
    expect(nodes.some((node) => node.url === DASHBOARD)).toBe(true);
  });

  test('tout rempli au maximum, le texte tient sous la limite de Discord', () => {
    const long = 'x'.repeat(2000);
    const payload = card(appeal({
      data: Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`question_${index}`, long])),
      banReason: long, infoRequest: long, infoResponse: long, decisionReason: long, decidedByTag: 'modo',
    }), items(6));
    expect(texts(payload).join('').length).toBeLessThan(4000);
  });

  test('les réponses courtes sont affichées en entier', () => {
    expect(texts(card(appeal()))).toContain('**why**\nJe regrette.');
  });
});
