/**
 * Calcul du Wrapped d'un serveur : agrégats seulement (jamais de contenu), noms limités aux membres encore
 * présents. Les slides dont les données sont insuffisantes ne sont pas émises.
 */
import type { Client } from 'discord.js';
import {
  WRAPPED_SLIDE_PRIORITY,
  type WrappedServerSlides,
  type WrappedServerSnapshot,
  type WrappedSlideOf,
} from '@kotbo/contracts';
import { prismaRead } from '../../utils/db.js';
import {
  buildMeta, channelName, loadGuildContext, resolvePeople, sinceFor, windowFor,
  type GuildContext, type WrappedWindow,
} from './wrappedContext.js';
import { isSmallServer, median, percentOf, selectSlides } from './wrappedRules.js';
import { loadServerActivity } from './serverActivity.js';

type ServerSlide = WrappedSlideOf<WrappedServerSlides>;

const slide = <K extends keyof WrappedServerSlides & string>(id: K, data: WrappedServerSlides[K]): ServerSlide =>
  ({ id, priority: WRAPPED_SLIDE_PRIORITY.server[id], data }) as ServerSlide;

const dateRange = (window: WrappedWindow) => ({ gte: new Date(`${window.from}T00:00:00Z`), lte: new Date(`${window.to}T23:59:59Z`) });

export async function computeServerSnapshot(client: Client, guildId: string, asOf: Date): Promise<WrappedServerSnapshot> {
  const window = windowFor(asOf);
  const ctx = await loadGuildContext(client, guildId);
  const activity = await loadServerActivity(guildId, window);
  const base = { guildId, userId: null, window, timezone: ctx.timezone };

  if (isSmallServer(activity.activeMembers, activity.messages)) {
    return {
      meta: buildMeta({ kind: 'server', route: 'small', ...base }),
      guild: ctx.info,
      small: { activeMembers: activity.activeMembers, messages: activity.messages, minActiveMembers: 30, minMessages: 5000 },
      slides: [],
      dropped: [],
    };
  }

  const since: Record<string, string> = {};
  const lag = sinceFor(ctx, window);
  const dateKey = { gte: window.from, lte: window.to };

  const [days, podiumRows, channelRows] = await Promise.all([
    prismaRead.guildDailyStat.findMany({
      where: { guildId, dateKey },
      select: { dateKey: true, messagesCount: true, voiceMinutes: true, reactionsCount: true, membersJoined: true, membersLeft: true, totalMembers: true },
      orderBy: { dateKey: 'asc' },
    }),
    prismaRead.$queryRaw<Array<{ userId: string; messages: number }>>`
      SELECT "userId", SUM("messagesCount")::int AS messages FROM member_daily_stats
      WHERE "guildId" = ${guildId} AND "dateKey" >= ${window.from} AND "dateKey" <= ${window.to}
      GROUP BY "userId" HAVING SUM("messagesCount") > 0 ORDER BY messages DESC LIMIT 8`,
    prismaRead.channelDailyStat.groupBy({
      by: ['channelId'], where: { guildId, dateKey }, _sum: { messagesCount: true }, orderBy: { _sum: { messagesCount: 'desc' } }, take: 8,
    }),
  ]);

  const messages = days.reduce((total, row) => total + row.messagesCount, 0);
  const voiceHours = Math.round(days.reduce((total, row) => total + row.voiceMinutes, 0) / 60);
  const peak = days.reduce<typeof days[number] | null>((best, row) => (!best || row.totalMembers > best.totalMembers ? row : best), null);
  const record = days.reduce<typeof days[number] | null>((best, row) => (!best || row.messagesCount > best.messagesCount ? row : best), null);
  const members = ctx.guild.memberCount || days.at(-1)?.totalMembers || 0;

  const people = await resolvePeople(client, guildId, podiumRows.map((row) => row.userId));
  const podium = podiumRows
    .map((row) => ({ ...(people.get(row.userId) as NonNullable<ReturnType<typeof people.get>>), messages: row.messages }))
    .filter((row) => row.displayName !== null)
    .slice(0, 3);
  const channels = channelRows
    .map((row) => ({ channelId: row.channelId, messages: row._sum.messagesCount ?? 0, name: channelName(ctx.guild, row.channelId) }))
    .filter((row): row is { channelId: string; messages: number; name: string } => row.name !== null)
    .slice(0, 2);

  const candidates: ServerSlide[] = [slide('intro', { members })];
  candidates.push(slide('activity', {
    messages,
    voiceHours,
    joined: days.reduce((total, row) => total + row.membersJoined, 0),
    left: days.reduce((total, row) => total + row.membersLeft, 0),
    peakMembers: peak && peak.totalMembers > 0 ? { count: peak.totalMembers, date: peak.dateKey } : null,
  }));
  if (record && record.messagesCount > 0) candidates.push(slide('recordDay', { date: record.dateKey, messages: record.messagesCount }));
  if (podium.length >= 3) candidates.push(slide('podium', { top: podium, channels }));

  const highlights = await loadHighlights(guildId, window, lag, since);
  if (highlights) candidates.push(slide('highlights', highlights));

  const eg = await loadEventsGiveaways(ctx, window);
  if (eg) candidates.push(slide('eventsGiveaways', eg));

  const rpg = ctx.modules.economy ? await loadRpg(guildId, window) : null;
  if (rpg) candidates.push(slide('rpg', rpg));

  const content = await loadContent(guildId, window, days, ctx);
  if (content.reactions) candidates.push(slide('reactions', content.reactions));
  if (content.markdown) candidates.push(slide('markdown', content.markdown));

  const climate = await loadClimate(guildId, window);
  if (climate) candidates.push(slide('climate', climate));

  const roles = await loadRoleSlide(ctx, window, lag, since);
  if (roles) candidates.push(slide('roles', roles));

  const trophies = await loadTrophies(client, ctx, window);
  if (trophies.talk.length >= 2) candidates.push(slide('trophiesTalk', { items: trophies.talk }));
  if (trophies.share.length >= 2) candidates.push(slide('trophiesShare', { items: trophies.share }));

  const unused = await loadUnusedAssets(ctx, window);
  if (unused) candidates.push(slide('unusedAssets', unused));

  const staff = ctx.modules.tickets ? await loadStaffSummary(guildId, window) : null;
  if (staff) candidates.push(slide('staffSummary', staff));

  candidates.push(slide('kotboMoved', {}));
  const used = await loadKotboUsed(guildId, window, ctx);
  if (used.length >= 2) candidates.push(slide('kotboUsed', { items: used }));
  candidates.push(slide('end', {}));

  const { kept, dropped } = selectSlides(candidates);
  return {
    meta: buildMeta({ kind: 'server', since, ...base }),
    guild: ctx.info,
    small: null,
    slides: kept,
    dropped: dropped.map((entry) => entry.id),
  };
}

