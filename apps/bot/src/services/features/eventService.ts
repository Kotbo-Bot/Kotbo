import {
  type RepliableInteraction,
  ActionRowBuilder,
  GuildMember,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  type Client,
  type TextChannel,
  type ButtonInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { getDashboardOrigin } from '../../api/shared/core.js';
import { logger } from '../../utils/logger.js';
import { COLORS, truncate } from '../../utils/embeds.js';
import { resolveEmojiShortcodes } from '../../utils/emojis.js';
import { resolveTextMentions } from '../../utils/mentions.js';

import { fetchGuildChannel } from '../../utils/panelMessage.js';
import { customEventBlocker, isSeasonalEventType, normalizeAdventConfig, normalizeEggHuntConfig, readCustomEventSettings } from '@kotbo/shared';
import type { Prisma } from '@prisma/client';
import { deliverOnce } from '../../utils/deliverOnce.js';
import { replyRegistrationOutcome } from './customEventRegistration.js';
import { mergeEventConfig } from './customEventUpdate.js';
import { closeOpenEggs, finishSeasonalEvent, publishSeasonalEvent } from './seasonalEventService.js';
export type EventQuizConfig = {
  themeColor?: string;
};

export async function getEvents(guildId: string) {
  return prisma.event.findMany({
    where: { guildId },
    orderBy: { createdAt: 'desc' },
    include: {
      _count: {
        select: {
          questions: true,
          ctfChallenges: true,
          participants: true,
          registrations: true,
        },
      },
    },
  });
}

export async function getEvent(eventId: string) {
  return prisma.event.findUnique({
    where: { id: eventId },
    include: {
      questions: {
        orderBy: { sortOrder: 'asc' },
      },
      ctfChallenges: {
        orderBy: { sortOrder: 'asc' },
      },
      participants: {
        orderBy: [
          { score: 'desc' },
          { lastSolveAt: 'asc' },
        ],
        include: {
          profile: true,
        },
      },
      registrations: {
        orderBy: { createdAt: 'asc' },
      },
      customForm: true,
    },
  });
}

export async function createEvent(guildId: string, data: { title: string; description?: string; type: 'QUIZ' | 'CTF' | 'ADVENT' | 'EGG_HUNT'; channelId?: string; config?: unknown }) {
  // Un saisonnier naît avec ses réglages par défaut (décembre, ou Pâques qui vient).
  const config = data.type === 'ADVENT' ? normalizeAdventConfig(data.config)
    : data.type === 'EGG_HUNT' ? normalizeEggHuntConfig(data.config)
      : undefined;
  return prisma.event.create({
    data: {
      guildId,
      title: data.title,
      description: data.description,
      type: data.type,
      channelId: data.channelId,
      config: config as Prisma.InputJsonValue | undefined,
    },
  });
}

export async function publishEvent(client: Client, eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { questions: true, ctfChallenges: true },
  });

  if (!event) throw new Error('Événement introuvable');

  if (event.type === 'CUSTOM' || event.type === 'TOURNAMENT') {
    return publishCustomEventAnnouncement(client, eventId);
  }
  if (isSeasonalEventType(event.type)) return publishSeasonalEvent(client, eventId);

  if (!event.channelId) throw new Error('Salon introuvable');

  const channel = (await fetchGuildChannel(client, event.guildId, event.channelId)) as TextChannel | null;
  if (!channel) throw new Error('Salon Discord introuvable');

  if (event.type === 'CTF') {
    const embed = new EmbedBuilder()
      .setTitle(resolveEmojiShortcodes(`🚩 Capture The Flag : ${event.title}`))
      .setDescription(resolveEmojiShortcodes(resolveTextMentions(channel.guild, event.description) || 'Le CTF a commencé ! Trouvez les flags et soumettez-les.'))
      .setColor(COLORS.info)
      .setTimestamp();

    const submitBtn = new ButtonBuilder()
      .setCustomId(`event-ctf-submit-flag-btn:${event.id}`)
      .setLabel('🚩 Soumettre un Flag')
      .setStyle(ButtonStyle.Primary);

    const progressBtn = new ButtonBuilder()
      .setCustomId(`event-ctf-progress-btn:${event.id}`)
      .setLabel('🎯 Ma Progression')
      .setStyle(ButtonStyle.Secondary);

    const lbBtn = new ButtonBuilder()
      .setCustomId(`event-ctf-leaderboard-btn:${event.id}`)
      .setLabel('📊 Classement')
      .setStyle(ButtonStyle.Success);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(submitBtn, progressBtn, lbBtn);
    const message = await channel.send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } });

    return prisma.event.update({
      where: { id: eventId },
      data: {
        status: 'ONGOING',
        messageId: message.id,
      },
    });
  }

  const embed = new EmbedBuilder()
    .setTitle(resolveEmojiShortcodes(`🎉 Événement : ${event.title}`))
    .setDescription(resolveEmojiShortcodes(resolveTextMentions(channel.guild, event.description) || 'Un nouvel événement commence ! Préparez-vous.'))
    .setColor(COLORS.info)
    .addFields({ name: 'Statut', value: '⌛ En attente du lancement...', inline: true })
    .setTimestamp();

  const message = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });

  return prisma.event.update({
    where: { id: eventId },
    data: {
      status: 'PUBLISHED',
      messageId: message.id,
    },
  });
}

type QuizQuestionRow = {
  id: string;
  text: string;
  options: unknown;
  correctOptionIndex: number;
  imageUrl: string | null;
};

const QUIZ_DISCORD_TIMEOUT_MS = 15_000;

/** Page web du quiz sur le dashboard : on y joue, et `/presentation` sert à projeter. */
export function quizWebUrl(guildId: string, eventId: string) {
  return `${getDashboardOrigin()}/${guildId}/quiz/${eventId}`;
}

