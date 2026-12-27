/**
 * Les pages communautaires : saisons, réputation, suggestions, marketplace, quêtes.
 *
 * Formes reprises des routes `/seasons`, `/reputation`, `/suggestions`,
 * `/marketplace` et `/quests` du bot. Les classements viennent des membres de démo : le même
 * Arka, la même Lena que dans le reste du dashboard.
 */
import { route } from '../backend';
import { demoDb } from '../db';
import { DEFAULT_ARCHIPELAGO_SETTINGS, DEFAULT_BIRTHDAY_SETTINGS, DEFAULT_MARKET_SETTINGS, STARBOARD_STATS_DAYS, defaultStarboardSettings, isStarboardPeriod, starboardPeriodStart, type ArchipelagoSettings, type BirthdaySettings, type MarketSettings } from '@kotbo/shared';
import archipelagoFogUrl from '../assets/archipel-brouillard.webp';
import archipelagoClearUrl from '../assets/archipel-complete.webp';
import archipelagoLife from '../assets/archipel-vie.json';
import { DAY, PEOPLE, ROLES, ago, channelByName } from '../fixtures';

const members = () => PEOPLE.filter((p) => !p.bot);
const byXp = () => [...members()].sort((a, b) => b.xp - a.xp);

type Quest = {
  id: string;
  name: string;
  description: string;
  emoji: string;
  objective: string;
  windowHours: number;
  target: number;
  scope: string;
  teamMode: string;
  repeatable: boolean;
  rewardCoins: number;
  rewardXp: number;
  rewardClanPoints: number;
  conditions: Record<string, unknown> | null;
  rewards: Array<Record<string, unknown>> | null;
  prerequisiteQuestId: string | null;
  activeFrom: string | null;
  activeUntil: string | null;
  participants: number;
  enabled: boolean;
};

const quest = (id: string, name: string, description: string, objective: string, windowHours: number, target: number, rewardCoins: number, levelXp: number, enabled = true, extra: Partial<Quest> = {}): Quest => ({
  id, name, description, emoji: '📜', objective, windowHours, target, scope: 'MEMBER', teamMode: 'CLAN', repeatable: false,
  rewardCoins, rewardXp: 0, rewardClanPoints: 0, conditions: null,
  rewards: levelXp > 0 ? [{ type: 'LEVEL_XP', amount: levelXp }] : null,
  prerequisiteQuestId: null, activeFrom: null, activeUntil: null, participants: 12, enabled, ...extra,
});

const questsSeed = (): Quest[] => [
  quest('quest-1', 'Bavard du jour', 'Envoie 50 messages aujourd’hui.', 'SEND_MESSAGES', 24, 50, 100, 50),
  quest('quest-2', 'Vocaliste', 'Passe 30 minutes en vocal.', 'VOICE_MINUTES', 24, 30, 75, 40),
  quest('quest-3', 'Fan de concours', 'Participe à 3 concours cette semaine.', 'GIVEAWAYS_JOINED', 168, 3, 150, 75),
  quest('quest-4', 'Généreux', 'Donne 5 points de réputation.', 'GIVE_REP', 168, 5, 100, 50, false),
];

const TIERS = [
  { name: 'Diamant', color: '#60a5fa' },
  { name: 'Platine', color: '#2dd4bf' },
  { name: 'Or', color: '#facc15' },
  { name: 'Argent', color: '#9ca3af' },
  { name: 'Bronze', color: '#d97706' },
];

const ITEMS = [
  { itemId: 'iron_sword', item: { name: 'Épée en fer', emoji: '🗡️' }, upgrade: 2 },
  { itemId: 'health_potion', item: { name: 'Potion de soin', emoji: '🧪' }, upgrade: 0 },
  { itemId: 'oak_bow', item: { name: 'Arc en chêne', emoji: '🏹' }, upgrade: 0 },
  { itemId: 'golden_rod', item: { name: 'Canne dorée', emoji: '🎣' }, upgrade: 1 },
];

