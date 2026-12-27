/**
 * Question du jour : publication, réponses privées, proposition par les membres
 * et révélation avec récompenses. Rattaché au module Événements & quiz.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  escapeMarkdown,
  type ButtonInteraction,
  type Client,
  type ModalSubmitInteraction,
} from 'discord.js';
import type { DailyQuestion, DailyQuestionSeries } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { grantMemberGains } from '../progression/memberRewards.js';
import { awardClanPointsToMembers } from '../community/clanService.js';
import {
  DAILY_QUESTION_ANSWER_MAX,
  DAILY_QUESTION_PROMPT_MAX,
  isCorrectAnswer,
  nextSlot,
  parseQuestion,
} from './dailyQuestionRules.js';

const NO_PING = { parse: [] };
const EPHEMERAL = [MessageFlags.Ephemeral] as const;
const SHOWN_ANSWERS = 10;
const SHOWN_WINNERS = 20;

/** Texte de membre republié par le bot : ni mise en forme ni lien cliquable. */
const quoted = (text: string): string =>
  escapeMarkdown(text.replace(/\s+/g, ' ').replace(/(https?:\/\/|discord\.gg\/)\S+/gi, '…'));

const button = (id: string, label: string, style: ButtonStyle) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

function rows(series: DailyQuestionSeries, questionId: string | null, locale: BotLocale) {
  const buttons: ButtonBuilder[] = [];
  if (questionId) buttons.push(button(`qotd:answer:${questionId}`, m.qotd_answer_button({}, { locale }), ButtonStyle.Primary));
  if (series.allowMemberSubmissions) {
    buttons.push(button(`qotd:propose:${series.id}`, m.qotd_propose_button({}, { locale }), ButtonStyle.Secondary));
  }
  return buttons.length ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] : [];
}

async function sendableChannel(client: Client, channelId: string) {
  const channel = await client.channels.fetch(channelId).catch(() => null);
  return channel?.isSendable() && !channel.isDMBased() ? channel : null;
}

async function publishDue(client: Client, series: DailyQuestionSeries, now: Date): Promise<void> {
  // Le créneau est pris avant tout : un envoi en échec ne se rejoue pas chaque minute.
  const slot = await prisma.dailyQuestionSeries.updateMany({
    where: { id: series.id, nextRunAt: series.nextRunAt },
    data: { nextRunAt: nextSlot(series.nextRunAt, series.intervalHours, now) },
  });
  if (slot.count === 0) return;

  const question = await prisma.dailyQuestion.findFirst({
    where: { seriesId: series.id, status: 'QUEUED' },
    orderBy: { createdAt: 'asc' },
  });
  if (!question) return;
  const channel = await sendableChannel(client, series.channelId);
  if (!channel) {
    logger.warn('DailyQuestion', `Salon ${series.channelId} inaccessible, série ${series.id}`);
    return;
  }

  const locale = await resolveGuildLocale(series.guildId, channel.guild.preferredLocale);
  const revealAt = new Date(now.getTime() + series.revealAfterHours * 3_600_000);
  const content = [
    `❓ **${escapeMarkdown(series.name)}**`,
    question.prompt,
    question.choices.map((choice, i) => `${i + 1}. ${choice}`).join('\n'),
    `-# ${m.qotd_footer({ when: `<t:${Math.floor(revealAt.getTime() / 1000)}:R>` }, { locale })}`,
  ].filter(Boolean).join('\n\n');

  const message = await channel.send({ content, components: rows(series, question.id, locale), allowedMentions: NO_PING });
  await prisma.dailyQuestion.update({
    where: { id: question.id },
    data: { status: 'OPEN', messageId: message.id, channelId: channel.id, publishedAt: now, revealAt },
  });
}