/**
 * Affiche `question` sur le message du quiz, avec la réponse de `answered` si elle existe.
 * Les appelants n'écrivent en base qu'après : si Discord échoue ou traîne, le quiz
 * n'avance pas, et un nouveau clic ne saute plus de question.
 */
async function showQuizQuestion(
  client: Client,
  event: { id: string; guildId: string; channelId: string; messageId: string; questions: QuizQuestionRow[] },
  question: QuizQuestionRow,
  answered: QuizQuestionRow | undefined,
) {
  const render = async () => {
    const channel = (await client.channels.fetch(event.channelId).catch(() => null)) as TextChannel | null;
    if (!channel) throw new UserFacingError('Salon Discord du quiz introuvable.');
    const message = await channel.messages.fetch(event.messageId).catch(() => null);
    if (!message) throw new UserFacingError('Message du quiz introuvable sur Discord.');

    const index = event.questions.findIndex((q) => q.id === question.id) + 1;
    const embed = new EmbedBuilder()
      .setTitle(truncate(`❓ Question ${index}/${event.questions.length} : ${question.text}`, 256))
      .setDescription('Choisissez la bonne réponse ci-dessous !')
      .setColor(COLORS.info)
      .setTimestamp();

    if (answered) {
      const answer = (answered.options as string[])[answered.correctOptionIndex];
      embed.addFields({
        name: '✅ Dernière réponse',
        value: truncate(`La bonne réponse à la question précédente était : **${answer}**`, 1024),
      });
    }
    if (question.imageUrl) embed.setImage(question.imageUrl);

    const options = question.options as string[];
    const row = options.length <= 5
      ? new ActionRowBuilder<ButtonBuilder>().addComponents(
        options.map((opt, idx) => new ButtonBuilder()
          .setCustomId(`event-quiz-answer:${question.id}:${idx}`)
          .setLabel(truncate(opt, 80))
          .setStyle(ButtonStyle.Primary)),
      )
      : new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`event-quiz-select:${question.id}`)
          .setPlaceholder('Choisissez votre réponse...')
          .addOptions(options.map((opt, idx) => ({ label: truncate(opt, 100), value: idx.toString() }))),
      );

    const components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [row];
    const webUrl = quizWebUrl(event.guildId, event.id);
    // Discord refuse un bouton lien en http : en local, pas de bouton.
    if (webUrl.startsWith('https://')) {
      components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Jouer sur le web').setURL(webUrl),
      ));
    }

    await message.edit({ embeds: [embed], components });
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new UserFacingError('Discord ne répond pas, le quiz n\'a pas avancé. Réessaie dans quelques secondes.')),
      QUIZ_DISCORD_TIMEOUT_MS,
    );
  });
  try {
    await Promise.race([render(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function loadQuizForStep(eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { questions: { orderBy: { sortOrder: 'asc' } } },
  });
  if (!event || !event.messageId || !event.channelId) throw new UserFacingError('Événement non publié.');
  return { ...event, channelId: event.channelId, messageId: event.messageId };
}

export async function nextQuestion(client: Client, eventId: string) {
  const event = await loadQuizForStep(eventId);
  const currentQuestion = event.questions.find((q) => q.status === 'ONGOING');
  const nextQuestion = event.questions.find((q) => q.status === 'DRAFT');

  if (!nextQuestion) {
    if (currentQuestion) {
      await prisma.eventQuizQuestion.update({
        where: { id: currentQuestion.id },
        data: { status: 'COMPLETED', endTime: new Date() },
      });
    }
    return finishEvent(client, eventId);
  }

  await showQuizQuestion(client, event, nextQuestion, currentQuestion);

  const now = new Date();
  await prisma.$transaction([
    ...(currentQuestion
      ? [prisma.eventQuizQuestion.update({ where: { id: currentQuestion.id }, data: { status: 'COMPLETED', endTime: now } })]
      : []),
    prisma.eventQuizQuestion.update({ where: { id: nextQuestion.id }, data: { status: 'ONGOING', startTime: now } }),
    prisma.event.update({ where: { id: eventId }, data: { status: 'ONGOING' } }),
  ]);

  return { status: 'next_question_launched', questionId: nextQuestion.id };
}

export async function prevQuestion(client: Client, eventId: string) {
  const event = await loadQuizForStep(eventId);
  const currentQuestion = event.questions.find((q) => q.status === 'ONGOING');
  const completedQuestions = event.questions.filter((q) => q.status === 'COMPLETED');
  const prevQuestion = completedQuestions[completedQuestions.length - 1];
  if (!prevQuestion) throw new UserFacingError('Pas de question précédente.');

  const prevIndex = event.questions.findIndex((q) => q.id === prevQuestion.id);
  await showQuizQuestion(client, event, prevQuestion, event.questions[prevIndex - 1]);

  await prisma.$transaction([
    ...(currentQuestion
      ? [prisma.eventQuizQuestion.update({ where: { id: currentQuestion.id }, data: { status: 'DRAFT', startTime: null, endTime: null } })]
      : []),
    prisma.eventQuizQuestion.update({ where: { id: prevQuestion.id }, data: { status: 'ONGOING', endTime: null } }),
  ]);

  return { status: 'ongoing', questionId: prevQuestion.id };
}

export type QuizAnswerer = {
  guildId: string;
  userId: string;
  userTag: string;
  username: string;
  displayName: string;
  avatarUrl: string;
};

/**
 * Enregistre la réponse d'un membre à une question en cours, depuis Discord ou le web,
 * et recalcule son score. Une nouvelle réponse remplace la précédente.
 */
export async function recordQuizAnswer(
  question: { id: string; eventId: string; correctOptionIndex: number; startTime: Date | null },
  optionIndex: number,
  who: QuizAnswerer,
) {
  // Le profil membre doit exister pour la relation EventParticipant -> MemberProfile.
  const profile = { userTag: who.userTag, username: who.username, displayName: who.displayName, avatarUrl: who.avatarUrl };
  await prisma.memberProfile.upsert({
    where: { guildId_userId: { guildId: who.guildId, userId: who.userId } },
    create: { guildId: who.guildId, userId: who.userId, ...profile },
    update: profile,
  });

  const participant = await prisma.eventParticipant.upsert({
    where: { eventId_userId: { eventId: question.eventId, userId: who.userId } },
    create: { eventId: question.eventId, userId: who.userId, guildId: who.guildId, userTag: who.userTag, username: who.username },
    update: { userTag: who.userTag, username: who.username },
  });

  const isCorrect = optionIndex === question.correctOptionIndex;
  const responseTimeMs = question.startTime ? Date.now() - question.startTime.getTime() : null;
  await prisma.eventQuizResponse.upsert({
    where: { questionId_participantId: { questionId: question.id, participantId: participant.id } },
    create: { questionId: question.id, participantId: participant.id, optionIndex, isCorrect, responseTimeMs },
    update: { optionIndex, isCorrect, responseTimeMs },
  });

  const score = await prisma.eventQuizResponse.count({ where: { participantId: participant.id, isCorrect: true } });
  await prisma.eventParticipant.update({ where: { id: participant.id }, data: { score } });
}

const PUBLIC_QUIZ_LEADERBOARD_SIZE = 10;

/**
 * État d'un quiz pour la page web publique. La bonne réponse de la question en
 * cours n'en sort jamais : seule celle de la question précédente est révélée,
 * comme sur le message Discord.
 */
export async function getPublicQuizState(eventId: string, viewerId: string | null) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { questions: { orderBy: { sortOrder: 'asc' } } },
  });
  if (!event) return null;

  const currentIndex = event.questions.findIndex((q) => q.status === 'ONGOING');
  const current = currentIndex >= 0 ? event.questions[currentIndex] : null;
  const answeredCount = event.questions.filter((q) => q.status === 'COMPLETED').length;
  const previous = current ? event.questions[currentIndex - 1] : event.questions.filter((q) => q.status === 'COMPLETED').at(-1);

  const [leaders, myAnswer] = await Promise.all([
    prisma.eventParticipant.findMany({
      where: { eventId },
      orderBy: [{ score: 'desc' }, { createdAt: 'asc' }],
      take: PUBLIC_QUIZ_LEADERBOARD_SIZE,
      select: { userId: true, username: true, score: true },
    }),
    current && viewerId
      ? prisma.eventQuizResponse.findFirst({
        where: { questionId: current.id, participant: { eventId, userId: viewerId } },
        select: { optionIndex: true },
      })
      : null,
  ]);

  return {
    event: { id: event.id, title: event.title, description: event.description, status: event.status },
    totalQuestions: event.questions.length,
    answeredCount,
    current: current
      ? {
        id: current.id,
        number: currentIndex + 1,
        text: current.text,
        options: current.options as string[],
        imageUrl: current.imageUrl,
        startedAt: current.startTime?.toISOString() ?? null,
        myAnswer: myAnswer?.optionIndex ?? null,
      }
      : null,
    previous: previous
      ? { text: previous.text, answer: (previous.options as string[])[previous.correctOptionIndex] ?? null }
      : null,
    leaderboard: leaders.map((p) => ({ userId: p.userId, name: p.username, score: p.score })),
  };
}

