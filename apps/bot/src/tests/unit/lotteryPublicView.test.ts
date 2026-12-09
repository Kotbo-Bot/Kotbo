import { describe, expect, test } from 'bun:test';
import { publicLotteryView } from '@kotbo/shared';

const GUILD = '111111111111111111';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'lot-1',
    title: 'Loterie de Noël',
    description: 'Des lots pour tout le monde',
    status: 'OPEN',
    channelId: '222222222222222222',
    messageId: '333333333333333333',
    endsAt: new Date('2026-12-24T20:00:00Z'),
    drawnAt: null,
    ticketCount: 42,
    maxTickets: 100,
    maxTicketsPerMember: 10,
    requiredRoleIds: ['role-1'],
    offers: [{ kind: 'COINS', coins: 100, tickets: 1, button: { label: 'Acheter', style: 'success' } }],
    prizes: [{ kind: 'CUSTOM', label: 'Un dessin' }, { kind: 'COINS', coins: 500 }],
    appearance: { imageUrl: 'https://example.com/noel.png', embedColor: '#ff0000' },
    ...overrides,
  };
}

describe('publicLotteryView', () => {
  test('une loterie ouverte : totaux, offres sans l apparence des boutons, image et lien', () => {
    expect(publicLotteryView(GUILD, row(), 12, [])).toEqual({
      id: 'lot-1',
      title: 'Loterie de Noël',
      description: 'Des lots pour tout le monde',
      status: 'OPEN',
      endsAt: '2026-12-24T20:00:00.000Z',
      drawnAt: null,
      ticketCount: 42,
      maxTickets: 100,
      maxTicketsPerMember: 10,
      participants: 12,
      requiredRoleIds: ['role-1'],
      offers: [{ kind: 'COINS', coins: 100, tickets: 1 }],
      prizes: [{ kind: 'CUSTOM', label: 'Un dessin' }, { kind: 'COINS', coins: 500 }],
      imageUrl: 'https://example.com/noel.png',
      messageUrl: `https://discord.com/channels/${GUILD}/222222222222222222/333333333333333333`,
      winners: [],
    });
  });

  test('une loterie tirée : gagnants dans l ordre des rangs, avec leur lot', () => {
    const view = publicLotteryView(
      GUILD,
      row({ status: 'DRAWN', drawnAt: new Date('2026-12-24T20:01:00Z') }),
      12,
      [
        { rank: 2, userId: 'b', prize: { kind: 'COINS', coins: 500 } },
        { rank: 1, userId: 'a', prize: { kind: 'CUSTOM', label: 'Un dessin' } },
      ],
    );
    expect(view?.drawnAt).toBe('2026-12-24T20:01:00.000Z');
    expect(view?.winners).toEqual([
      { rank: 1, userId: 'a', prize: { kind: 'CUSTOM', label: 'Un dessin' } },
      { rank: 2, userId: 'b', prize: { kind: 'COINS', coins: 500 } },
    ]);
  });

  test('brouillon et loterie annulée ne sont pas publics', () => {
    expect(publicLotteryView(GUILD, row({ status: 'DRAFT' }), 0, [])).toBeNull();
    expect(publicLotteryView(GUILD, row({ status: 'CANCELLED' }), 0, [])).toBeNull();
  });

  test('sans image ni annonce publiée, les champs sont nuls', () => {
    const view = publicLotteryView(GUILD, row({ appearance: {}, messageId: null }), 0, []);
    expect(view?.imageUrl).toBeNull();
    expect(view?.messageUrl).toBeNull();
  });

  test('un lot illisible devient null plutôt que de casser la page', () => {
    const view = publicLotteryView(GUILD, row({ status: 'DRAWN' }), 1, [{ rank: 1, userId: 'a', prize: 'illisible' }]);
    expect(view?.winners).toEqual([{ rank: 1, userId: 'a', prize: null }]);
  });
});
