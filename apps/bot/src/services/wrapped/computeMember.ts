/**
 * Calcul du Wrapped d'un membre sur un serveur. Requêtes bornées à l'année, indexées par (serveur, membre) ;
 * les rangs passent par un agrégat SQL par serveur, mis en cache.
 */
import type { Client } from 'discord.js';
import { Prisma } from '@prisma/client';
import {
  WRAPPED_SLIDE_PRIORITY,
  type WrappedMemberSlides,
  type WrappedMemberSnapshot,
  type WrappedSlideOf,
} from '@kotbo/contracts';
import { prismaRead } from '../../utils/db.js';
import { cache } from '../../utils/cache.js';
import { BucketZoner } from '../analytics/zonedBuckets.js';
import {
  buildMeta, channelName, loadGuildContext, resolvePeople, sinceFor, textChannelCount, windowFor,
  type GuildContext, type WrappedWindow,
} from './wrappedContext.js';
import { computeStreak, nightPercent, percentOf, pickArchetype, selectSlides, topPercent, isSmallServer, type ArchetypeInput } from './wrappedRules.js';
import { loadServerActivity } from './serverActivity.js';

type MemberSlide = WrappedSlideOf<WrappedMemberSlides>;

const slide = <K extends keyof WrappedMemberSlides & string>(id: K, data: WrappedMemberSlides[K]): MemberSlide =>
  ({ id, priority: WRAPPED_SLIDE_PRIORITY.member[id], data }) as MemberSlide;

/**
 * Membres devant `mine` pour une colonne, et nombre de membres au-dessus de zéro. Les totaux du serveur sont
 * lus une fois puis gardés quelques minutes : sinon chaque ouverture refait la somme de tous les membres.
 */
async function rankIn(guildId: string, window: WrappedWindow, column: 'messagesCount' | 'voiceMinutes', mine: number) {
  const values = await cache.wrap<number[]>(`guild:${guildId}:wrapped:rank:${column}:${window.to}`, 300, async () => {
    const col = Prisma.raw(`"${column}"`);
    const rows = await prismaRead.$queryRaw<Array<{ v: number }>>`
      SELECT SUM(${col})::int AS v FROM member_daily_stats
      WHERE "guildId" = ${guildId} AND "dateKey" >= ${window.from} AND "dateKey" <= ${window.to}
      GROUP BY "userId" HAVING SUM(${col}) > 0`;
    return rows.map((row) => row.v);
  });
  const ahead = values.filter((v) => v > mine).length;
  // Le cache peut précéder la première activité du membre : le total ne descend jamais sous son rang.
  return { total: Math.max(values.length, mine > 0 ? ahead + 1 : 0), ahead };
}