export async function handleQuizInteraction(
  interaction: ButtonInteraction | StringSelectMenuInteraction,
  questionId: string,
  optionIndex: number,
) {
  const question = await prisma.eventQuizQuestion.findUnique({
    where: { id: questionId },
    include: { event: true },
  });

  if (!question || question.status !== 'ONGOING') {
    return interaction.reply({ content: 'Cette question est terminée ou invalide.', ephemeral: true });
  }

  await recordQuizAnswer(question, optionIndex, {
    guildId: interaction.guildId!,
    userId: interaction.user.id,
    userTag: interaction.user.tag,
    username: interaction.user.username,
    displayName: (interaction.member instanceof GuildMember ? interaction.member.displayName : null) ?? interaction.user.username,
    avatarUrl: interaction.user.displayAvatarURL(),
  });

  return interaction.reply({
    content: `Ta réponse a été enregistrée : **${(question.options as string[])[optionIndex]}**`,
    ephemeral: true,
  });
}

export async function getEventStats(eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: {
      questions: {
        include: {
          responses: {
            include: {
              participant: true,
            },
          },
        },
      },
    },
  });

  if (!event) return null;

  if (event.type === 'CTF') {
    const ctfChallenges = await prisma.eventCtfChallenge.findMany({
      where: { eventId },
      include: {
        solves: {
          include: {
            participant: true,
          },
        },
      },
      orderBy: { sortOrder: 'asc' },
    });
    return {
      type: 'CTF',
      challenges: ctfChallenges.map((c) => ({
        id: c.id,
        title: c.title,
        points: c.points,
        xpReward: c.xpReward,
        roleIdReward: c.roleIdReward,
        solveCount: c.solves.length,
        solves: c.solves.map((s) => ({
          userId: s.participant.userId,
          username: s.participant.username || s.participant.userTag || s.participant.userId,
          solvedAt: s.solvedAt,
        })),
      })),
    };
  }

  let currentQuestion = event.questions.find((q) => q.status === 'ONGOING');
  
  // Si la question en cours n'a pas encore de réponses, on affiche les stats de la dernière question terminée
  if (currentQuestion && currentQuestion.responses.length === 0) {
    const lastCompleted = [...event.questions]
      .reverse()
      .find(q => q.status === 'COMPLETED');
    if (lastCompleted) currentQuestion = lastCompleted;
  }

  if (!currentQuestion) {
    currentQuestion = event.questions.find(q => q.status === 'COMPLETED') || event.questions[event.questions.length - 1];
  }
  
  if (!currentQuestion) return null;

  const latestResponses = new Map<string, {
    userId: string;
    userTag: string | null;
    optionIndex: number;
    optionLabel: string;
    isCorrect: boolean;
    questionId: string;
    questionText: string;
    sortOrder: number;
  }>();

  for (const q of event.questions) {
    const qOptions = q.options as string[];
    const qSortOrder = q.sortOrder ?? 0;
    for (const r of q.responses) {
      const userId = r.participant.userId;
      const existing = latestResponses.get(userId);
      if (!existing || qSortOrder >= existing.sortOrder) {
        latestResponses.set(userId, {
          userId,
          userTag: r.participant.userTag,
          optionIndex: r.optionIndex,
          optionLabel: qOptions[r.optionIndex] || `Option ${r.optionIndex + 1}`,
          isCorrect: r.isCorrect,
          questionId: q.id,
          questionText: q.text,
          sortOrder: qSortOrder,
        });
      }
    }
  }

  const distribution: Record<number, number> = {};
  (currentQuestion.options as string[]).forEach((_, idx) => (distribution[idx] = 0));

  currentQuestion.responses.forEach((r) => {
    distribution[r.optionIndex] = (distribution[r.optionIndex] || 0) + 1;
  });

  return {
    questionId: currentQuestion.id,
    questionText: currentQuestion.text,
    distribution,
    options: currentQuestion.options as string[],
    latestResponses: Array.from(latestResponses.values()).map(({ sortOrder: _sortOrder, ...rest }) => rest),
    responses: currentQuestion.responses.map(r => ({
      userId: r.participant.userId,
      userTag: r.participant.userTag,
      optionIndex: r.optionIndex,
      responseTimeMs: r.responseTimeMs,
      isCorrect: r.isCorrect
    }))
  };
}

