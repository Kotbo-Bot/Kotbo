/**
 * Clans : quatre clans du serveur, leur saison, les paris entre membres et les
 * dettes de points. Formes de `api/clans.ts` (ClansDataResult, ClanBetEntry).
 */
import { route } from '../backend';
import { demoDb, demoId } from '../db';
import { G } from '../crud';
import { DAY, MEMBERS, ago, channelByName } from '../fixtures';

const people = () => MEMBERS.filter((m) => !m.bot);

const CLANS = [
  { id: 'clan-1', name: 'Phénix', description: 'Renaître plus fort à chaque saison.', roleId: '900000000000000231', memberCount: 34, totalXp: 48_200 },
  { id: 'clan-2', name: 'Kraken', description: 'Les profondeurs nous appartiennent.', roleId: '900000000000000232', memberCount: 31, totalXp: 44_900 },
  { id: 'clan-3', name: 'Griffon', description: 'Vigilance et loyauté.', roleId: '900000000000000233', memberCount: 29, totalXp: 39_700 },
  { id: 'clan-4', name: 'Hydre', description: 'Coupe une tête, deux repoussent.', roleId: '900000000000000234', memberCount: 27, totalXp: 36_100 },
];

const configSeed = () => ({
  clansEnabled: true,
  clanAutoAssignOnJoin: true,
  clanWeeklyDigest: true,
  currentClanSeason: 4,
  clanXpFromLevelUp: true,
  clanXpPerLevelUp: 50,
  clanXpLevelUpProportional: true,
  clanXpReferenceLevel: 10,
  clanXpFromBoost: true,
  clanXpPerBoost: 500,
  clanAnnouncementChannelId: channelByName('annonces').id,
  clanPointsFeedChannelId: channelByName('niveaux').id,
  clanRewardGiveaway: true,
  clanRewardXpBoost: true,
  clanRewardXpBoostRate: 1.2,
  clanRewardLeaderRole: true,
  lastWinningClanId: 'clan-2',
  clanSeasonStartsAt: ago(18 * DAY),
  clanSeasonEndsAt: ago(-12 * DAY),
  betsEnabled: true,
  betChannelId: channelByName('général').id,
  betAnnouncementChannelId: channelByName('annonces').id,
  betMinStake: 10,
  betMaxStake: 500,
  betMaxOpenPerMember: 3,
  betAcceptWindowHours: 24,
  betAllowDebt: true,
  betMaxDebt: 300,
  betDebtResetOnSeason: true,
  betResolverRoleIds: [],
  betAllowPool: true,
  betAllowTeams: true,
  betAllowOpen: true,
  betStakeMode: 'PER_MEMBER',
  betMaxParticipants: 10,
  betMaxSides: 4,
  betSeasonRewardEnabled: true,
  betSeasonRewardRoleId: null,
  betRewardTop1: 300,
  betRewardTop2: 150,
  betRewardTop3: 75,
  clans: CLANS.map((c) => ({ ...c, generalChannelId: null, leaderRoleId: null })),
  taskInProgress: null,
});

function betsSeed() {
  const p = people();
  const member = (i: number, clan: string, engaged = 100, payout = 0) => ({ userId: p[i].id, displayName: p[i].displayName, clanName: clan, status: 'JOINED', engaged, debt: 0, payout });
  return {
    bets: [
      { id: 'bet-1', subject: 'Qui gagne la finale du tournoi ?', stake: 100, stakeMode: 'PER_MEMBER', shape: 'DUEL', access: 'OPEN', season: 4, status: 'ACTIVE', pot: 400, creditUsed: 0, winningSideId: null, resolvedById: null, resolvedAt: null, createdAt: ago(2 * DAY),
        sides: [
          { id: 'side-1', position: 0, label: 'Les Licornes', capacity: null, won: false, members: [member(6, 'Phénix'), member(7, 'Phénix')] },
          { id: 'side-2', position: 1, label: 'Team Zen', capacity: null, won: false, members: [member(3, 'Kraken'), member(8, 'Griffon')] },
        ] },
      { id: 'bet-2', subject: 'Phénix finit premier de la saison', stake: 50, stakeMode: 'PER_MEMBER', shape: 'DUEL', access: 'OPEN', season: 4, status: 'RESOLVED', pot: 200, creditUsed: 50, winningSideId: 'side-4', resolvedById: p[1].id, resolvedAt: ago(DAY), createdAt: ago(6 * DAY),
        sides: [
          { id: 'side-3', position: 0, label: 'Oui', capacity: null, won: false, members: [member(9, 'Phénix', 50)] },
          { id: 'side-4', position: 1, label: 'Non', capacity: null, won: true, members: [member(10, 'Kraken', 50, 100), member(11, 'Hydre', 50, 100)] },
        ] },
      ...Array.from({ length: 16 }, (_, i) => ({ id: `bet-old-${i}`, subject: `Manche ${16 - i} du tournoi interne`, stake: 20, stakeMode: 'PER_MEMBER', shape: 'DUEL', access: 'OPEN', season: 3, status: i % 5 === 3 ? 'REFUNDED' : 'RESOLVED', pot: 40, creditUsed: 0, winningSideId: `old-${i}-a`, resolvedById: p[1].id, resolvedAt: ago((19 + i) * DAY), createdAt: ago((20 + i) * DAY),
        sides: [
          { id: `old-${i}-a`, position: 0, label: 'Oui', capacity: 1, won: i % 5 !== 3, members: [member(i % 12, 'Phénix', 20, 40)] },
          { id: `old-${i}-b`, position: 1, label: 'Non', capacity: 1, won: false, members: [member((i + 5) % 12, 'Kraken', 20)] },
        ] })),
    ],
    debts: [{ userId: p[9].id, displayName: p[9].displayName, amount: 50, engaged: 0, firm: 50, source: 'BET', createdAt: ago(DAY) }],
  };
}

