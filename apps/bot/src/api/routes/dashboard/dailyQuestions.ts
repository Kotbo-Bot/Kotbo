/**
 * Routes dashboard des questions du jour (module Événements & quiz).
 *
 * - GET    /daily-questions                          séries et leurs questions
 * - POST   /daily-questions                          nouvelle série
 * - PATCH  /daily-questions/:seriesId                réglages d'une série
 * - DELETE /daily-questions/:seriesId                série, questions et réponses
 * - POST   /daily-questions/:seriesId/questions      question ajoutée à la file
 * - POST   /daily-questions/items/:questionId/approve  proposition d'un membre acceptée
 * - DELETE /daily-questions/items/:questionId        question retirée ou refusée
 *
 * Les droits d'écriture sont ceux de la fonctionnalité Événements, tenus par la garde.
 */
import { Hono, type Context } from 'hono';
import { ChannelType, type Client } from 'discord.js';
import prisma from '../../../utils/db.js';
import { getGuildName, pushAudit } from '../../shared.js';
import { parseQuestion, type QuestionError } from '../../../services/features/dailyQuestionRules.js';
import { getMemberIdentities } from '../../../services/moderation/memberIdentityService.js';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';

const MAX_SERIES = 10;
const MAX_QUEUED = 100;
const SHOWN_REVEALED = 10;

const INTEGERS = {
  intervalHours: [1, 720],
  revealAfterHours: [1, 720],
  rewardCoins: [0, 100_000],
  rewardXp: [0, 100_000],
  rewardClanPoints: [0, 100_000],
} as const;

const QUESTION_ERRORS: Record<QuestionError, string> = {
  prompt: 'La question est vide ou trop longue',
  choices: 'Il faut 2 à 5 choix de 80 caractères au plus, ou aucun',
  answer: 'La bonne réponse doit être un des choix',
};

type SeriesData = {
  name?: string;
  channelId?: string;
  enabled?: boolean;
  allowMemberSubmissions?: boolean;
  nextRunAt?: Date;
} & { -readonly [K in keyof typeof INTEGERS]?: number };

/** Champs reconnus d'un corps de série, ou le motif du refus. */
export function parseSeriesPatch(body: unknown, textChannelIds: ReadonlySet<string>): { data: SeriesData } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Payload invalide' };
  const input = body as Record<string, unknown>;
  const data: SeriesData = {};

  if (input.name !== undefined) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 80) return { error: 'Le nom de la série est vide ou trop long' };
    data.name = name;
  }
  if (input.channelId !== undefined) {
    if (typeof input.channelId !== 'string' || !textChannelIds.has(input.channelId)) {
      return { error: 'Salon textuel introuvable sur ce serveur' };
    }
    data.channelId = input.channelId;
  }
  for (const key of ['enabled', 'allowMemberSubmissions'] as const) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'boolean') return { error: 'Payload invalide' };
    data[key] = input[key];
  }
  for (const [key, [min, max]] of Object.entries(INTEGERS) as Array<[keyof typeof INTEGERS, readonly [number, number]]>) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
      return { error: 'Une durée ou une récompense est hors limites' };
    }
    data[key] = value;
  }
  if (input.nextRunAt !== undefined) {
    const date = new Date(typeof input.nextRunAt === 'string' ? input.nextRunAt : Number.NaN);
    if (Number.isNaN(date.getTime())) return { error: 'Date de publication invalide' };
    data.nextRunAt = date;
  }
  return { data };
}