export async function finishEvent(client: Client, eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: {
      participants: {
        orderBy: [
          { score: 'desc' },
          { lastSolveAt: 'asc' }
        ],
      },
    },
  });

  if (isSeasonalEventType(event?.type)) return finishSeasonalEvent(client, eventId);
  if (event?.type === 'TOURNAMENT') {
    const { finishTournament } = await import('./tournament/tournamentService.js');
    return finishTournament(client, eventId);
  }
  // Un événement personnalisé n'a pas de message de jeu à clore : seul son statut change.
  if (event?.type === 'CUSTOM') {
    await prisma.event.update({ where: { id: eventId }, data: { status: 'COMPLETED' } });
    return { status: 'completed' };
  }

  if (!event || !event.messageId || !event.channelId) throw new Error('Événement introuvable');

  const channel = (await client.channels.fetch(event.channelId).catch(() => null)) as TextChannel | null;
  if (!channel) throw new Error('Salon Discord introuvable');

  const message = await channel.messages.fetch(event.messageId).catch(() => null);

  const leaderboard = event.participants
    .slice(0, 10)
    .map((p: Record<string, unknown>, i: number) => `${i + 1}. **${p.userTag || p.userId}** — ${p.score} pts`)
    .join('\n') || 'Aucun participant.';

  let description = `Bravo à tous les participants !

**Classement Final :**
${leaderboard}`;

  if (event.type === 'CTF') {
    const embed = new EmbedBuilder()
      .setTitle(resolveEmojiShortcodes(`🏆 Capture The Flag terminé : ${event.title}`))
      .setDescription(resolveEmojiShortcodes(description))
      .setColor(COLORS.success)
      .setTimestamp();

    if (message) {
      await message.edit({ embeds: [embed], components: [] });
    } else {
      await channel.send({ embeds: [embed], components: [] });
    }

    await prisma.event.update({
      where: { id: eventId },
      data: { status: 'COMPLETED' },
    });

    return { status: 'completed' };
  }
  
  const lastQuestion = await prisma.eventQuizQuestion.findFirst({
    where: { eventId },
    orderBy: { sortOrder: 'desc' },
  });

  if (lastQuestion) {
    const lastAnswer = (lastQuestion.options as string[])[lastQuestion.correctOptionIndex];
    description = `✅ La bonne réponse à la dernière question était : **${lastAnswer}**

` + description;
  }

  const embed = new EmbedBuilder()
    .setTitle(resolveEmojiShortcodes(`🏆 Événement terminé : ${event.title}`))
    .setDescription(resolveEmojiShortcodes(description))
    .setColor(COLORS.success)
    .setTimestamp();

  if (message) {
    const statsButton = new ButtonBuilder()
      .setCustomId(`event-stats:${eventId}`)
      .setLabel('📊 Stats/Analytics')
      .setStyle(ButtonStyle.Secondary);

    const detailsButton = new ButtonBuilder()
      .setCustomId(`event-result-page:${eventId}:0`)
      .setLabel('🔍 Détails')
      .setStyle(ButtonStyle.Primary);

    const DASHBOARD_URL = process.env.DASHBOARD_URL || 'http://localhost:5173';
    const dashboardLink = `${DASHBOARD_URL.replace(/\/$/, '')}/events/control/${eventId}`;
    const dashboardButton = new ButtonBuilder()
      .setLabel('Ouvrir Dashboard')
      .setStyle(ButtonStyle.Link)
      .setURL(dashboardLink);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(statsButton, detailsButton, dashboardButton);

    await message.edit({ embeds: [embed], components: [row] });
  } else {
    const statsButton = new ButtonBuilder()
      .setCustomId(`event-stats:${eventId}`)
      .setLabel('📊 Stats/Analytics')
      .setStyle(ButtonStyle.Secondary);

    const detailsButton = new ButtonBuilder()
      .setCustomId(`event-result-page:${eventId}:0`)
      .setLabel('🔍 Détails')
      .setStyle(ButtonStyle.Primary);

    const DASHBOARD_URL = process.env.DASHBOARD_URL || 'http://localhost:5173';
    const dashboardLink = `${DASHBOARD_URL.replace(/\/$/, '')}/events/control/${eventId}`;
    const dashboardButton = new ButtonBuilder()
      .setLabel('Ouvrir Dashboard')
      .setStyle(ButtonStyle.Link)
      .setURL(dashboardLink);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(statsButton, detailsButton, dashboardButton);

    await channel.send({ embeds: [embed], components: [row] });
  }

  await prisma.event.update({
    where: { id: eventId },
    data: { status: 'COMPLETED' },
  });

  return { status: 'completed' };
}