export async function computeMemberSnapshot(
  client: Client,
  guildId: string,
  userId: string,
  asOf: Date,
): Promise<WrappedMemberSnapshot> {
  const window = windowFor(asOf);
  const ctx = await loadGuildContext(client, guildId);
  const person = (await resolvePeople(client, guildId, [userId])).get(userId) ?? { userId, displayName: null, avatarUrl: null };
  const base = { guildId, window, timezone: ctx.timezone };

  // Sous le plancher, le serveur a l'écran « rendez-vous l'an prochain » pour tous ses membres.
  const activity = await loadServerActivity(guildId, window);
  if (isSmallServer(activity.activeMembers, activity.messages)) {
    return {
      meta: buildMeta({ kind: 'member', userId, route: 'small', ...base }),
      guild: ctx.info,
      subject: person,
      archetype: { id: 'habitue', evidence: {} },
      small: { activeMembers: activity.activeMembers, messages: activity.messages, minActiveMembers: 30, minMessages: 5000 },
      slides: [],
      dropped: [],
    };
  }

  const where = { guildId, userId, dateKey: { gte: window.from, lte: window.to } };
  const since: Record<string, string> = {};
  const lag = sinceFor(ctx, window);

  const [days, hourlyRows, channels, items, outgoing, incoming, profile] = await Promise.all([
    prismaRead.memberDailyStat.findMany({ where, select: { dateKey: true, messagesCount: true, voiceMinutes: true, reactionsCount: true } }),
    prismaRead.memberHourlyStat.findMany({ where, select: { dateKey: true, hour: true, messagesCount: true } }),
    prismaRead.messageContentDailyStat.groupBy({
      by: ['channelId'],
      where,
      _sum: { messages: true, withMarkdown: true, mdBold: true, mdInlineCode: true, mdCodeBlock: true, mdQuote: true, mdSpoiler: true, mdHeading: true },
    }),
    prismaRead.contentItemDailyStat.groupBy({
      by: ['kind', 'key'],
      where: { ...where, userId, channelId: '', kind: { in: ['emoji_unicode', 'emoji_guild'] } },
      _sum: { count: true },
      orderBy: { _sum: { count: 'desc' } },
      take: 5,
    }),
    prismaRead.memberInteractionDailyStat.groupBy({
      by: ['targetUserId'],
      where: { guildId, userId, dateKey: where.dateKey },
      _sum: { replies: true, mentions: true },
    }),
    prismaRead.memberInteractionDailyStat.groupBy({
      by: ['userId'],
      where: { guildId, targetUserId: userId, dateKey: where.dateKey },
      _sum: { replies: true, mentions: true },
    }),
    prismaRead.memberProfile.findUnique({ where: { guildId_userId: { guildId, userId } }, select: { guildJoinedAt: true } }),
  ]);

  const messages = days.reduce((sum, row) => sum + row.messagesCount, 0);
  const voiceMinutes = days.reduce((sum, row) => sum + row.voiceMinutes, 0);
  const reactionsGiven = days.reduce((sum, row) => sum + row.reactionsCount, 0);
  const voiceHours = Math.round(voiceMinutes / 6) / 10;
  const streak = computeStreak(days.filter((row) => row.messagesCount > 0 || row.voiceMinutes > 0).map((row) => row.dateKey), window.year);

  // --- heures et jours (fuseau du serveur)
  const zoner = new BucketZoner(ctx.timezone);
  const hourly = new Array<number>(24).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  for (const row of hourlyRows) {
    const bucket = zoner.fromKeyHour(row.dateKey, row.hour);
    hourly[bucket.hour]! += row.messagesCount;
    weekdays[(bucket.weekday + 6) % 7]! += row.messagesCount; // lundi = 0
  }
  const hourlyTotal = hourly.reduce((sum, value) => sum + value, 0);
  if (hourlyTotal > 0 && lag) since.hourly = lag;

  // --- salons
  const channelTotals = channels
    .map((row) => ({ channelId: row.channelId, messages: row._sum.messages ?? 0, name: channelName(ctx.guild, row.channelId) }))
    .filter((row): row is { channelId: string; messages: number; name: string } => row.messages > 0 && row.name !== null)
    .sort((a, b) => b.messages - a.messages);
  const channelMessages = channels.reduce((sum, row) => sum + (row._sum.messages ?? 0), 0);
  const topChannel = channelTotals[0];
  const sum = (key: 'withMarkdown' | 'mdBold' | 'mdInlineCode' | 'mdCodeBlock' | 'mdQuote' | 'mdSpoiler' | 'mdHeading') =>
    channels.reduce((total, row) => total + (row._sum[key] ?? 0), 0);

  // --- complices (membres partis ou anonymes écartés)
  const partners = new Map<string, { exchanges: number }>();
  let mentionsGiven = 0;
  let mentionsReceived = 0;
  const add = (id: string, n: number) => partners.set(id, { exchanges: (partners.get(id)?.exchanges ?? 0) + n });
  for (const row of outgoing) {
    if (row.targetUserId === userId) continue;
    mentionsGiven += row._sum.mentions ?? 0;
    add(row.targetUserId, (row._sum.replies ?? 0) + (row._sum.mentions ?? 0));
  }
  for (const row of incoming) {
    if (row.userId === userId) continue;
    mentionsReceived += row._sum.mentions ?? 0;
    add(row.userId, (row._sum.replies ?? 0) + (row._sum.mentions ?? 0));
  }
  const ranked = [...partners.entries()].sort((a, b) => b[1].exchanges - a[1].exchanges);
  const totalExchanges = ranked.reduce((sumValue, [, value]) => sumValue + value.exchanges, 0);
  const candidates = ranked.slice(0, 8);
  const people = await resolvePeople(client, guildId, candidates.map(([id]) => id));
  const accomplices = candidates
    .map(([id, value]) => ({ ...(people.get(id) as NonNullable<ReturnType<typeof people.get>>), exchanges: value.exchanges }))
    .filter((entry) => entry.displayName !== null && entry.exchanges >= 20)
    .slice(0, 3);

  // --- classements
  const [messageRank, voiceRank] = await Promise.all([
    rankIn(guildId, window, 'messagesCount', messages),
    voiceMinutes > 0 ? rankIn(guildId, window, 'voiceMinutes', voiceMinutes) : Promise.resolve({ total: 0, ahead: 0 }),
  ]);
  const rank = messageRank.ahead + 1;

  // --- progression, rôles, évènements, RPG, staff (chacun conditionné par son module)
  const progression = await loadProgression(ctx, window, userId, lag, since);
  const roles = await loadRoles(client, ctx, window, userId, lag, since);
  const eg = await loadEventsGiveaways(ctx, window, userId);
  const rpg = ctx.modules.economy ? await loadRpg(guildId, window, userId) : null;
  const staff = await loadStaffPart(guildId, window, userId, ctx);

  const archetype = pickArchetype({
    messages,
    voiceHours,
    hourly: hourlyTotal > 0 ? hourly : [],
    voiceTopPercent: voiceRank.total > 0 && voiceMinutes > 0 ? topPercent(voiceRank.ahead + 1, voiceRank.total) : null,
    longestStreakDays: streak.longestDays,
    activeDays: streak.activeDays,
    distinctPartners: partners.size,
    topPartnerShare: totalExchanges > 0 ? (ranked[0]?.[1].exchanges ?? 0) / totalExchanges : 1,
    reactionsGiven,
    channelsActive: channelTotals.length,
    channelsTotal: textChannelCount(ctx.guild),
    topChannelShare: channelMessages > 0 && topChannel ? topChannel.messages / channelMessages : 0,
    rpg: { enabled: !!rpg, battles: rpg?.battles ?? 0, topPercent: rpg?.topPercent ?? null },
    giveaways: { entered: eg.giveawaysEntered, ofYear: eg.giveawaysOfYear },
  } satisfies ArchetypeInput);

  // --- emojis
  const emojiTop = items.map((row) => ({
    emoji: row.key,
    count: row._sum.count ?? 0,
    custom: row.kind === 'emoji_guild',
  })).filter((row) => row.count > 0);
  let reactionsReceived: number | null = null;
  const gains = await prismaRead.memberGainDailyStat.aggregate({ where, _sum: { reactionsReceived: true } });
  if (ctx.collectSince) {
    reactionsReceived = gains._sum.reactionsReceived ?? 0;
    if (lag) since.reactionsReceived = lag;
  }

  // --- slides, dans l'ordre du récit
  const candidatesSlides: MemberSlide[] = [slide('intro', { joinedAt: profile?.guildJoinedAt?.toISOString() ?? null })];
  if (messages >= 300 || voiceHours >= 20) {
    candidatesSlides.push(slide('messages', { total: messages, rank, ofMembers: messageRank.total, topPercent: topPercent(rank, messageRank.total) }));
  }
  if (voiceHours >= 5) candidatesSlides.push(slide('voice', { hours: Math.round(voiceHours), topChannel: null }));
  if (streak.longestDays >= 7) {
    candidatesSlides.push(slide('streak', { longestDays: streak.longestDays, from: streak.from, to: streak.to, activeDays: streak.activeDays, calendar: streak.calendar }));
  }
  if (messages >= 100 && hourlyTotal >= 100) {
    const peakHour = hourly.indexOf(Math.max(...hourly));
    const strongest = weekdays.indexOf(Math.max(...weekdays));
    candidatesSlides.push(slide('peak', {
      hourly, peakHour, nightPercent: nightPercent(hourly), strongestWeekday: strongest,
      weekdayPercent: percentOf(weekdays[strongest]!, hourlyTotal), weekdays,
    }));
  }
  if (channelTotals.length >= 3 && topChannel) {
    // Le quiz ne doit pas toujours placer la bonne réponse en premier : rotation stable selon le membre.
    const options = channelTotals.slice(0, 3).map(({ channelId, name, messages: count }) => ({ channelId, name, messages: count }));
    const shift = Number(BigInt(userId) % 3n);
    const rotated = options.map((_, i) => options[(i + shift) % 3]!);
    candidatesSlides.push(slide('favoriteChannel', {
      options: rotated,
      top: { ...options[0]!, percent: percentOf(topChannel.messages, channelMessages) },
    }));
  }
  const markdownMessages = sum('withMarkdown');
  if (channelMessages > 0 && percentOf(markdownMessages, channelMessages) >= 5) {
    candidatesSlides.push(slide('markdown', {
      percent: percentOf(markdownMessages, channelMessages),
      breakdown: { bold: sum('mdBold'), code: sum('mdInlineCode') + sum('mdCodeBlock'), quote: sum('mdQuote'), spoiler: sum('mdSpoiler'), heading: sum('mdHeading') },
    }));
  }
  const emojiCount = emojiTop.reduce((total, row) => total + row.count, 0) + reactionsGiven;
  if (emojiCount >= 50) {
    candidatesSlides.push(slide('emojis', {
      signature: emojiTop[0] ?? null, top: emojiTop, reactionsGiven, reactionsReceived,
    }));
  }
  if (accomplices.length >= 3) {
    candidatesSlides.push(slide('accomplices', { top: accomplices, mentionsGiven, mentionsReceived }));
  }
  if (progression) candidatesSlides.push(slide('levels', progression));
  if (roles) candidatesSlides.push(slide('roles', roles));
  if (eg.events + eg.giveawaysEntered > 0) {
    candidatesSlides.push(slide('eventsGiveaways', { events: eg.events, giveawaysEntered: eg.giveawaysEntered, giveawaysWon: eg.giveawaysWon, giveawaysOfYear: eg.giveawaysOfYear }));
  }
  if (rpg && rpg.battles + rpg.dungeons + rpg.fish >= 10) {
    candidatesSlides.push(slide('rpg', { level: rpg.level, battles: rpg.battles, dungeons: rpg.dungeons, fish: rpg.fish }));
  }
  if (staff) candidatesSlides.push(slide('staff', staff));
  candidatesSlides.push(slide('personality', { archetype }));
  candidatesSlides.push(slide('end', {}));

  const { kept, dropped } = selectSlides(candidatesSlides);
  return {
    meta: buildMeta({ kind: 'member', userId, since, ...base }),
    guild: ctx.info,
    subject: person,
    archetype,
    small: null,
    slides: kept,
    dropped: dropped.map((entry) => entry.id),
  };
}