export function registerClanRoutes(): void {
  const config = () => demoDb.get('clans', configSeed);
  const set = (fn: (c: ReturnType<typeof configSeed>) => ReturnType<typeof configSeed>) => demoDb.update('clans', configSeed, fn);
  route('GET', `${G}/clans`, () => config());
  route('PATCH', `${G}/clans`, ({ body }) => ({ success: true, ...set((c) => ({ ...c, ...(body ?? {}), clans: c.clans })) }));
  route('POST', `${G}/clans`, ({ body }) => {
    const clan = { id: demoId(), name: body?.name ?? 'Nouveau clan', description: body?.description ?? null, roleId: body?.roleId ?? demoId(), generalChannelId: null, leaderRoleId: null, memberCount: 0, totalXp: 0 };
    set((c) => ({ ...c, clans: [...c.clans, clan] }));
    return { success: true, clan };
  });
  route('PUT', `${G}/clans/:id`, ({ params, body }) => ({ success: true, ...set((c) => ({ ...c, clans: c.clans.map((k) => (k.id === params.id ? { ...k, ...(body ?? {}) } : k)) })) }));
  route('DELETE', `${G}/clans/:id`, ({ params }) => ({ success: true, ...set((c) => ({ ...c, clans: c.clans.filter((k) => k.id !== params.id) })) }));
  for (const action of ['distribute', 'clear', 'rebalance', 'reset-season', 'reset-all', 'rollback-season', 'points']) {
    route('POST', `${G}/clans/${action}`, () => ({ success: true, processed: people().length, total: people().length }));
  }
  route('POST', `${G}/clans/rebalance/preview`, () => ({
    moves: people().slice(20, 26).map((p, i) => ({ userId: p.id, displayName: p.displayName, fromClanId: 'clan-1', toClanId: CLANS[3 - (i % 2)].id, activity: 120 - i * 10 })),
    excluded: [],
    before: CLANS.map((c) => ({ clanId: c.id, members: c.memberCount })),
    after: CLANS.map((c, i) => ({ clanId: c.id, members: 30 + (i % 2) })),
  }));
  route('GET', `${G}/clans/season-preview`, () => {
    const best = [...CLANS].sort((a, b) => b.totalXp - a.totalXp);
    return {
      season: 4,
      winners: [best[0].name],
      bestTotal: best[0].totalXp,
      leaders: best.map((clan, i) => ({ clan: clan.name, members: [people()[i * 3].displayName] })),
      openBets: demoDb.get('clans/bets', betsSeed).bets.filter((bet) => bet.status === 'ACTIVE' || bet.status === 'PENDING').length,
      raidOpen: false,
      rewards: { giveaway: true, xpBoostPercent: 20, leaderRole: true },
    };
  });
  // La saison 2 finit à égalité, pour montrer deux vainqueurs.
  route('GET', `${G}/clans/seasons/:season`, ({ params }) => {
    const season = Number(params.season);
    const crew = people();
    const totals = [[31_200, 38_450, 27_900, 24_300], [29_800, 29_800, 21_450, 0], [18_600, 12_300, 20_150, 9_700]][3 - season] ?? [];
    const best = CLANS.map((clan, i) => ({ clan, total: totals[i] ?? 0, member: crew[(i * 3 + season) % crew.length] })).sort((a, b) => b.total - a.total);
    return {
      season,
      ranking: best.map(({ clan, total, member }) => ({
        id: clan.id,
        name: clan.name,
        total,
        won: total > 0 && total === best[0].total,
        best: total > 0 ? { xp: Math.round(total / 9), members: [{ userId: member.id, displayName: member.displayName }] } : null,
      })),
    };
  });
  route('GET', `${G}/clans/bets`, () => {
    const data = demoDb.get('clans/bets', betsSeed);
    return { ...data, betCount: data.bets.length, debtCount: data.debts.length };
  });
  const decide = (betId: string, status: string, side: number | null) => {
    demoDb.update('clans/bets', betsSeed, (d) => ({
      ...d,
      bets: d.bets.map((bet) => (bet.id === betId ? { ...bet, status, sides: bet.sides.map((entry) => ({ ...entry, won: entry.position === side })) } : bet)),
    }));
    return { success: true };
  };
  route('POST', `${G}/clans/bets/:betId/resolve`, ({ params, body }) => decide(params.betId, 'RESOLVED', body?.side ?? null));
  route('POST', `${G}/clans/bets/:betId/void`, ({ params }) => decide(params.betId, 'REFUNDED', null));
  route('DELETE', `${G}/clans/bets/debts/:userId`, ({ params }) => {
    demoDb.update('clans/bets', betsSeed, (d) => ({ ...d, debts: d.debts.filter((x) => x.userId !== params.userId) }));
    return { success: true };
  });
}