export function buildRevealText(
  series: Pick<DailyQuestionSeries, 'name'>,
  question: Pick<DailyQuestion, 'prompt' | 'choices' | 'answers'>,
  responses: ReadonlyArray<{ userId: string; answer: string }>,
  locale: BotLocale,
): string {
  const o = { locale };
  const winners = question.answers.length ? responses.filter((r) => isCorrectAnswer(r.answer, question.answers)) : [];
  const parts = [`📣 **${escapeMarkdown(series.name)}**\n> ${question.prompt.replace(/\n/g, '\n> ')}`];

  if (question.answers.length) parts.push(m.qotd_reveal_answer({ answer: question.answers.join(' / ') }, o));
  parts.push(m.qotd_reveal_count({ count: String(responses.length) }, o));

  if (question.choices.length) {
    parts.push(question.choices
      .map((choice) => `- ${choice} : **${responses.filter((r) => r.answer === choice).length}**`)
      .join('\n'));
  } else if (responses.length) {
    parts.push(responses.slice(0, SHOWN_ANSWERS).map((r) => `- <@${r.userId}> : ${quoted(r.answer)}`).join('\n'));
  }
  if (winners.length) {
    const names = winners.slice(0, SHOWN_WINNERS).map((r) => `<@${r.userId}>`).join(' ');
    parts.push(`${m.qotd_reveal_winners({ count: String(winners.length) }, o)} ${names}${winners.length > SHOWN_WINNERS ? ' …' : ''}`);
  }

  const text = parts.join('\n\n');
  return text.length > 2000 ? `${text.slice(0, 1999)}…` : text;
}

async function reveal(client: Client, question: DailyQuestion & { series: DailyQuestionSeries }): Promise<void> {
  const { series } = question;
  // Passage à REVEALED d'abord : les récompenses ne se versent qu'une fois.
  const claimed = await prisma.dailyQuestion.updateMany({
    where: { id: question.id, status: 'OPEN' },
    data: { status: 'REVEALED' },
  });
  if (claimed.count === 0) return;

  const responses = await prisma.dailyQuestionResponse.findMany({
    where: { questionId: question.id },
    orderBy: { createdAt: 'asc' },
  });
  const channel = await sendableChannel(client, question.channelId ?? series.channelId);
  if (channel) {
    const locale = await resolveGuildLocale(series.guildId, channel.guild.preferredLocale);
    const published = question.messageId ? await channel.messages.fetch(question.messageId).catch(() => null) : null;
    await published?.edit({ components: [] }).catch(() => null);
    await channel
      .send({ content: buildRevealText(series, question, responses, locale), components: rows(series, null, locale), allowedMentions: NO_PING })
      .catch((err: unknown) => logger.warn('DailyQuestion', `Résultat non publié pour ${question.id}`, err));
  }

  const winners = responses.filter((r) => isCorrectAnswer(r.answer, question.answers)).map((r) => r.userId);
  for (const userId of winners) {
    await grantMemberGains(client, series.guildId, userId, { xp: series.rewardXp, coins: series.rewardCoins }, {
      scope: 'DailyQuestion',
      reason: 'de question du jour',
      channelId: series.channelId,
    });
  }
  if (series.rewardClanPoints > 0) {
    await awardClanPointsToMembers({
      guildId: series.guildId,
      client,
      source: 'QUESTION',
      awards: winners.map((userId) => ({ userId, amount: series.rewardClanPoints })),
    });
  }
}

/** Passage du cron : révélations échues puis publications échues, sur les serveurs de ce processus. */
export async function runDailyQuestions(client: Client, now = new Date()): Promise<void> {
  const guildId = { in: [...client.guilds.cache.keys()] };

  const due = await prisma.dailyQuestion.findMany({
    where: { status: 'OPEN', revealAt: { lte: now }, series: { guildId } },
    include: { series: true },
  });
  for (const question of due) {
    if (!(await isModuleEnabled(question.series.guildId, 'events'))) continue;
    await reveal(client, question).catch((err: unknown) => logger.error('DailyQuestion', `Révélation de ${question.id} impossible`, err));
  }

  const series = await prisma.dailyQuestionSeries.findMany({ where: { enabled: true, nextRunAt: { lte: now }, guildId } });
  for (const item of series) {
    if (!(await isModuleEnabled(item.guildId, 'events'))) continue;
    await publishDue(client, item, now).catch((err: unknown) => logger.error('DailyQuestion', `Publication de la série ${item.id} impossible`, err));
  }
}

function textInput(id: string, label: string, style: TextInputStyle, max: number, required = true) {
  const input = new TextInputBuilder().setCustomId(id).setStyle(style).setMaxLength(max).setRequired(required);
  return new LabelBuilder().setLabel(label).setTextInputComponent(input);
}

async function openQuestion(questionId: string, guildId: string) {
  return prisma.dailyQuestion.findFirst({
    where: { id: questionId, status: 'OPEN', revealAt: { gt: new Date() }, series: { guildId } },
  });
}