async function loadProgression(ctx: GuildContext, window: WrappedWindow, userId: string, lag: string | null, since: Record<string, string>) {
  if (!ctx.modules.leveling && !ctx.modules.economy) return null;
  const guildId = ctx.guild.id;
  const [level, gains] = await Promise.all([
    prismaRead.memberLevel.findUnique({ where: { guildId_userId: { guildId, userId } }, select: { xp: true, level: true } }),
    prismaRead.memberGainDailyStat.aggregate({
      where: { guildId, userId, dateKey: { gte: window.from, lte: window.to } },
      _sum: { xpGained: true, coinsGained: true },
    }),
  ]);
  const xpGained = gains._sum.xpGained ?? 0;
  const coinsGained = gains._sum.coinsGained ?? 0;
  if (!level || xpGained + coinsGained <= 0) return null;
  const { getGuildLevelCurve, getLevelFromXp } = await import('../progression/levelingService.js');
  const curve = await getGuildLevelCurve(guildId);
  // XP de départ = XP actuel moins les gains collectés ; la photo de référence couvre l'XP d'avant la collecte.
  const baseline = await prismaRead.wrappedBaseline.findUnique({ where: { guildId_userId: { guildId, userId } }, select: { xp: true } });
  const startXp = baseline?.xp ?? Math.max(0, level.xp - xpGained);
  if (lag) { since.levels = lag; since.coins = lag; }
  return { fromLevel: getLevelFromXp(startXp, curve), toLevel: level.level, xpGained, coinsGained };
}