async function loadHighlights(guildId: string, window: WrappedWindow, lag: string | null, since: Record<string, string>) {
  const range = dateRange(window);
  const [raid, giveaway, reacted] = await Promise.all([
    prismaRead.shieldRaidLog.findFirst({ where: { guildId, startedAt: range, refusedCount: { gt: 0 } }, orderBy: { refusedCount: 'desc' }, select: { refusedCount: true, startedAt: true } }),
    prismaRead.$queryRaw<Array<{ n: number | null }>>`
      SELECT MAX(cardinality("participants"))::int AS n FROM giveaways
      WHERE "guildId" = ${guildId} AND "endsAt" >= ${range.gte} AND "endsAt" <= ${range.lte}`,
    prismaRead.messageReactionDailyStat.aggregate({ where: { guildId, dateKey: { gte: window.from, lte: window.to } }, _max: { reactionsCount: true } }),
  ]);
  const raidData = raid ? { refused: raid.refusedCount, date: raid.startedAt.toISOString().slice(0, 10) } : null;
  const giveawayData = giveaway[0]?.n ? { participants: giveaway[0].n } : null;
  const reactedMax = reacted._max.reactionsCount ?? 0;
  const reactedData = reactedMax >= 10 ? { reactions: reactedMax } : null;
  if (!raidData && !giveawayData && !reactedData) return null;
  if (reactedData && lag) since.reactedMessage = lag;
  if (raidData && lag) since.raid = lag;
  return { raid: raidData, giveaway: giveawayData, reactedMessage: reactedData };
}