export async function buildEventResultsView(interaction: RepliableInteraction, eventId: string, page: number = 0) {
  const userId = interaction.user.id;
  const guildId = interaction.guildId;

  if (!eventId) {
    const participations = await prisma.eventParticipant.findMany({
      where: { userId, guildId: guildId || '' },
      include: { event: true },
      orderBy: { event: { createdAt: 'desc' } }
    });

    if (participations.length === 0) {
      return { content: "❌ Tu n'as participé à aucun quiz pour le moment.", embeds: [], components: [] };
    }

    const embed = new EmbedBuilder()
      .setTitle('📈 Tes Résultats Quiz')
      .setDescription('Sélectionne un événement pour voir le détail de tes réponses.')
      .setColor(COLORS.info);

    const select = new StringSelectMenuBuilder()
      .setCustomId('event-result-select')
      .setPlaceholder('Choisir un événement...')
      .addOptions(
        participations.slice(0, 25).map(p => ({
          label: truncate(p.event.title, 100),
          description: `Score: ${p.score} - ${p.event.createdAt.toLocaleDateString()}`,
          value: p.event.id
        }))
      );

    return { embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] };
  }
  
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: {
      questions: {
        orderBy: { sortOrder: 'asc' },
        include: {
          responses: {
            include: {
              participant: true,
            }
          }
        }
      }
    }
  });

  if (!event) return { content: '❌ Événement introuvable.', embeds: [], components: [] };

  const pageSize = 10;
  const totalPages = Math.ceil(event.questions.length / pageSize) || 1;
  const start = page * pageSize;
  const end = start + pageSize;
  const visibleQuestions = event.questions.slice(start, end);

  const embed = new EmbedBuilder()
    .setTitle(`📈 Résultats : ${event.title}`)
    .setDescription(`Voici le détail de tes réponses (Page ${page + 1}/${totalPages}).`)
    .setColor(COLORS.info)
    .setTimestamp();

  visibleQuestions.forEach((q, i) => {
    // Chercher la réponse correspondant à l'utilisateur parmi les réponses disponibles.
    // On ne se fie pas uniquement à la relation WHERE côté Prisma car il arrive
    // que les données aient été enregistrées avec une relation incorrecte (bug question 39, etc.).
    const userResponse = Array.isArray(q.responses)
      ? q.responses.find((r) => r.participant && r.participant.userId === userId)
      : undefined;
    const options = q.options as string[];
    const correctLabel = options[q.correctOptionIndex];
    
    let userLabel = '*Pas de réponse*';
    let icon = '⚪';

    if (userResponse) {
      userLabel = options[userResponse.optionIndex];
      icon = userResponse.isCorrect ? '✅' : '❌';
    }

    embed.addFields({
      name: `${start + i + 1}. ${truncate(q.text, 200)}`,
      value: `Ta réponse : ${icon} **${truncate(userLabel, 100)}**\nBonne réponse : **${truncate(correctLabel, 100)}**`
    });
  });

  const row = new ActionRowBuilder<ButtonBuilder>();
  if (page > 0) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`event-result-page:${eventId}:${page - 1}`)
        .setLabel('Précédent')
        .setStyle(ButtonStyle.Secondary)
    );
  }
  if (page < totalPages - 1) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`event-result-page:${eventId}:${page + 1}`)
        .setLabel('Suivant')
        .setStyle(ButtonStyle.Secondary)
    );
  }

  row.addComponents(
    new ButtonBuilder()
      .setCustomId('event-result-back')
      .setLabel('Retour à la liste')
      .setStyle(ButtonStyle.Danger)
  );

  return { embeds: [embed], components: [row] };
}

export async function deleteEvent(client: Client, eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { channelId: true, messageId: true, type: true }
  });
  if (event?.type === 'EGG_HUNT') await closeOpenEggs(client, eventId).catch((err: unknown) => logger.error('EventsService', 'Œufs non retirés:', err));

  if (event && event.channelId && event.messageId) {
    try {
      const channel = await client.channels.fetch(event.channelId).catch(() => null) as TextChannel | null;
      if (channel) {
        const message = await channel.messages.fetch(event.messageId).catch(() => null);
        if (message) {
          await message.delete().catch(() => null);
        }
      }
    } catch (err) {
      logger.error('EventsService', 'Failed to delete Discord message for event:', err);
    }
  }

  return prisma.event.delete({
    where: { id: eventId },
  });
}