async function loadRoles(client: Client, ctx: GuildContext, window: WrappedWindow, userId: string, lag: string | null, since: Record<string, string>) {
  const guildId = ctx.guild.id;
  const member = ctx.guild.members.cache.get(userId) ?? await ctx.guild.members.fetch(userId).catch(() => null);
  if (!member) return null;
  const held = member.roles.cache.filter((role) => role.id !== guildId);
  const rows = await prismaRead.memberRoleGain.groupBy({
    by: ['roleId'],
    where: { guildId, userId, dateKey: { gte: window.from, lte: window.to } },
    _min: { dateKey: true },
  });
  const gained = rows
    .map((row) => ({ role: held.get(row.roleId), date: row._min.dateKey ?? '' }))
    .filter((row): row is { role: NonNullable<typeof row.role>; date: string } => !!row.role && !!row.date)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-6)
    .map(({ role, date }) => ({ roleId: role.id, name: role.name, color: role.hexColor, date }));
  void client;
  if (!gained.length) return null;
  if (lag) since.roles = lag;
  return { total: held.size, gained };
}

async function loadEventsGiveaways(ctx: GuildContext, window: WrappedWindow, userId: string) {
  const guildId = ctx.guild.id;
  const range = { gte: new Date(`${window.from}T00:00:00Z`), lte: new Date(`${window.to}T23:59:59Z`) };
  const [events, entered, won, ofYear] = await Promise.all([
    ctx.modules.events ? prismaRead.eventParticipant.count({ where: { guildId, userId, createdAt: range } }) : 0,
    ctx.modules.giveaways ? prismaRead.giveaway.count({ where: { guildId, endsAt: range, participants: { has: userId } } }) : 0,
    ctx.modules.giveaways ? prismaRead.giveaway.count({ where: { guildId, endsAt: range, winners: { has: userId } } }) : 0,
    ctx.modules.giveaways ? prismaRead.giveaway.count({ where: { guildId, endsAt: range } }) : 0,
  ]);
  return { events, giveawaysEntered: entered, giveawaysWon: won, giveawaysOfYear: ofYear };
}