async function loadEventsGiveaways(ctx: GuildContext, window: WrappedWindow) {
  const guildId = ctx.guild.id;
  const range = dateRange(window);
  const [events, participations, giveaways, winners, top] = await Promise.all([
    ctx.modules.events ? prismaRead.event.count({ where: { guildId, createdAt: range } }) : 0,
    ctx.modules.events ? prismaRead.eventParticipant.count({ where: { guildId, createdAt: range } }) : 0,
    ctx.modules.giveaways ? prismaRead.giveaway.count({ where: { guildId, endsAt: range } }) : 0,
    ctx.modules.giveaways
      ? prismaRead.$queryRaw<Array<{ n: number | null }>>`
        SELECT SUM(cardinality("winners"))::int AS n FROM giveaways
        WHERE "guildId" = ${guildId} AND "endsAt" >= ${range.gte} AND "endsAt" <= ${range.lte}`
      : [{ n: 0 }],
    ctx.modules.events
      ? prismaRead.event.findMany({
        where: { guildId, createdAt: range },
        select: { title: true, _count: { select: { participants: true } } },
        orderBy: { participants: { _count: 'desc' } },
        take: 2,
      })
      : [],
  ]);
  if (events + giveaways < 3) return null;
  return {
    events,
    eventParticipations: participations,
    giveaways,
    winners: winners[0]?.n ?? 0,
    topEvents: top.filter((row) => row._count.participants > 0).map((row) => ({ title: row.title, participants: row._count.participants })),
  };
}

async function loadRpg(guildId: string, window: WrappedWindow) {
  const range = dateRange(window);
  const [adventurers, battles, dungeons, guild] = await Promise.all([
    prismaRead.rpgProfile.count({ where: { guildId } }),
    prismaRead.rpgBattle.count({ where: { guildId, createdAt: range } }),
    prismaRead.rpgDungeonRun.count({ where: { guildId, status: 'COMPLETED', startedAt: range } }),
    prismaRead.rpgGuild.findFirst({ where: { guildId }, orderBy: [{ level: 'desc' }, { xp: 'desc' }], select: { name: true } }),
  ]);
  if (adventurers < 20) return null;
  return { adventurers, battles, dungeons, topGuild: guild?.name ?? null };
}

async function loadContent(
  guildId: string,
  window: WrappedWindow,
  days: Array<{ dateKey: string; reactionsCount: number }>,
  ctx: GuildContext,
) {
  const dateKey = { gte: window.from, lte: window.to };
  const [reactionItems, emojiItems, content, mentions] = await Promise.all([
    prismaRead.contentItemDailyStat.groupBy({
      by: ['kind', 'key'], where: { guildId, dateKey, userId: '', channelId: { not: '' }, kind: { in: ['reaction_unicode', 'reaction_guild'] } },
      _sum: { count: true }, orderBy: { _sum: { count: 'desc' } }, take: 3,
    }),
    prismaRead.contentItemDailyStat.groupBy({
      by: ['kind', 'key'], where: { guildId, dateKey, userId: '', channelId: { not: '' }, kind: { in: ['emoji_unicode', 'emoji_guild'] } },
      _sum: { count: true }, orderBy: { _sum: { count: 'desc' } }, take: 4,
    }),
    prismaRead.messageContentDailyStat.aggregate({
      where: { guildId, dateKey },
      _sum: { messages: true, withMarkdown: true, mdBold: true, mdInlineCode: true, mdCodeBlock: true, mdQuote: true, mdSpoiler: true },
    }),
    prismaRead.memberInteractionDailyStat.aggregate({ where: { guildId, dateKey }, _sum: { mentions: true } }),
  ]);
  const toEmoji = (row: { kind: string; key: string; _sum: { count: number | null } }) => ({
    emoji: row.key, count: row._sum.count ?? 0, custom: row.kind.endsWith('guild'),
  });
  const totalReactions = days.reduce((total, row) => total + row.reactionsCount, 0);
  const monthly = new Array<number>(12).fill(0);
  for (const row of days) monthly[Number(row.dateKey.slice(5, 7)) - 1]! += row.reactionsCount;

  const reactions = totalReactions > 0 && reactionItems.length
    ? { total: totalReactions, mentions: mentions._sum.mentions ?? 0, top: reactionItems.map(toEmoji), monthly }
    : null;

  const messages = content._sum.messages ?? 0;
  const markdownShare = percentOf(content._sum.withMarkdown ?? 0, messages);
  const markdown = messages > 0 && markdownShare >= 2
    ? {
      percent: markdownShare,
      topEmojis: emojiItems.map(toEmoji),
      breakdown: {
        bold: content._sum.mdBold ?? 0,
        code: (content._sum.mdInlineCode ?? 0) + (content._sum.mdCodeBlock ?? 0),
        quote: content._sum.mdQuote ?? 0,
        spoiler: content._sum.mdSpoiler ?? 0,
      },
    }
    : null;
  void ctx;
  return { reactions, markdown };
}