export function registerCommunityRoutes(): void {
  route('GET', '/api/dashboard/guilds/:guildId/seasons', () => {
    // XP gagnée depuis l'ouverture de la saison, pas l'XP totale.
    const ranked = byXp().slice(0, 10).map((p, i) => ({ ...p, seasonXp: Math.max(40, Math.round(p.xp * 0.18) - i * 35) }));
    const active = {
      id: 'season-3',
      number: 3,
      name: 'Saison d’automne',
      startDate: ago(30 * 24 * 60),
      endDate: ago(-60 * 24 * 60),
      status: 'ACTIVE',
      rewards: [{ rank: 1, roleId: null, coins: 5_000 }, { rank: 2, roleId: null, coins: 2_500 }, { rank: 3, roleId: null, coins: 1_000 }],
      topRoleId: null,
      autoRenew: true,
      remindBeforeEnd: false,
      grantedRewards: [],
      _count: { snapshots: 0 },
    };
    return {
      activeSeason: active,
      activeLeaderboard: ranked.map((p, i) => ({
        rank: i + 1,
        userId: p.id,
        displayName: p.displayName,
        avatarUrl: null,
        level: p.level,
        xp: p.seasonXp,
        messagesCount: 420 - i * 31,
        voiceMinutes: 260 - i * 18,
      })),
      activeTotals: { participants: members().length, totalXp: ranked.reduce((sum, p) => sum + p.seasonXp, 0) },
      announcement: {
        locale: 'fr',
        startTitle: 'Saison #{number} · {name} ouverte',
        startBody: 'Le classement compte l’XP gagnée à partir de maintenant, jusqu’au {date}. Les niveaux ne sont pas remis à zéro.',
        rewardsHeading: 'Récompenses',
        topRoleLine: 'Premier · {role}',
        rewardCoins: '{coins} pièces',
        endTitle: 'Saison #{number} · {name} terminée',
        endLine: '**#{rank}** {user} · +{xp} XP',
        endEmpty: 'Personne n’a gagné d’XP pendant cette saison.',
        rewardsGivenHeading: 'Récompenses distribuées',
        reminderTitle: 'Saison #{number} · {name} : dernières 24 h',
        reminderBody: 'La saison se termine {date} : chaque XP compte encore.',
        tiersHeading: 'Paliers',
        tierLine: 'Dès {xp} XP · {reward}',
        tierReachedLine: '{xp} XP · {count} membre(s)',
      },
      botRoleAccess: { canManageRoles: true, topPosition: 100 },
      activeRankedLeaderboard: ranked.slice(0, 8).map((p, i) => ({
        rank: i + 1,
        userId: p.id,
        displayName: p.displayName,
        avatarUrl: null,
        tier: TIERS[Math.min(TIERS.length - 1, Math.floor(i / 2))],
        rp: 2_400 - i * 260,
      })),
      seasons: [
        active,
        { id: 'season-2', number: 2, name: 'Saison d’été', status: 'ENDED', startDate: ago(120 * 24 * 60), endDate: ago(31 * 24 * 60), rewards: [{ rank: 1, roleId: null, coins: 3_000 }], topRoleId: null, grantedRewards: [{ userId: byXp()[0]?.id ?? '1', rank: 1, roleId: null, coins: 3_000, roleStatus: null, coinsStatus: 'given' }], stats: { participants: Math.max(1, members().length - 1), totalXp: 41_200, topXp: 3_850 }, _count: { snapshots: members().length - 1 } },
        { id: 'season-1', number: 1, name: 'Lancement', status: 'ENDED', startDate: ago(210 * 24 * 60), endDate: ago(121 * 24 * 60), rewards: [], topRoleId: null, grantedRewards: [], stats: { participants: Math.max(1, members().length - 3), totalXp: 28_900, topXp: 2_640 }, _count: { snapshots: Math.max(1, members().length - 3) } },
      ],
    };
  });

  route('GET', '/api/dashboard/guilds/:guildId/seasons/:seasonId/leaderboard', () => ({
    leaderboard: byXp().slice(0, 10).map((p, i) => ({
      rank: i + 1,
      userId: p.id,
      displayName: p.displayName,
      avatarUrl: null,
      level: p.level,
      xp: Math.max(40, Math.round(p.xp * 0.2) - i * 30),
      messagesCount: 380 - i * 27,
      voiceMinutes: 210 - i * 15,
    })),
  }));

  const repConfig: {
    dailyLimit: number;
    reactionEnabled: boolean;
    reactionEmojis: string[];
    xpPerRep: number;
    coinsPerRep: number;
    announceChannelId: string | null;
    minAccountAgeDays: number;
    minMemberDays: number;
    sameMemberCooldownDays: number;
    excludedRoleIds: string[];
    excludedChannelIds: string[];
    tiers: Array<{ threshold: number; roleId: string }>;
  } = {
    dailyLimit: 3,
    reactionEnabled: false,
    reactionEmojis: [],
    xpPerRep: 0,
    coinsPerRep: 0,
    announceChannelId: null,
    minAccountAgeDays: 0,
    minMemberDays: 0,
    sameMemberCooldownDays: 1,
    excludedRoleIds: [],
    excludedChannelIds: [],
    tiers: [],
  };
  const repPool = () => members().slice(0, 8);
  const repVotes = () => {
    const pool = repPool();
    return pool.slice(1, 6).map((receiver, i) => {
      const giver = pool[(i + 3) % pool.length];
      return {
        id: `rep-${i}`,
        kind: 'VOTE' as const,
        value: 1,
        giverId: giver.id,
        giverName: giver.displayName,
        giverAvatarUrl: null,
        receiverId: receiver.id,
        receiverName: receiver.displayName,
        receiverAvatarUrl: null,
        reason: ['Merci pour l’aide sur le règlement', 'Super animation hier soir', 'A bien accueilli les nouveaux', 'Partie très fair-play', 'A répondu en 5 minutes'][i],
        channelId: null,
        messageId: null,
        messageUrl: null,
        createdAt: ago(90 * (i + 1)),
      };
    });
  };

  route('GET', '/api/dashboard/guilds/:guildId/reputation', ({ query }) => {
    // Les périodes courtes ne gardent que le haut du classement, pour que le filtre se voie.
    const keep = query.get('period') === 'week' ? 3 : query.get('period') === 'month' ? 5 : 8;
    const entries = repPool().slice(0, keep).map((p, i) => ({ rank: i + 1, userId: p.id, displayName: p.displayName, avatarUrl: null, totalRep: 64 - i * 7 }));
    return {
      config: { ...repConfig },
      leaderboard: { totalVoters: entries.length + 14, entries },
      stats: { totalVotes: 412, votesLast7Days: 23, activeGivers7Days: 11, lastVoteAt: ago(90) },
      announcement: {
        locale: 'fr',
        title: 'Nouveau palier de réputation',
        body: '{user} atteint **{threshold}** points de réputation et reçoit le rôle {role}.',
      },
      unmanageableTierRoleIds: [],
    };
  });

  route('GET', '/api/dashboard/guilds/:guildId/reputation/votes', ({ query }) => {
    const userId = query.get('userId');
    const votes = repVotes().filter((v) => !userId || v.giverId === userId || v.receiverId === userId);
    return { votes, nextCursor: null };
  });

  route('PATCH', '/api/dashboard/guilds/:guildId/reputation/config', ({ body }) => {
    for (const key of ['dailyLimit', 'xpPerRep', 'coinsPerRep', 'minAccountAgeDays', 'minMemberDays', 'sameMemberCooldownDays'] as const) {
      if (typeof body?.[key] === 'number') repConfig[key] = body[key];
    }
    for (const key of ['excludedRoleIds', 'excludedChannelIds', 'reactionEmojis'] as const) {
      if (Array.isArray(body?.[key])) repConfig[key] = [...body[key]];
    }
    if (typeof body?.reactionEnabled === 'boolean') repConfig.reactionEnabled = body.reactionEnabled;
    if (body && 'announceChannelId' in body) repConfig.announceChannelId = body.announceChannelId;
    if (Array.isArray(body?.tiers)) repConfig.tiers = [...body.tiers].sort((a, b) => a.threshold - b.threshold);
    return { config: { ...repConfig } };
  });

  route('DELETE', '/api/dashboard/guilds/:guildId/reputation/votes/:voteId', () => ({ deleted: true }));

  route('GET', '/api/dashboard/guilds/:guildId/reputation/members/:userId', ({ params }) => {
    const received = repVotes().filter((v) => v.receiverId === params.userId);
    return {
      totalRep: 12 + received.length,
      rank: 4,
      receivedVotes: 12 + received.length,
      givenVotes: 7,
      receivedLast7Days: received.length,
      recent: received.map((v) => ({ id: v.id, kind: v.kind, value: v.value, giverId: v.giverId, giverName: v.giverName, reason: v.reason, createdAt: v.createdAt })),
    };
  });

  route('POST', '/api/dashboard/guilds/:guildId/reputation/adjustments', ({ body }) => {
    const amount = typeof body?.amount === 'number' ? body.amount : 0;
    return { before: 12, after: Math.max(0, 12 + amount) };
  });

  route('POST', '/api/dashboard/guilds/:guildId/reputation/reset', ({ body }) => (
    body?.scope === 'guild' ? { removed: 412, members: 37 } : { removed: 12 }
  ));

  // ── Suggestions ────────────────────────────────────────────────────────────
  // Une file avec une suggestion en souffrance, pour que le conseil se voie.
  const suggestionConfig = {
    channelId: '900000000000000320',
    requireComment: true,
    voteWhileApproved: false,
    allowedRoleIds: [] as string[],
    cooldownMinutes: 30,
    minAccountAgeDays: 0,
    minMemberDays: 0,
    notifyAuthor: true,
    createThread: true,
    voteThreshold: 10 as number | null,
    pinAtThreshold: false,
    rewardXp: 200,
    rewardCoins: 500,
    categories: ['Événements', 'Salons', 'Bot'],
    showVoters: true,
    votersForModerators: true,
  };
  const suggestionSeed: Array<[string | null, string | null, string, string, number, number, string, string | null]> = [
    ['Soirée film mensuelle', 'Événements', 'Une soirée film par mois dans le salon vocal.', 'PENDING', 14, 2, ago(3 * 60), null],
    [null, 'Salons', 'Un salon dédié aux memes, pour aérer le général.', 'PENDING', 9, 4, ago(10 * DAY), null],
    ['Bot musique', 'Bot', 'Ajouter un bot musique pour les soirées.', 'PENDING', 3, 6, ago(26 * 60), null],
    ['Rôles de couleur', null, 'Des rôles de couleur à débloquer avec les niveaux.', 'IMPLEMENTED', 22, 1, ago(18 * DAY), 'C’est en place : rendez-vous dans le salon des rôles.'],
    [null, 'Événements', 'Un tournoi mensuel avec des récompenses.', 'IN_PROGRESS', 17, 3, ago(9 * DAY), 'Bonne idée, on prépare le premier pour la fin du mois.'],
    [null, 'Salons', 'Supprimer le mode lent du salon général.', 'REJECTED', 5, 11, ago(6 * DAY), 'Le mode lent reste : il limite le spam aux heures de pointe.'],
  ];
  const acceptedStatuses = ['APPROVED', 'IN_PROGRESS', 'IMPLEMENTED'];
  let suggestions = suggestionSeed.map(([title, category, content, status, upvotes, downvotes, createdAt, responseText], i) => {
    const author = members()[(i * 3 + 1) % members().length];
    const decided = status !== 'PENDING';
    return {
      id: `demo-suggestion-${i + 1}`,
      userId: author.id,
      username: author.displayName,
      avatarUrl: null,
      title,
      category,
      content,
      status,
      responseText,
      respondedById: decided ? members()[1].id : null,
      respondedByName: decided ? members()[1].displayName : null,
      respondedAt: decided ? new Date(Date.parse(createdAt) + 2 * DAY * 60_000).toISOString() : null,
      upvotes,
      downvotes,
      createdAt,
      messageUrl: null,
      threadUrl: null,
      thresholdReachedAt: upvotes >= 10 ? createdAt : null,
      rewarded: acceptedStatuses.includes(status) ? { xp: 200, coins: 500 } : { xp: 0, coins: 0 },
    };
  });

  const categoryStats = () => {
    const byCategory = new Map<string | null, { category: string | null; total: number; pending: number; accepted: number }>();
    for (const s of suggestions) {
      const entry = byCategory.get(s.category) ?? { category: s.category, total: 0, pending: 0, accepted: 0 };
      entry.total += 1;
      if (s.status === 'PENDING') entry.pending += 1;
      else if (acceptedStatuses.includes(s.status)) entry.accepted += 1;
      byCategory.set(s.category, entry);
    }
    return [...byCategory.values()].sort((a, b) => b.total - a.total);
  };

  route('GET', '/api/dashboard/guilds/:guildId/suggestions', () => {
    const pending = suggestions.filter((s) => s.status === 'PENDING');
    return {
      config: { ...suggestionConfig, allowedRoleIds: [...suggestionConfig.allowedRoleIds], categories: [...suggestionConfig.categories] },
      stats: { pending: pending.length, stalePending: 1, createdRecent: 11, resolvedRecent: 8, acceptanceRate: 0.63, avgResponseHours: 31, lastCreatedAt: ago(3 * 60) },
      queue: [...pending].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
      queueTruncated: false,
      categoryStats: categoryStats(),
      messageLabels: {
        locale: 'fr',
        title: 'Nouvelle suggestion',
        statusField: 'Statut',
        votesField: 'Votes',
        finalVotesField: 'Votes finaux',
        votesValue: 'Pour : `{up}` | Contre : `{down}`',
        responseField: 'Réponse de la modération',
        noResponse: 'Aucun commentaire.',
        categoryField: 'Catégorie',
        voteUp: 'Pour',
        voteDown: 'Contre',
        footer: 'ID de la suggestion : {id}',
        status: { PENDING: 'En cours d’évaluation', APPROVED: 'Approuvée par le staff', IN_PROGRESS: 'En cours de réalisation', REJECTED: 'Refusée par le staff', IMPLEMENTED: 'Mise en place' },
      },
    };
  });

  route('GET', '/api/dashboard/guilds/:guildId/suggestions/list', ({ query }) => {
    const status = query.get('status');
    const userId = query.get('userId');
    const category = query.get('category');
    const list = suggestions
      .filter((s) => (!status || s.status === status) && (!userId || s.userId === userId))
      .filter((s) => !category || (category === 'none' ? s.category === null : s.category === category))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return { suggestions: list, nextCursor: null };
  });

  route('PATCH', '/api/dashboard/guilds/:guildId/suggestions/config', ({ body }) => {
    if (body && 'channelId' in body) suggestionConfig.channelId = body.channelId;
    for (const key of ['requireComment', 'voteWhileApproved', 'notifyAuthor', 'createThread', 'pinAtThreshold', 'showVoters', 'votersForModerators'] as const) {
      if (typeof body?.[key] === 'boolean') suggestionConfig[key] = body[key];
    }
    if (Array.isArray(body?.categories)) suggestionConfig.categories = [...body.categories];
    for (const key of ['cooldownMinutes', 'minAccountAgeDays', 'minMemberDays', 'rewardXp', 'rewardCoins'] as const) {
      if (typeof body?.[key] === 'number') suggestionConfig[key] = body[key];
    }
    if (body && 'voteThreshold' in body) suggestionConfig.voteThreshold = body.voteThreshold;
    if (Array.isArray(body?.allowedRoleIds)) suggestionConfig.allowedRoleIds = [...body.allowedRoleIds];
    return { config: { ...suggestionConfig, allowedRoleIds: [...suggestionConfig.allowedRoleIds], categories: [...suggestionConfig.categories] } };
  });

  route('POST', '/api/dashboard/guilds/:guildId/suggestions/:suggestionId/resolve', ({ params, body }) => {
    const suggestion = suggestions.find((s) => s.id === params.suggestionId);
    if (!suggestion) return { error: 'Suggestion introuvable' };
    const reopen = body?.status === 'PENDING';
    Object.assign(suggestion, {
      status: body?.status ?? suggestion.status,
      responseText: reopen ? null : body?.responseText ?? null,
      respondedById: reopen ? null : PEOPLE[0].id,
      respondedByName: reopen ? null : PEOPLE[0].displayName,
      respondedAt: reopen ? null : new Date().toISOString(),
    });
    return { suggestion: { ...suggestion } };
  });

  route('DELETE', '/api/dashboard/guilds/:guildId/suggestions/:suggestionId', ({ params }) => {
    suggestions = suggestions.filter((s) => s.id !== params.suggestionId);
    return { deleted: true };
  });

  route('GET', '/api/dashboard/guilds/:guildId/suggestions/:suggestionId/voters', ({ params }) => {
    const suggestion = suggestions.find((s) => s.id === params.suggestionId);
    const pool = members();
    const voter = (p: (typeof pool)[number]) => ({ userId: p.id, name: p.displayName, avatarUrl: null });
    return {
      up: pool.slice(0, suggestion?.upvotes ?? 0).map(voter),
      // Les derniers membres de la liste, pour ne pas recroiser les votes pour.
      down: pool.slice(pool.length - Math.min(suggestion?.downvotes ?? 0, pool.length)).map(voter),
    };
  });

  route('POST', '/api/dashboard/guilds/:guildId/suggestions/refresh', () => ({
    total: suggestions.length,
  }));

  const marketBase = '/api/dashboard/guilds/:guildId/marketplace';
  const MARKET_PAGE_SIZE = 20;
  const marketSellers = members().slice(0, 5);
  const marketMembers = Object.fromEntries(marketSellers.map((p) => [p.id, { displayName: p.displayName, avatarUrl: null }]));
  let marketConfig: MarketSettings = { ...DEFAULT_MARKET_SETTINGS };
  let marketListings = ITEMS.map((it, i) => ({
    id: `listing-${i}`,
    ...it,
    type: i % 3 === 2 ? 'AUCTION' : 'FIXED_PRICE',
    price: [1_200, 350, 800, 2_500][i],
    currentBid: i % 3 === 2 ? 900 : null,
    bidderId: i % 3 === 2 ? marketSellers[4].id : null,
    buyoutPrice: i % 3 === 2 ? 1_500 : null,
    quantity: i === 1 ? 5 : 1,
    sellerId: marketSellers[i % marketSellers.length].id,
    expiresAt: ago(-(3 + i * 5) * 60),
  }));
  const marketSales = Array.from({ length: 9 }, (_, i) => {
    const price = [980, 300, 760, 2_300, 1_050, 280, 810, 2_450, 940][i];
    return {
      id: `tx-${i}`,
      ...ITEMS[i % ITEMS.length],
      price,
      tax: Math.floor(price * 0.05),
      quantity: 1,
      sellerId: marketSellers[i % marketSellers.length].id,
      buyerId: marketSellers[(i + 2) % marketSellers.length].id,
      createdAt: ago(i * 0.7 * DAY + 60),
    };
  });
  const sumOf = (values: number[]) => values.reduce((total, value) => total + value, 0);

  /** Recherche et découpage comme le bot : par nom d'objet ou de membre. */
  function marketPage<T extends { item: { name: string }; sellerId: string }>(rows: T[], query: URLSearchParams) {
    const search = (query.get('search') ?? '').trim().toLowerCase();
    const found = rows.filter((row) => [row.item.name, marketMembers[row.sellerId]?.displayName ?? ''].some((text) => text.toLowerCase().includes(search)));
    const start = (Number(query.get('page')) || 0) * MARKET_PAGE_SIZE;
    return { rows: found.slice(start, start + MARKET_PAGE_SIZE), total: found.length, pageSize: MARKET_PAGE_SIZE, members: marketMembers };
  }

  route('GET', marketBase, () => ({
    activeListings: marketListings.length,
    totalTransactions: marketSales.length,
    totalVolume: sumOf(marketSales.map((sale) => sale.price)),
    totalTax: sumOf(marketSales.map((sale) => sale.tax)),
  }));

  route('GET', `${marketBase}/listings`, ({ query }) => {
    const type = query.get('type');
    const sort = query.get('sort');
    const rows = marketListings.filter((listing) => !type || listing.type === type);
    if (sort === 'ending') rows.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
    if (sort === 'price_asc') rows.sort((a, b) => a.price - b.price);
    if (sort === 'price_desc') rows.sort((a, b) => b.price - a.price);
    return marketPage(rows, query);
  });

  route('GET', `${marketBase}/history`, ({ query }) => marketPage(marketSales, query));

  route('GET', `${marketBase}/stats`, ({ query }) => {
    const days = query.get('days') === '30' ? 30 : 7;
    const dates = Array.from({ length: days }, (_, i) => ago((days - 1 - i) * DAY).slice(0, 10));
    const sales = marketSales.filter((sale) => sale.createdAt.slice(0, 10) >= dates[0]);
    const volumeOf = (rows: typeof sales) => sumOf(rows.map((sale) => sale.price));
    return {
      days,
      truncated: false,
      sales: sales.length,
      volume: volumeOf(sales),
      tax: sumOf(sales.map((sale) => sale.tax)),
      daily: dates.map((date) => {
        const rows = sales.filter((sale) => sale.createdAt.startsWith(date));
        return { date, sales: rows.length, volume: volumeOf(rows) };
      }),
      topItems: ITEMS.map((it, i) => {
        const rows = sales.filter((sale) => sale.itemId === it.itemId);
        return { ...it, quantity: rows.length, volume: volumeOf(rows), unitPrice: Math.round(volumeOf(rows) / Math.max(1, rows.length)), trendPercent: [6, -4, null, 11][i] };
      }).filter((entry) => entry.quantity > 0).sort((a, b) => b.volume - a.volume),
      topSellers: marketSellers.map((seller) => {
        const rows = sales.filter((sale) => sale.sellerId === seller.id);
        return { userId: seller.id, sales: rows.length, volume: volumeOf(rows) };
      }).filter((seller) => seller.sales > 0).sort((a, b) => b.volume - a.volume),
      suspiciousPrices: [],
      suspiciousPairs: [],
      members: marketMembers,
    };
  });

  route('GET', `${marketBase}/settings`, () => ({
    config: { ...marketConfig },
    items: ITEMS.map(({ itemId, item }) => ({ id: itemId, ...item })),
  }));

  route('PATCH', `${marketBase}/settings`, ({ body }) => {
    marketConfig = { ...marketConfig, ...body };
    return { config: { ...marketConfig } };
  });

  route('POST', `${marketBase}/listings/:listingId/withdraw`, ({ params }) => {
    marketListings = marketListings.filter((listing) => listing.id !== params.listingId);
    return { ok: true };
  });

  route('GET', '/api/dashboard/guilds/:guildId/quests', () => {
    const definitions = demoDb.get<Quest[]>('quests', questsSeed);
    return { definitions, totalClaimed: 1_284, objectives: [], giveaways: [], items: [] };
  });

  route('POST', '/api/dashboard/guilds/:guildId/quests', ({ body }) => {
    const created: Quest = { ...quest(`quest-${Date.now()}`, 'Quête', '', 'SEND_MESSAGES', 24, 10, 0, 0), ...(body ?? {}) };
    demoDb.update<Quest[]>('quests', questsSeed, (list) => [...list, created]);
    return { success: true, quest: created };
  });

  route('PATCH', '/api/dashboard/guilds/:guildId/quests/:questId', ({ params, body }) => {
    demoDb.update<Quest[]>('quests', questsSeed, (list) => list.map((q) => (q.id === params.questId ? { ...q, ...(body ?? {}) } : q)));
    return { success: true };
  });

  route('DELETE', '/api/dashboard/guilds/:guildId/quests/:questId', ({ params }) => {
    demoDb.update<Quest[]>('quests', questsSeed, (list) => list.filter((q) => q.id !== params.questId));
    return { success: true };
  });

  // ── Starlight (messages à la une) ─────────────────────────────────────────
  const starboardConfig = {
    ...defaultStarboardSettings(),
    channelId: channelByName('annonces').id,
    threshold: 6,
    upvoteEmojis: ['⭐', '🔥'],
    maxMessageAgeDays: 14,
    channelThresholds: { [channelByName('général').id]: 10 },
    rewardXp: 50,
    rewardCoins: 100,
    notifyAuthor: true,
  };
  const starSeed: Array<[string, string, number, number, number, number, boolean]> = [
    ['général', 'Petit rappel : la soirée jeux commence à 21 h, venez nombreux !', 14, 1, 16, 2 * 60, true],
    ['recherche-de-groupe', 'Qui pour un raid ce soir ? On cherche encore un soigneur.', 9, 0, 11, 26 * 60, true],
    ['général', 'J’ai enfin fini le donjon en difficile, merci à toute l’équipe.', 21, 2, 24, 3 * DAY, true],
    ['niveaux', 'Niveau 50 atteint, il en aura fallu des messages.', 7, 1, 10, 6 * DAY, false],
    ['général', 'Le meilleur conseil que j’ai reçu ici : toujours lire le salon des annonces.', 12, 0, 12, 12 * DAY, true],
    ['boutique', 'Le nouveau rôle de couleur est magnifique.', 8, 2, 9, 40 * DAY, true],
  ];
  const starEntries = starSeed.map(([channelName, excerpt, upvotes, downvotes, peakScore, minutesAgo, onBoard], i) => {
    const author = members()[(i * 2 + 1) % members().length];
    const createdAt = ago(minutesAgo);
    return {
      id: `demo-star-${i + 1}`,
      channelId: channelByName(channelName).id,
      authorId: author.id,
      authorName: author.displayName,
      avatarUrl: null,
      excerpt,
      imageUrl: null,
      upvotes,
      downvotes,
      score: upvotes - downvotes,
      peakScore,
      onBoard,
      blocked: false,
      createdAt,
      postedAt: onBoard ? createdAt : null,
      messageUrl: 'https://discord.com',
      starUrl: onBoard ? 'https://discord.com' : null,
    };
  });

  route('GET', '/api/dashboard/guilds/:guildId/starboard', () => {
    const since = Date.parse(ago(STARBOARD_STATS_DAYS * DAY));
    const recent = starEntries.filter((e) => Date.parse(e.createdAt) >= since);
    const byChannel = new Map<string, number>();
    for (const e of recent) byChannel.set(e.channelId, (byChannel.get(e.channelId) ?? 0) + 1);
    return {
      config: structuredClone(starboardConfig),
      stats: {
        postedRecent: recent.length,
        avgPeakRecent: recent.length ? recent.reduce((sum, e) => sum + e.peakScore, 0) / recent.length : null,
        bestPeakRecent: recent.length ? Math.max(...recent.map((e) => e.peakScore)) : null,
        onBoard: starEntries.filter((e) => e.onBoard).length,
        lastPostedAt: starEntries[0]?.createdAt ?? null,
      },
      topEntries: [...recent].sort((a, b) => b.peakScore - a.peakScore).slice(0, 5),
      channelStats: [...byChannel].map(([channelId, count]) => ({ channelId, count })).sort((a, b) => b.count - a.count),
      health: { channelFound: true, missingPermissions: [] },
      messageLabels: { locale: 'fr', jumpButton: 'Aller au message', footerVotes: '{up} pour · {down} contre', attachmentsField: 'Pièces jointes' },
      topAuthors: (() => {
        const byAuthor = new Map<string, { authorId: string; name: string; avatarUrl: null; count: number; bestScore: number }>();
        for (const e of recent.filter((entry) => !entry.blocked)) {
          const row = byAuthor.get(e.authorId) ?? { authorId: e.authorId, name: e.authorName, avatarUrl: null, count: 0, bestScore: 0 };
          row.count += 1;
          row.bestScore = Math.max(row.bestScore, e.peakScore);
          byAuthor.set(e.authorId, row);
        }
        return [...byAuthor.values()].sort((a, b) => b.count - a.count || b.bestScore - a.bestScore);
      })(),
      unmanageableTierRoleIds: [],
      blockedMembers: starboardConfig.blockedUserIds.map((userId) => {
        const person = members().find((p) => p.id === userId);
        return { userId, name: person?.displayName ?? null, avatarUrl: null };
      }),
    };
  });

  route('GET', '/api/dashboard/guilds/:guildId/starboard/entries', ({ query }) => {
    const period = query.get('period');
    const since = isStarboardPeriod(period) ? starboardPeriodStart(period) : null;
    const channelId = query.get('channelId');
    const authorId = query.get('authorId');
    const entries = starEntries
      .filter((e) => (!since || Date.parse(e.createdAt) >= since.getTime()))
      .filter((e) => (!channelId || e.channelId === channelId) && (!authorId || e.authorId === authorId))
      .sort((a, b) => query.get('sort') === 'score'
        ? b.peakScore - a.peakScore
        : Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return { entries, nextCursor: null };
  });

  for (const action of ['block', 'unblock'] as const) {
    route('POST', `/api/dashboard/guilds/:guildId/starboard/entries/:entryId/${action}`, ({ params }) => {
      const entry = starEntries.find((e) => e.id === params.entryId);
      if (!entry) return { error: 'Message introuvable' };
      Object.assign(entry, { blocked: action === 'block', onBoard: action === 'unblock', starUrl: action === 'unblock' ? 'https://discord.com' : null });
      return { entry };
    });
  }

  route('PATCH', '/api/dashboard/guilds/:guildId/starboard', ({ body }) => {
    for (const key of Object.keys(starboardConfig) as Array<keyof typeof starboardConfig>) {
      if (body && key in body) (starboardConfig as Record<string, unknown>)[key] = structuredClone(body[key]);
    }
    return { config: structuredClone(starboardConfig) };
  });

  // L'Archipel : une mer à moitié explorée, pour que la page se voie remplie.
  const archipelagoConfig: ArchipelagoSettings = { ...DEFAULT_ARCHIPELAGO_SETTINGS, announceChannelId: channelByName('général').id };

  // Les deux cartes sont de vrais rendus du bot, enregistrés une fois pour toutes : aucun détail plus fin.
  const archipelagoSea = {
    number: 2,
    name: 'Taaniros',
    size: 'SMALL',
    theme: 'SUNNY',
    startedAt: ago(9 * DAY),
    completedAt: null as string | null,
    percent: 47,
    daysLeft: 11 as number | null,
    islands: { found: 17, total: 26 },
    lighthouses: { lit: 1, total: 3 },
    sailors: 11,
    krakens: { beaten: 0, total: 1 },
    town: { stage: 1, gifts: 7, next: 10 as number | null },
  };
  const archipelagoPurses = new Map<string, number>();
  const purseOf = (userId: string) => archipelagoPurses.get(userId) ?? 340;

  route('GET', '/api/dashboard/guilds/:guildId/archipelago', () => ({
    config: { ...archipelagoConfig },
    sea: { ...archipelagoSea },
    leaderboard: byXp().slice(0, 5).map((p, i) => ({ userId: p.id, renown: [214, 176, 141, 98, 62][i], displayName: p.displayName, avatarUrl: null })),
  }));

  route('GET', '/api/dashboard/guilds/:guildId/archipelago/chart.webp', ({ query }) =>
    query.has('area') ? new Response(null, { status: 404 }) : fetch(query.get('fog') === 'off' ? archipelagoClearUrl : archipelagoFogUrl));

  route('GET', '/api/dashboard/guilds/:guildId/archipelago/chart', ({ query }) => archipelagoLife[query.get('fog') === 'off' ? 'clear' : 'fog']);

  route('POST', '/api/dashboard/guilds/:guildId/archipelago/close', () => {
    Object.assign(archipelagoSea, { completedAt: ago(0), daysLeft: null });
    return { ok: true };
  });

  route('GET', '/api/dashboard/guilds/:guildId/archipelago/purses/:userId', ({ params }) => ({ doubloons: purseOf(params.userId) }));

  route('POST', '/api/dashboard/guilds/:guildId/archipelago/purses/:userId', ({ params, body }) => {
    const doubloons = Math.max(0, purseOf(params.userId) + Number((body as { amount: number }).amount));
    archipelagoPurses.set(params.userId, doubloons);
    return { doubloons };
  });

  route('PATCH', '/api/dashboard/guilds/:guildId/archipelago/config', ({ body }) => {
    Object.assign(archipelagoConfig, body);
    return { config: { ...archipelagoConfig } };
  });

  // Anniversaires : quelques dates dans les jours qui viennent, pour que la liste se voie.
  const birthdayConfig: BirthdaySettings = {
    ...DEFAULT_BIRTHDAY_SETTINGS,
    channelId: channelByName('général').id,
    announceHour: 9,
    extraMessages: [],
  };

  route('GET', '/api/dashboard/guilds/:guildId/birthdays', () => {
    const upcoming = members().slice(0, 4).map((p, i) => {
      const date = new Date(Date.now() + [0, 3, 9, 21][i] * DAY);
      return {
        userId: p.id,
        day: date.getDate(),
        month: date.getMonth() + 1,
        inDays: [0, 3, 9, 21][i],
        displayName: p.displayName,
        avatarUrl: null,
      };
    });
    const months = [5, 4, 3, 2, 1, 0].map((back) => {
      const date = new Date();
      date.setUTCDate(1);
      date.setUTCMonth(date.getUTCMonth() - back);
      return date.toISOString().slice(0, 7);
    });
    return {
      config: { ...birthdayConfig },
      roleManageable: null,
      giftItems: [{ id: 'demo-cake', name: 'Gâteau', emoji: '🎂' }],
      total: 37,
      memberCount: 412,
      stats: { signups: months.map((month, i) => ({ month, count: [3, 5, 4, 9, 7, 9][i] })), visible: 21 },
      upcoming,
    };
  });

  route('PATCH', '/api/dashboard/guilds/:guildId/birthdays/config', ({ body }) => {
    for (const key of Object.keys(DEFAULT_BIRTHDAY_SETTINGS) as Array<keyof BirthdaySettings>) {
      if (body && key in body) Object.assign(birthdayConfig, { [key]: structuredClone(body[key]) });
    }
    return { config: { ...birthdayConfig }, roleManageable: null };
  });

  // Rien ne part sur Discord en démo : l'essai et le message d'inscription répondent comme le bot.
  route('POST', '/api/dashboard/guilds/:guildId/birthdays/test', () => ({ ok: true }));
  route('POST', '/api/dashboard/guilds/:guildId/birthdays/panel', () => ({ ok: true }));

  // Le rôle créé rejoint la liste de la démo : le sélecteur le retrouve après rafraîchissement.
  route('POST', '/api/dashboard/guilds/:guildId/birthdays/role', () => {
    const id = '900000000000000241';
    if (!ROLES.some((r) => r.id === id)) {
      ROLES.push({ id, name: 'Anniversaire', color: '#f47fff', position: 1, permissions: [], mention: `<@&${id}>`, managed: false });
    }
    const created = birthdayConfig.roleId !== id;
    birthdayConfig.roleId = id;
    return { config: { ...birthdayConfig }, roleManageable: true, created };
  });
}