async function loadRpg(guildId: string, window: WrappedWindow, userId: string) {
  const range = { gte: new Date(`${window.from}T00:00:00Z`), lte: new Date(`${window.to}T23:59:59Z`) };
  const profile = await prismaRead.rpgProfile.findUnique({ where: { guildId_userId: { guildId, userId } }, select: { level: true } });
  if (!profile) return null;
  const [battles, dungeons, fish, ahead, total] = await Promise.all([
    prismaRead.rpgBattle.count({ where: { guildId, userId, createdAt: range } }),
    prismaRead.rpgDungeonRun.count({ where: { guildId, userId, status: 'COMPLETED', startedAt: range } }),
    prismaRead.rpgFishCatch.count({ where: { guildId, userId, createdAt: range } }),
    prismaRead.rpgProfile.count({ where: { guildId, level: { gt: profile.level } } }),
    prismaRead.rpgProfile.count({ where: { guildId } }),
  ]);
  return { level: profile.level, battles, dungeons, fish, topPercent: total > 0 ? topPercent(ahead + 1, total) : null };
}

/** Partie staff du Wrapped membre : visible par le membre seul (retirée de la lecture publique). */
async function loadStaffPart(guildId: string, window: WrappedWindow, userId: string, ctx: GuildContext) {
  const { staffOnly } = await import('../staff/staffScope.js');
  const range = { gte: new Date(`${window.from}T00:00:00Z`), lte: new Date(`${window.to}T23:59:59Z`) };
  const member = await prismaRead.staffMember.findFirst({ where: { guildId, userId, ...(await staffOnly(guildId)) }, select: { id: true } });
  const changes = await prismaRead.staffGradeChange.findMany({
    where: { guildId, userId, dateKey: { gte: window.from, lte: window.to }, fromGrade: { not: null }, toGrade: { not: null } },
    select: { dateKey: true, toGrade: true },
    orderBy: { dateKey: 'asc' },
  });
  if (!member && !changes.length) return null;
  const tickets = ctx.modules.tickets
    ? await prismaRead.ticket.count({ where: { guildId, createdAt: range, OR: [{ claimedById: userId }, { closedById: userId }, { firstResponderId: userId }] } })
    : 0;
  const absences = member && ctx.modules.absences
    ? await prismaRead.staffAbsence.findMany({
      where: { guildId, staffUserId: member.id, isVoid: false, status: { in: ['APPROVED', 'ENDED'] }, startDate: range },
      select: { startDate: true, endDate: true },
    })
    : [];
  const days = absences.reduce((total, row) => total + Math.max(1, Math.ceil(((row.endDate ?? row.startDate).getTime() - row.startDate.getTime()) / 86_400_000)), 0);
  return {
    ticketsHandled: tickets,
    promotions: changes.map((row) => ({ date: row.dateKey, toGrade: row.toGrade ?? '' })),
    absences: { count: absences.length, days },
  };
}