async function loadClimate(guildId: string, window: WrappedWindow) {
  const where = { guildId, dateKey: { gte: window.from, lte: window.to } };
  const [avg, count, last, aegis, emotionSums] = await Promise.all([
    prismaRead.pulseSnapshot.aggregate({ where, _avg: { score: true } }),
    prismaRead.pulseSnapshot.count({ where }),
    prismaRead.pulseSnapshot.findFirst({ where, orderBy: { dateKey: 'desc' }, select: { trend: true } }),
    prismaRead.aegisConfig.findUnique({ where: { guildId }, select: { enabled: true } }),
    prismaRead.aegisHourlyStat.aggregate({
      where,
      _sum: { emotionAnalyzed: true, joy: true, sad: true, anger: true, fear: true, surprise: true, neutral: true },
    }),
  ]);
  const hasPulse = count >= 30 && avg._avg.score !== null;
  // Émotions : seulement si Aegis est actif et a assez analysé, jamais d'invention.
  const analyzed = emotionSums._sum.emotionAnalyzed ?? 0;
  const emotions = aegis?.enabled && analyzed >= 100
    ? (['joy', 'neutral', 'surprise', 'sad', 'anger', 'fear'] as const)
      .map((key) => ({ key, percent: percentOf(emotionSums._sum[key] ?? 0, analyzed) }))
      .sort((a, b) => b.percent - a.percent)
    : null;
  if (!hasPulse && !emotions) return null;
  return {
    pulseAverage: hasPulse ? Math.round(avg._avg.score!) : null,
    trend: hasPulse ? (last?.trend === 'UP' || last?.trend === 'DOWN' ? last.trend : 'STABLE') as 'UP' | 'DOWN' | 'STABLE' : null,
    emotions,
  };
}

async function loadRoleSlide(ctx: GuildContext, window: WrappedWindow, lag: string | null, since: Record<string, string>) {
  const guildId = ctx.guild.id;
  const rows = await prismaRead.$queryRaw<Array<{ roleId: string; n: number }>>`
    SELECT "roleId", COUNT(DISTINCT "userId")::int AS n FROM member_role_gains
    WHERE "guildId" = ${guildId} AND "dateKey" >= ${window.from} AND "dateKey" <= ${window.to}
    GROUP BY "roleId" HAVING COUNT(DISTINCT "userId") >= 20 ORDER BY n DESC LIMIT 4`;
  const top = rows
    .map((row) => ({ role: ctx.guild.roles.cache.get(row.roleId), count: row.n }))
    .filter((row): row is { role: NonNullable<typeof row.role>; count: number } => !!row.role)
    .map(({ role, count }) => ({ roleId: role.id, name: role.name, color: role.hexColor, count }));
  if (top.length < 3) return null;
  if (lag) since.roles = lag;
  return { top };
}

type TrophyRow = { userId: string; n: number };