export function createDailyQuestionsRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/daily-questions';
  const gate = guildRoute(client);

  const textChannels = (guildId: string) => new Set(
    client.guilds.cache.get(guildId)?.channels.cache
      .filter((channel) => channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement)
      .map((channel) => channel.id) ?? [],
  );

  const audit = (c: Context, action: string, details: string) => {
    const guildId = c.req.param('guildId')!;
    return pushAudit(guildId, {
      user: `${c.var.dashboardUser.username} (${c.var.dashboardUser.userId})`,
      action,
      context: getGuildName(client, guildId),
      module: 'Questions du jour',
      eventType: 'Manuel',
      channelId: null,
      details,
    });
  };

  router.get(base, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const series = await prisma.dailyQuestionSeries.findMany({
        where: { guildId },
        orderBy: { createdAt: 'asc' },
        include: {
          questions: {
            where: { status: { not: 'REVEALED' } },
            orderBy: { createdAt: 'asc' },
            include: { _count: { select: { responses: true } } },
          },
        },
      });
      const revealed = await Promise.all(series.map((item) => prisma.dailyQuestion.findMany({
        where: { seriesId: item.id, status: 'REVEALED' },
        orderBy: { publishedAt: 'desc' },
        take: SHOWN_REVEALED,
        include: { _count: { select: { responses: true } } },
      })));
      const authorIds = [...new Set([...series.flatMap((s) => s.questions), ...revealed.flat()].map((q) => q.authorId))];
      const identities = await getMemberIdentities(client, guildId, authorIds);

      return send(c, {
        series: series.map((item, i) => ({
          ...item,
          questions: [...item.questions, ...revealed[i]!].map(({ _count, ...question }) => ({
            ...question,
            authorName: identities.get(question.authorId)?.displayName ?? null,
            responseCount: _count.responses,
          })),
        })),
      });
    } catch (err) {
      return fail(c, err, 'Erreur de récupération des questions du jour', 'DailyQuestionsAPI');
    }
  });

  router.post(base, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const parsed = parseSeriesPatch(await readBody<unknown>(c), textChannels(guildId));
      if ('error' in parsed) return send(c, { error: parsed.error }, 400);
      const { name, channelId } = parsed.data;
      if (!name || !channelId) return send(c, { error: 'Le nom et le salon sont obligatoires' }, 400);
      if (await prisma.dailyQuestionSeries.count({ where: { guildId } }) >= MAX_SERIES) {
        return send(c, { error: 'Nombre maximal de séries atteint' }, 400);
      }
      const created = await prisma.dailyQuestionSeries.create({
        data: { ...parsed.data, name, channelId, guildId, nextRunAt: parsed.data.nextRunAt ?? new Date() },
      });
      await audit(c, 'Série de questions créée', name);
      return send(c, { id: created.id }, 201);
    } catch (err) {
      return fail(c, err, 'Erreur lors de la création de la série', 'DailyQuestionsAPI');
    }
  });

  router.patch(`${base}/:seriesId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const id = c.req.param('seriesId')!;
    try {
      const parsed = parseSeriesPatch(await readBody<unknown>(c), textChannels(guildId));
      if ('error' in parsed) return send(c, { error: parsed.error }, 400);
      const { count } = await prisma.dailyQuestionSeries.updateMany({ where: { id, guildId }, data: parsed.data });
      if (!count) return send(c, { error: 'Série introuvable' }, 404);
      await audit(c, 'Série de questions modifiée', parsed.data.name ?? id);
      return send(c, { id });
    } catch (err) {
      return fail(c, err, 'Erreur lors de la mise à jour de la série', 'DailyQuestionsAPI');
    }
  });

  router.delete(`${base}/:seriesId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const id = c.req.param('seriesId')!;
    try {
      const { count } = await prisma.dailyQuestionSeries.deleteMany({ where: { id, guildId } });
      if (!count) return send(c, { error: 'Série introuvable' }, 404);
      await audit(c, 'Série de questions supprimée', id);
      return send(c, null, 204);
    } catch (err) {
      return fail(c, err, 'Erreur lors de la suppression de la série', 'DailyQuestionsAPI');
    }
  });

  router.post(`${base}/:seriesId/questions`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const seriesId = c.req.param('seriesId')!;
    try {
      const body = (await readBody<{ prompt?: unknown; choices?: unknown; answers?: unknown }>(c)) ?? {};
      const parsed = parseQuestion(body.prompt, body.choices, body.answers);
      if ('error' in parsed) return send(c, { error: QUESTION_ERRORS[parsed.error] }, 400);
      if (!await prisma.dailyQuestionSeries.findFirst({ where: { id: seriesId, guildId }, select: { id: true } })) {
        return send(c, { error: 'Série introuvable' }, 404);
      }
      if (await prisma.dailyQuestion.count({ where: { seriesId, status: 'QUEUED' } }) >= MAX_QUEUED) {
        return send(c, { error: 'La file de cette série est pleine' }, 400);
      }
      const created = await prisma.dailyQuestion.create({
        data: { ...parsed, seriesId, authorId: c.var.dashboardUser.userId },
      });
      await audit(c, 'Question du jour ajoutée', parsed.prompt.slice(0, 200));
      return send(c, { id: created.id }, 201);
    } catch (err) {
      return fail(c, err, "Erreur lors de l'ajout de la question", 'DailyQuestionsAPI');
    }
  });

  router.post(`${base}/items/:questionId/approve`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const id = c.req.param('questionId')!;
    try {
      const { count } = await prisma.dailyQuestion.updateMany({
        where: { id, status: 'PENDING', series: { guildId } },
        data: { status: 'QUEUED' },
      });
      if (!count) return send(c, { error: 'Question introuvable' }, 404);
      await audit(c, 'Question proposée acceptée', id);
      return send(c, { id });
    } catch (err) {
      return fail(c, err, 'Erreur lors de la validation de la question', 'DailyQuestionsAPI');
    }
  });

  router.delete(`${base}/items/:questionId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const id = c.req.param('questionId')!;
    try {
      const { count } = await prisma.dailyQuestion.deleteMany({ where: { id, series: { guildId } } });
      if (!count) return send(c, { error: 'Question introuvable' }, 404);
      await audit(c, 'Question du jour retirée', id);
      return send(c, null, 204);
    } catch (err) {
      return fail(c, err, 'Erreur lors de la suppression de la question', 'DailyQuestionsAPI');
    }
  });

  return router;
}