export async function handleCtfFlagSubmission(interaction: RepliableInteraction, eventId: string, flag: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { ctfChallenges: true }
  });

  if (!event || event.status !== 'ONGOING') {
    return interaction.reply({ content: "❌ Ce CTF n'est pas actif.", ephemeral: true });
  }

  const challenge = event.ctfChallenges.find((c) => c.flag.trim().toLowerCase() === flag.trim().toLowerCase());
  if (!challenge) {
    return interaction.reply({ content: '❌ Flag incorrect. Essayez encore !', ephemeral: true });
  }

  await prisma.memberProfile.upsert({
    where: {
      guildId_userId: {
        guildId: interaction.guildId!,
        userId: interaction.user.id,
      },
    },
    create: {
      guildId: interaction.guildId!,
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      username: interaction.user.username,
      displayName: (interaction.member instanceof GuildMember ? interaction.member.displayName : null) ?? interaction.user.username,
      avatarUrl: interaction.user.displayAvatarURL(),
    },
    update: {
      userTag: interaction.user.tag,
      username: interaction.user.username,
      displayName: (interaction.member instanceof GuildMember ? interaction.member.displayName : null) ?? interaction.user.username,
      avatarUrl: interaction.user.displayAvatarURL(),
    },
  });

  const participant = await prisma.eventParticipant.upsert({
    where: {
      eventId_userId: {
        eventId,
        userId: interaction.user.id,
      },
    },
    create: {
      eventId,
      userId: interaction.user.id,
      guildId: interaction.guildId!,
      userTag: interaction.user.tag,
      username: interaction.user.username,
    },
    update: {
      userTag: interaction.user.tag,
      username: interaction.user.username,
    },
  });

  const existingSolve = await prisma.eventCtfSolve.findUnique({
    where: {
      challengeId_participantId: {
        challengeId: challenge.id,
        participantId: participant.id,
      },
    },
  });

  if (existingSolve) {
    return interaction.reply({ content: '⚠️ Vous avez déjà résolu ce challenge !', ephemeral: true });
  }

  const previousSolvesCount = await prisma.eventCtfSolve.count({
    where: { challengeId: challenge.id }
  });

  await prisma.eventCtfSolve.create({
    data: {
      challengeId: challenge.id,
      participantId: participant.id,
    },
  });

  const newScore = participant.score + challenge.points;

  await prisma.eventParticipant.update({
    where: { id: participant.id },
    data: {
      score: newScore,
      lastSolveAt: new Date(),
    },
  });

  let roleFeedback = '';
  if (challenge.roleIdReward) {
    const member = interaction.member;
    if (member instanceof GuildMember) {
      const role = interaction.guild?.roles.cache.get(challenge.roleIdReward);
      if (role) {
        await member.roles.add(role).catch((err: unknown) => {
          logger.error('CtfService', 'Failed to add reward role:', err);
        });
        roleFeedback = ` et le rôle **${role.name}** vous a été attribué`;
      }
    }
  }

  let xpFeedback = '';
  if (challenge.xpReward > 0) {
    try {
      const { addXp } = await import('../progression/levelingService.js');
      await addXp(interaction.guildId!, interaction.user.id, challenge.xpReward, interaction.client);
      xpFeedback = ` (+${challenge.xpReward} XP)`;
    } catch (err) {
      logger.error('CtfService', 'Failed to add XP reward:', err);
    }
  }

  // Broadcast public first blood message
  if (previousSolvesCount === 0 && event.channelId) {
    const channel = interaction.guild?.channels.cache.get(event.channelId) as TextChannel | null;
    if (channel) {
      await channel.send({
        content: `🩸 **First Blood !** <@${interaction.user.id}> est le premier à résoudre le challenge **${challenge.title}** !`
      }).catch(() => null);
    }
  }

  return interaction.reply({
    content: `🎉 **Correct !** Vous avez résolu le challenge **${challenge.title}** (+${challenge.points} pts)${roleFeedback}${xpFeedback} !`,
    ephemeral: true,
  });
}


export async function buildCtfLeaderboard(interaction: RepliableInteraction, eventId: string) {
  const participants = await prisma.eventParticipant.findMany({
    where: { eventId },
    orderBy: [
      { score: 'desc' },
      { lastSolveAt: 'asc' },
    ],
    take: 10,
  });

  const leaderboard = participants
    .map((p, idx) => {
      const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
      return `${medal} **${p.userTag || p.username || p.userId}** - ${p.score} pts (résolu le : ${p.lastSolveAt ? p.lastSolveAt.toLocaleDateString('fr-FR') + ' à ' + p.lastSolveAt.toLocaleTimeString('fr-FR') : 'N/A'})`;
    })
    .join('\n') || 'Aucun participant pour le moment.';

  const embed = new EmbedBuilder()
    .setTitle('📊 Classement CTF')
    .setDescription(leaderboard)
    .setColor(COLORS.success)
    .setTimestamp();

  return interaction.reply({ embeds: [embed], ephemeral: true });
}

export async function buildCtfParticipantProgress(interaction: RepliableInteraction, eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: {
      ctfChallenges: {
        orderBy: { sortOrder: 'asc' },
      },
    },
  });

  if (!event) return interaction.reply({ content: '❌ CTF introuvable.', ephemeral: true });

  const participant = await prisma.eventParticipant.findUnique({
    where: {
      eventId_userId: {
        eventId,
        userId: interaction.user.id,
      },
    },
    include: {
      ctfSolves: true,
    },
  });

  const solvedChallengeIds = new Set(participant?.ctfSolves.map((s) => s.challengeId) ?? []);

  const list = event.ctfChallenges.map((c) => {
    const isSolved = solvedChallengeIds.has(c.id);
    const statusIcon = isSolved ? '✅' : '❌';
    return `${statusIcon} **${c.title}** (${c.points} pts) ${c.xpReward > 0 ? `[+${c.xpReward} XP]` : ''}`;
  }).join('\n') || 'Aucun challenge dans ce CTF.';

  const totalPoints = event.ctfChallenges.reduce((acc, c) => acc + c.points, 0);
  const userPoints = participant?.score || 0;

  const embed = new EmbedBuilder()
    .setTitle(`🎯 Votre Progression : ${event.title}`)
    .setDescription(`Score actuel : **${userPoints}** / **${totalPoints}** pts\n\n${list}`)
    .setColor(COLORS.info)
    .setTimestamp();

  return interaction.reply({ embeds: [embed], ephemeral: true });
}