/** Un gagnant par catégorie : le premier du classement qui est encore membre et n'est pas un bot. */
async function loadTrophies(client: Client, ctx: GuildContext, window: WrappedWindow) {
  const guildId = ctx.guild.id;
  const dateKey = { gte: window.from, lte: window.to };
  const topUsers = async (rows: Promise<TrophyRow[]>) => (await rows).filter((row) => row.n > 0);
  const sumContent = (field: 'withMarkdown' | 'typeGif' | 'withLink') =>
    prismaRead.messageContentDailyStat.groupBy({
      by: ['userId'], where: { guildId, dateKey }, _sum: { [field]: true }, orderBy: { _sum: { [field]: 'desc' } }, take: 6,
    }).then((rows) => rows.map((row) => ({ userId: row.userId, n: (row._sum as Record<string, number | null>)[field] ?? 0 })));
  const sumInteraction = (field: 'mentions' | 'replies') =>
    prismaRead.memberInteractionDailyStat.groupBy({
      by: ['userId'], where: { guildId, dateKey }, _sum: { [field]: true }, orderBy: { _sum: { [field]: 'desc' } }, take: 6,
    }).then((rows) => rows.map((row) => ({ userId: row.userId, n: (row._sum as Record<string, number | null>)[field] ?? 0 })));

  const [markdown, mentions, replies, commands, gifs, links, roleChanges] = await Promise.all([
    topUsers(sumContent('withMarkdown')),
    topUsers(sumInteraction('mentions')),
    topUsers(sumInteraction('replies')),
    topUsers(prismaRead.commandUsageDailyStat.groupBy({
      by: ['userId'], where: { guildId, dateKey }, _sum: { uses: true }, orderBy: { _sum: { uses: 'desc' } }, take: 6,
    }).then((rows) => rows.map((row) => ({ userId: row.userId, n: row._sum.uses ?? 0 })))),
    topUsers(sumContent('typeGif')),
    topUsers(sumContent('withLink')),
    topUsers(prismaRead.$queryRaw<TrophyRow[]>`
      SELECT "userId", SUM("gains")::int AS n FROM member_role_gains
      WHERE "guildId" = ${guildId} AND "dateKey" >= ${window.from} AND "dateKey" <= ${window.to}
      GROUP BY "userId" ORDER BY n DESC LIMIT 6`),
  ]);
  // Rôles détenus aujourd'hui : on s'appuie sur le cache des membres (@everyone exclu, bots écartés ensuite).
  const mostRoles = [...ctx.guild.members.cache.values()]
    .filter((member) => !member.user.bot)
    .map((member) => ({ userId: member.id, n: member.roles.cache.size - 1 }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 6)
    .filter((row) => row.n > 0);

  const lists = { markdown, mentions, replies, commands, gifs, links, roleChanges, mostRoles };
  const people = await resolvePeople(client, guildId, Object.values(lists).flat().map((row) => row.userId));
  const winner = (rows: TrophyRow[]) => {
    for (const row of rows) {
      const person = people.get(row.userId);
      if (person && person.displayName !== null) return { person, count: row.n };
    }
    return null;
  };
  const pick = <K extends string>(keys: readonly K[]) =>
    keys.flatMap((key) => {
      const won = winner(lists[key as unknown as keyof typeof lists]);
      return won ? [{ key, ...won }] : [];
    });
  return {
    talk: pick(['markdown', 'mentions', 'replies', 'commands'] as const),
    share: pick(['gifs', 'links', 'roleChanges', 'mostRoles'] as const),
  };
}

/** Emojis et stickers du serveur : jamais utilisés sur l'année, et celui utilisé une seule fois. */
async function loadUnusedAssets(ctx: GuildContext, window: WrappedWindow) {
  const guildId = ctx.guild.id;
  const dateKey = { gte: window.from, lte: window.to };
  const usage = (kinds: string[]) =>
    prismaRead.contentItemDailyStat.groupBy({
      by: ['key'], where: { guildId, dateKey, userId: '', channelId: { not: '' }, kind: { in: kinds } }, _sum: { count: true },
    });
  const [emojiUse, stickerUse] = await Promise.all([usage(['emoji_guild', 'reaction_guild']), usage(['sticker_guild'])]);
  const build = (items: Array<{ id: string; name: string }>, used: Array<{ key: string; _sum: { count: number | null } }>) => {
    const counts = new Map<string, number>();
    for (const row of used) counts.set(row.key, (counts.get(row.key) ?? 0) + (row._sum.count ?? 0));
    const never = items.filter((item) => !counts.has(item.id));
    const once = items.filter((item) => counts.get(item.id) === 1);
    return {
      total: items.length,
      never: never.length,
      sample: never.slice(0, 6),
      lonely: once.length === 1 ? once[0]! : null,
    };
  };
  const emojis = build([...ctx.guild.emojis.cache.values()].map((e) => ({ id: e.id, name: e.name ?? '' })), emojiUse);
  const stickers = build([...ctx.guild.stickers.cache.values()].map((st) => ({ id: st.id, name: st.name })), stickerUse);
  // Un serveur sans emoji ni sticker, ou qui les utilise tous, n'a rien à raconter.
  if (emojis.never + stickers.never === 0 && !emojis.lonely && !stickers.lonely) return null;
  if (emojis.total + stickers.total === 0) return null;
  return { emojis, stickers };
}

async function loadStaffSummary(guildId: string, window: WrappedWindow) {
  const { staffOnly } = await import('../staff/staffScope.js');
  const range = dateRange(window);
  const [resolved, delays, staffCount, poles] = await Promise.all([
    prismaRead.ticket.count({ where: { guildId, status: { in: ['CLOSED', 'ARCHIVED'] }, closedAt: range } }),
    prismaRead.$queryRaw<Array<{ minutes: number }>>`
      SELECT EXTRACT(EPOCH FROM ("firstResponseAt" - "createdAt")) / 60 AS minutes FROM tickets
      WHERE "guildId" = ${guildId} AND "firstResponseAt" IS NOT NULL AND "createdAt" >= ${range.gte} AND "createdAt" <= ${range.lte}`,
    prismaRead.staffMember.count({ where: { guildId, ...(await staffOnly(guildId)) } }),
    prismaRead.staffHierarchy.count({ where: { guildId, isStaff: true } }),
  ]);
  if (resolved === 0) return null;
  const med = median(delays.map((row) => Number(row.minutes)));
  return { ticketsResolved: resolved, firstResponseMedianMinutes: med === null ? null : Math.max(1, Math.round(med)), staffCount, poles };
}

/**
 * Quêtes réussies sur la période : chaque versement d'une quête personnelle, une quête
 * répétable pouvant payer plusieurs fois, et chaque quête d'équipe menée à bout.
 */
export async function countCompletedQuests(guildId: string, window: WrappedWindow): Promise<number> {
  const range = dateRange(window);
  const [members, teams] = await Promise.all([
    prismaRead.rpgQuestProgress.aggregate({ where: { guildId, claimedAt: range }, _sum: { completions: true } }),
    prismaRead.rpgQuestTeamProgress.count({ where: { guildId, completedAt: range } }),
  ]);
  return (members._sum.completions ?? 0) + teams;
}

async function loadKotboUsed(guildId: string, window: WrappedWindow, ctx: GuildContext) {
  const range = dateRange(window);
  const dateKey = { gte: window.from, lte: window.to };
  const [shield, quests, tickets, site, giveaways] = await Promise.all([
    prismaRead.shieldRaidLog.count({ where: { guildId, startedAt: range } }),
    countCompletedQuests(guildId, window),
    ctx.modules.tickets ? prismaRead.ticket.count({ where: { guildId, createdAt: range } }) : 0,
    prismaRead.siteDailyStat.aggregate({ where: { guildId, dimension: 'all', dateKey }, _sum: { views: true } }),
    ctx.modules.giveaways ? prismaRead.giveaway.count({ where: { guildId, endsAt: range } }) : 0,
  ]);
  const items: Array<{ key: 'shield' | 'quests' | 'tickets' | 'site' | 'giveaways'; count: number }> = [];
  if (site._sum.views) items.push({ key: 'site', count: site._sum.views });
  if (shield > 0) items.push({ key: 'shield', count: shield });
  if (quests > 0) items.push({ key: 'quests', count: quests });
  if (tickets > 0) items.push({ key: 'tickets', count: tickets });
  if (giveaways > 0) items.push({ key: 'giveaways', count: giveaways });
  return items;
}
