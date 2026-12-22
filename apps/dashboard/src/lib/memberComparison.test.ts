import { describe, expect, test } from 'bun:test';
import { buildMemberComparison, pickBest, type ComparisonSide } from './memberComparison';
import type { MemberSummary } from './api/memberProfile';

function summary(overrides: Partial<MemberSummary> = {}): MemberSummary {
  return {
    level: { level: 5, xp: 500, rank: 3 },
    reputation: { received: 2, given: 1 },
    economy: { balance: 100, rank: 4 },
    invites: { total: 3, stillHere: 2, leftWithinWeek: 0 },
    support: { tickets: 1, openTickets: 0, averageRating: null, ratings: 0 },
    community: { suggestions: 0, forms: 0, giveawayWins: 0 },
    joins: 1,
    signals: [],
    ...overrides,
  };
}

function side(overrides: Partial<ComparisonSide> = {}): ComparisonSide {
  return {
    joinedAt: '2025-01-01T00:00:00.000Z',
    lastSeenAt: '2026-12-20T00:00:00.000Z',
    messageCount: 10,
    summary: summary(),
    insights: null,
    ...overrides,
  };
}

const row = (rows: ReturnType<typeof buildMemberComparison>, key: string) => rows.find((r) => r.key === key);

describe('pickBest', () => {
  test('la plus grande valeur quand on préfère haut', () => {
    expect(pickBest(3, 5, 'high')).toBe('b');
    expect(pickBest(7, 5, 'high')).toBe('a');
  });

  test('la plus petite valeur quand on préfère bas', () => {
    expect(pickBest(0, 2, 'low')).toBe('a');
  });

  test('aucun gagnant à égalité, sans préférence ou sans valeur', () => {
    expect(pickBest(4, 4, 'high')).toBeNull();
    expect(pickBest(1, 9, 'none')).toBeNull();
    expect(pickBest(null, 9, 'high')).toBeNull();
  });
});

describe('buildMemberComparison', () => {
  test('le plus ancien arrivé l\'emporte sur l\'ancienneté, le plus récent sur l\'activité', () => {
    const rows = buildMemberComparison(
      side({ joinedAt: '2024-01-01T00:00:00.000Z', lastSeenAt: '2026-12-01T00:00:00.000Z' }),
      side({ joinedAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-12-21T00:00:00.000Z' }),
    );
    expect(row(rows, 'joined')?.best).toBe('a');
    expect(row(rows, 'last_seen')?.best).toBe('b');
    expect(row(rows, 'joined')?.kind).toBe('date');
  });

  test('moins de sanctions en cours vaut mieux', () => {
    const rows = buildMemberComparison(
      side({ summary: summary({ signals: [{ key: 'active_sanction', label: '', tone: 'danger', count: 2 }] }) }),
      side(),
    );
    expect(row(rows, 'active_sanctions')).toMatchObject({ a: 2, b: 0, best: 'b' });
  });

  test('sans fiche chargée, les lignes de la fiche restent vides', () => {
    const rows = buildMemberComparison(side({ summary: null }), side());
    expect(row(rows, 'level')).toMatchObject({ a: null, b: 5, best: null });
    expect(row(rows, 'active_sanctions')).toMatchObject({ a: null, b: 0, best: null });
  });

  test('les statistiques sur 90 jours viennent des insights quand ils existent', () => {
    const insights = (totalMessages: number) => ({ activity: { totalMessages, totalVoiceMinutes: 0, activeDays: 1 }, risk: { warnCount: 0 } }) as unknown as ComparisonSide['insights'];
    const rows = buildMemberComparison(side({ insights: insights(40) }), side({ insights: null }));
    expect(row(rows, 'messages_90d')).toMatchObject({ a: 40, b: null, best: null });
  });

  test('les tickets ouverts ne désignent pas de gagnant', () => {
    const rows = buildMemberComparison(side(), side({ summary: summary({ support: { tickets: 9, openTickets: 0, averageRating: null, ratings: 0 } }) }));
    expect(row(rows, 'tickets')?.best).toBeNull();
  });

  test('chaque ligne appartient à une section', () => {
    const sections = new Set(buildMemberComparison(side(), side()).map((r) => r.section));
    expect([...sections]).toEqual(['activity', 'progress', 'community', 'moderation']);
  });
});