/** Enregistre la réponse ; la première reste la bonne. */
async function record(questionId: string, userId: string, answer: string, locale: BotLocale): Promise<string> {
  const { count } = await prisma.dailyQuestionResponse.createMany({
    data: [{ questionId, userId, answer }],
    skipDuplicates: true,
  });
  return count ? m.qotd_recorded({ answer: quoted(answer) }, { locale }) : m.qotd_already({}, { locale });
}

export async function handleDailyQuestionButton(interaction: ButtonInteraction): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) return;
  const [, action, id, index] = interaction.customId.split(':');
  const locale = await getEffectiveLocale(interaction);
  const o = { locale };

  if (action === 'propose') {
    const modal = new ModalBuilder()
      .setCustomId(`modal:qotd:propose:${id}`)
      .setTitle(m.qotd_propose_title({}, o))
      .addLabelComponents(
        textInput('prompt', m.qotd_field_prompt({}, o), TextInputStyle.Paragraph, DAILY_QUESTION_PROMPT_MAX),
        textInput('choices', m.qotd_field_choices({}, o), TextInputStyle.Paragraph, 500, false),
        textInput('answer', m.qotd_field_answer({}, o), TextInputStyle.Short, DAILY_QUESTION_ANSWER_MAX, false),
      );
    await interaction.showModal(modal);
    return;
  }

  const question = await openQuestion(id, guildId);
  if (!question) {
    await interaction.reply({ content: m.qotd_closed({}, o), flags: EPHEMERAL });
    return;
  }

  if (action === 'choice') {
    const choice = question.choices[Number(index)];
    if (!choice) return;
    await interaction.update({ content: await record(id, interaction.user.id, choice, locale), components: [] });
    return;
  }

  const mine = await prisma.dailyQuestionResponse.findUnique({
    where: { questionId_userId: { questionId: id, userId: interaction.user.id } },
  });
  if (mine) {
    await interaction.reply({ content: m.qotd_already({}, o), flags: EPHEMERAL });
    return;
  }

  if (question.choices.length) {
    const buttons = question.choices.map((choice, i) => button(`qotd:choice:${id}:${i}`, choice, ButtonStyle.Secondary));
    await interaction.reply({
      content: question.prompt,
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)],
      allowedMentions: NO_PING,
      flags: EPHEMERAL,
    });
    return;
  }

  await interaction.showModal(new ModalBuilder()
    .setCustomId(`modal:qotd:free:${id}`)
    .setTitle(m.qotd_answer_button({}, o))
    .addLabelComponents(textInput('answer', m.qotd_field_free({}, o), TextInputStyle.Short, DAILY_QUESTION_ANSWER_MAX)));
}

export async function handleDailyQuestionModal(interaction: ModalSubmitInteraction): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) return;
  const [, , action, id] = interaction.customId.split(':');
  const locale = await getEffectiveLocale(interaction);
  const o = { locale };
  const reply = (content: string) => interaction.reply({ content, flags: EPHEMERAL, allowedMentions: NO_PING });

  if (action === 'free') {
    const question = await openQuestion(id, guildId);
    const answer = interaction.fields.getTextInputValue('answer').trim();
    if (!question || !answer) return void (await reply(m.qotd_closed({}, o)));
    return void (await reply(await record(id, interaction.user.id, answer, locale)));
  }

  const series = await prisma.dailyQuestionSeries.findFirst({ where: { id, guildId, allowMemberSubmissions: true } });
  if (!series) return void (await reply(m.qotd_propose_closed({}, o)));

  const recent = await prisma.dailyQuestion.count({
    where: { seriesId: id, authorId: interaction.user.id, createdAt: { gt: new Date(Date.now() - 86_400_000) } },
  });
  if (recent) return void (await reply(m.qotd_propose_limit({}, o)));

  const answer = interaction.fields.getTextInputValue('answer');
  const parsed = parseQuestion(
    interaction.fields.getTextInputValue('prompt'),
    interaction.fields.getTextInputValue('choices').split('\n'),
    answer.trim() ? [answer] : [],
  );
  if ('error' in parsed) return void (await reply(m.qotd_propose_invalid({}, o)));

  await prisma.dailyQuestion.create({ data: { ...parsed, seriesId: id, authorId: interaction.user.id, status: 'PENDING' } });
  await reply(m.qotd_propose_sent({}, o));
}