/**
 * Publie les événements dont l'heure est arrivée, pour les serveurs que ce
 * processus voit. Un échec (Discord indisponible, salon fermé) est réessayé
 * chaque minute avant que l'événement soit marqué en échec.
 */
export async function checkScheduledEvents(client: Client, now = new Date()) {
  const events = await prisma.event.findMany({
    where: {
      guildId: { in: [...client.guilds.cache.keys()] },
      status: 'DRAFT',
      triggerType: 'SCHEDULED',
      triggerStatus: 'PENDING',
    },
    select: { id: true, triggerValue: true },
  });

  for (const { id, triggerValue } of events) {
    if (!triggerValue) continue;
    const dueAt = new Date(triggerValue);
    if (!(dueAt <= now)) continue;

    const setTriggerStatus = (from: string, to: string) =>
      prisma.event.updateMany({ where: { id, status: 'DRAFT', triggerStatus: from }, data: { triggerStatus: to } });
    const status = await deliverOnce({
      source: 'EventService',
      label: `Publication de l'événement planifié ${id}`,
      dueAt,
      claim: () => setTriggerStatus('PENDING', 'TRIGGERED'),
      release: () => setTriggerStatus('TRIGGERED', 'PENDING'),
      send: () => publishEvent(client, id),
    }, now);
    if (status === 'sent') logger.info('EventService', `Événement ${id} planifié démarré.`);
    if (status === 'dropped') await setTriggerStatus('TRIGGERED', 'FAILED').catch(() => null);
  }
}


// ============================================================================
// ÉVÉNEMENTS CUSTOM (Discord Scheduled Event + Annonce)
// ============================================================================

export async function createCustomEvent(
  client: Client,
  guildId: string,
  data: {
    title: string;
    description?: string;
    announcementChannelId?: string;
    formId?: string;
    startTime?: string;
    endTime?: string;
    createDiscordEvent?: boolean;
    location?: string;
    maxEntries?: number;
    reminderMinutes?: number;
    type?: 'CUSTOM' | 'TOURNAMENT';
  }
) {
  const event = await prisma.event.create({
    data: {
      guildId,
      title: data.title,
      description: data.description,
      type: data.type === 'TOURNAMENT' ? 'TOURNAMENT' : 'CUSTOM',
      status: 'DRAFT',
      announcementChannelId: data.announcementChannelId,
      formId: data.formId || null,
      triggerType: data.startTime ? 'SCHEDULED' : null,
      triggerValue: data.startTime || null,
      triggerStatus: data.startTime ? 'PENDING' : 'TRIGGERED',
      // Relus à la publication : sans eux, l'annonce recréait un événement Discord refusé à la création.
      config: mergeEventConfig(null, data),
    },
  });

  if (data.createDiscordEvent && data.startTime) {
    try {
      const discordGuild = await client.guilds.fetch(guildId).catch(() => null);
      if (discordGuild) {
        const startTime = new Date(data.startTime);
        const endTime = data.endTime ? new Date(data.endTime) : new Date(startTime.getTime() + 2 * 60 * 60 * 1000);
        const scheduledEvent = await discordGuild.scheduledEvents.create({
          name: data.title,
          description: data.description,
          scheduledStartTime: startTime,
          scheduledEndTime: endTime,
          privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
          entityType: GuildScheduledEventEntityType.External,
          entityMetadata: { location: data.location || 'Discord' },
        });
        await prisma.event.update({ where: { id: event.id }, data: { discordEventId: scheduledEvent.id } });
        logger.info('EventService', `GuildScheduledEvent cree: ${scheduledEvent.id} pour l evenement ${event.id}`);
      }
    } catch (err) {
      logger.warn('EventService', `Impossible de creer le GuildScheduledEvent: ${err}`);
    }
  }

  return prisma.event.findUnique({ where: { id: event.id } });
}

