import { describe, expect, test } from 'bun:test';
import type { ClanSeasonPreview } from './api/clans';
import { seasonPreviewLines } from './clanSeasonPreview';
import { m } from './i18n';

const preview = (partial: Partial<ClanSeasonPreview> = {}): ClanSeasonPreview => ({
  season: 4, winners: ['Phénix'], bestTotal: 900, leaders: [{ clan: 'Phénix', members: ['Lina'] }], openBets: 0, raidOpen: false,
  rewards: { giveaway: false, xpBoostPercent: null, leaderRole: false }, ...partial,
});

describe('seasonPreviewLines', () => {
  test('le vainqueur et les futurs chefs, sans ligne inutile', () => {
    const lines = seasonPreviewLines(preview());
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Phénix');
    expect(lines[1]).toContain('Lina');
  });

  test('égalité, récompenses, paris et raid ont chacun leur ligne', () => {
    const lines = seasonPreviewLines(preview({
      winners: ['Phénix', 'Kraken'], openBets: 2, raidOpen: true,
      rewards: { giveaway: true, xpBoostPercent: 10, leaderRole: true },
    }));
    expect(lines).toHaveLength(6);
    expect(lines[0]).toContain('Phénix, Kraken');
    expect(lines[2]).toBe(m.clan_preview_reward_leader());
    expect(lines[3]).toContain('10');
    expect(lines[4]).toBe(m.clan_preview_bets_many({ count: 2 }));
    expect(lines[5]).toBe(m.clan_preview_raid());
  });

  test('sans vainqueur, ses récompenses ne sont pas promises', () => {
    expect(seasonPreviewLines(preview({
      winners: [], bestTotal: 0, leaders: [], rewards: { giveaway: true, xpBoostPercent: 10, leaderRole: true },
    }))).toEqual([m.clan_preview_no_winner()]);
  });

  test('une égalité entre beaucoup de membres reste courte', () => {
    const line = seasonPreviewLines(preview({ leaders: [{ clan: 'Phénix', members: ['a', 'b', 'c', 'd', 'e'] }] }))[1];
    expect(line).toContain(m.clan_preview_more({ count: 2 }));
    expect(line).not.toContain('d,');
  });

  test('un aperçu indisponible le dit', () => {
    expect(seasonPreviewLines(null)).toEqual([m.clan_preview_failed()]);
  });
});