export async function publishCustomEventAnnouncement(client: Client, eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { customForm: true },
  });

  if (!event) throw new Error('Evenement introuvable');
  if (event.type !== 'CUSTOM' && event.type !== 'TOURNAMENT') throw new Error("Cet evenement n'est pas de type CUSTOM");

  // `Event.config` est une colonne JSON : Prisma la type en JsonValue. On decrit
  // ici les seuls champs lus par cette fonction plutot que de neutraliser le
  // typage avec un cast.
  const config = (event.config ?? {}) as {
    createDiscordEvent?: boolean;
    sendEmbed?: boolean;
    location?: string;
    endTime?: string | null;
  };
  const createDiscordEvent = config.createDiscordEvent !== false;
  const sendEmbed = config.sendEmbed !== false;
  const location = config.location || 'Discord';
  const endTime = config.endTime;

  let discordEventId = event.discordEventId;

  // 1. Create scheduled event on Discord if enabled
  if (createDiscordEvent && event.triggerValue && !discordEventId) {
    try {
      const discordGuild = await client.guilds.fetch(event.guildId).catch(() => null);
      if (discordGuild) {
        const startTime = new Date(event.triggerValue);
        const end = endTime ? new Date(endTime) : new Date(startTime.getTime() + 2 * 60 * 60 * 1000);
        const scheduledEvent = await discordGuild.scheduledEvents.create({
          name: event.title,
          description: event.description || '',
          scheduledStartTime: startTime,
          scheduledEndTime: end,
          privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
          entityType: GuildScheduledEventEntityType.External,
          entityMetadata: { location },
        });
        discordEventId = scheduledEvent.id;
        await prisma.event.update({ where: { id: event.id }, data: { discordEventId } });
        logger.info('EventService', `GuildScheduledEvent cree lors de la publication: ${scheduledEvent.id}`);
      }
    } catch (err) {
      logger.warn('EventService', `Impossible de creer le GuildScheduledEvent lors de la publication: ${err}`);
    }
  }

  let announcementMessageId = null;

  // 2. Send announcement embed if enabled
  if (sendEmbed) {
    const channelId = event.announcementChannelId;
    if (!channelId) throw new Error("Aucun salon d'annonce configure pour cet evenement");

    const channel = await fetchGuildChannel(client, event.guildId, channelId);
    if (!channel) throw new Error('Salon Discord introuvable');

    const embed = new EmbedBuilder()
      .setTitle(resolveEmojiShortcodes(`📅 ${event.title}`))
      .setColor(COLORS.info)
      .setTimestamp();

    if (event.description) embed.setDescription(resolveEmojiShortcodes(resolveTextMentions((channel as TextChannel).guild, event.description)));

    if (event.triggerValue) {
      const date = new Date(event.triggerValue);
      embed.addFields({ name: '🕒 Date', value: `<t:${Math.floor(date.getTime() / 1000)}:F>`, inline: true });
    }

    const { maxEntries } = readCustomEventSettings(event.config);
    if (event.type === 'CUSTOM' && maxEntries) {
      embed.addFields({ name: 'Places', value: String(maxEntries), inline: true });
    }

    if (event.formId) {
      embed.addFields({ name: '📝 Inscription', value: "Cliquez sur S'inscrire pour remplir le formulaire.", inline: false });
    } else {
      embed.addFields({ name: '📝 Inscription', value: "Cliquez sur S'inscrire pour vous enregistrer.", inline: false });
    }

    const registerBtn = new ButtonBuilder()
      .setCustomId(`event-custom-register:${eventId}`)
      .setLabel("📝 S'inscrire")
      .setStyle(ButtonStyle.Primary);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(registerBtn);

    if (event.type === 'TOURNAMENT') {
      const { tournamentPublicUrl } = await import('./tournament/tournamentService.js');
      row.addComponents(new ButtonBuilder()
        .setLabel('🏆 Suivre le tournoi')
        .setStyle(ButtonStyle.Link)
        .setURL(tournamentPublicUrl(event.guildId, eventId)));
    }

    if (discordEventId) {
      try {
        const discordGuild = (channel as TextChannel).guild;
        const discordEvent = await discordGuild.scheduledEvents.fetch(discordEventId).catch(() => null);
        if (discordEvent) {
          const eventLinkBtn = new ButtonBuilder()
            .setLabel("📅 Voir l'evenement Discord")
            .setStyle(ButtonStyle.Link)
            .setURL(`https://discord.com/events/${discordGuild.id}/${discordEvent.id}`);
          row.addComponents(eventLinkBtn);
          embed.addFields({ name: '📅 Evenement Discord', value: `[Cliquez ici](https://discord.com/events/${discordGuild.id}/${discordEvent.id})`, inline: true });
        }
      } catch { /* ignored */ }
    }

    const message = await (channel as TextChannel).send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } });
    announcementMessageId = message.id;
  }

  // Update event status
  await prisma.event.update({
    where: { id: eventId },
    data: {
      status: 'PUBLISHED',
      announcementMessageId
    }
  });

  logger.info('EventService', `Annonce publiee pour l evenement CUSTOM ${eventId}`);
  return { event: await prisma.event.findUnique({ where: { id: eventId } }), messageId: announcementMessageId };
}

export async function handleCustomEventRegisterButton(interaction: ButtonInteraction, eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { customForm: true },
  });

  if (event?.type === 'TOURNAMENT') {
    const { showTournamentRegistration } = await import('./tournament/tournamentService.js');
    return showTournamentRegistration(interaction, eventId);
  }
  if (!event || event.type !== 'CUSTOM') {
    return interaction.reply({ content: '❌ Evenement introuvable.', ephemeral: true });
  }
  // Dit avant d'ouvrir le formulaire ; la place est revérifiée sous verrou à l'inscription.
  const existing = await prisma.customEventRegistration.findUnique({ where: { eventId_userId: { eventId, userId: interaction.user.id } } });
  const blocker = customEventBlocker(event, existing ? 0 : await prisma.customEventRegistration.count({ where: { eventId } }));
  if (blocker) return replyRegistrationOutcome(interaction, eventId, { status: 'closed', message: blocker });
  if (existing) return replyRegistrationOutcome(interaction, eventId, { status: 'already' });

  if (event.formId && event.customForm) {
    const { buildFormModal, formClosedMessage } = await import('./customFormService.js');
    // Dit avant d'ouvrir la fenêtre : remplir le formulaire pour rien serait pire.
    const closed = await formClosedMessage(event.customForm);
    if (closed) return interaction.reply({ content: closed, ephemeral: true });
    // @ts-expect-error - Prisma client needs to be regenerated by user to recognize Event.formId
    const modal = buildFormModal(event.formId, eventId, event.customForm.structure);
    return interaction.showModal(modal);
  }

  const { handleDirectRegistration } = await import('./customFormService.js');
  return handleDirectRegistration(interaction, eventId);
}

export async function deleteCustomEventDiscordEvent(client: Client, eventId: string) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event?.discordEventId || !event.guildId) return;
  try {
    const discordGuild = await client.guilds.fetch(event.guildId).catch(() => null);
    if (!discordGuild) return;
    const scheduledEvent = await discordGuild.scheduledEvents.fetch(event.discordEventId).catch(() => null);
    if (scheduledEvent) await scheduledEvent.delete();
    logger.info('EventService', `GuildScheduledEvent ${event.discordEventId} supprime`);
  } catch (err) {
    logger.warn('EventService', `Impossible de supprimer le GuildScheduledEvent: ${err}`);
  }
}
