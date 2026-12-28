/** Les messages Discord d'un quiz, en Components V2 : annonce, question en cours, résultats. */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
} from 'discord.js';
import * as m from '../../lib/paraglide/messages.js';
import type { BotLocale } from '../../utils/i18n.js';
import { COLORS_RAW, truncate } from '../../utils/embeds.js';
import { E, componentEmoji, resolveEmojiShortcodes } from '../../utils/emojis.js';

const text = (content: string) => new TextDisplayBuilder().setContent(content);
const divider = () => new SeparatorBuilder().setDivider(true);
const letter = (i: number) => String.fromCharCode(65 + i);
const heading = (icon: string, title: string) => text(`### ${icon} ${truncate(resolveEmojiShortcodes(title), 200)}`);

const PROGRESS_SEGMENTS = 10;

export function quizProgressBar(done: number, total: number): string {
  const filled = total ? Math.round((done / total) * PROGRESS_SEGMENTS) : 0;
  return Array.from({ length: PROGRESS_SEGMENTS }, (_, i) => {
    const side = i === 0 ? 'L' : i === PROGRESS_SEGMENTS - 1 ? 'R' : 'M';
    return E[`${i < filled ? 'barFull' : 'barEmpty'}${side}`];
  }).join('');
}

/** `embeds` et `content` vidés : la même charge sert à l'envoi et à l'édition d'un ancien message. */
function payload(container: ContainerBuilder) {
  return { components: [container], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: { parse: [] } };
}

function linkButton(label: string, url: string) {
  const button = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url);
  const emoji = componentEmoji(E.link);
  if (emoji) button.setEmoji(emoji);
  return button;
}

export function quizAnnouncement(locale: BotLocale, title: string, description: string) {
  return payload(new ContainerBuilder()
    .setAccentColor(COLORS_RAW.info)
    .addTextDisplayComponents(heading(E.trophy, title), text(truncate(description, 3000)))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(`-# ${E.clock} ${m.quiz_msg_waiting({}, { locale })}`)));
}

export function quizQuestionMessage(locale: BotLocale, quiz: {
  title: string;
  number: number;
  total: number;
  question: { id: string; text: string; options: string[]; imageUrl: string | null };
  previousAnswer: string | null;
  webUrl: string;
}) {
  const { question } = quiz;
  const container = new ContainerBuilder()
    .setAccentColor(COLORS_RAW.info)
    .addTextDisplayComponents(
      heading(E.trophy, quiz.title),
      text(`${quizProgressBar(quiz.number, quiz.total)}\n-# ${m.quiz_msg_progress({ number: quiz.number, total: quiz.total }, { locale })}`),
    )
    .addSeparatorComponents(divider());

  if (quiz.previousAnswer !== null) {
    container.addTextDisplayComponents(text(`${E.success} ${m.quiz_msg_previous({ answer: truncate(quiz.previousAnswer, 100) }, { locale })}`));
  }
  container.addTextDisplayComponents(text(`## ${truncate(question.text, 1000)}`));
  if (question.imageUrl) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(question.imageUrl)));
  }
  container.addTextDisplayComponents(text(question.options.map((option, i) => `**${letter(i)}** ${E.arrow} ${truncate(option, 100)}`).join('\n')));

  if (question.options.length <= 5) {
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      question.options.map((_, i) => new ButtonBuilder()
        .setCustomId(`event-quiz-answer:${question.id}:${i}`)
        .setLabel(letter(i))
        .setStyle(ButtonStyle.Primary)),
    ));
  } else {
    container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`event-quiz-select:${question.id}`)
        .setPlaceholder(m.quiz_msg_select({}, { locale }))
        .addOptions(question.options.map((option, i) => ({ label: truncate(`${letter(i)}. ${option}`, 100), value: i.toString() }))),
    ));
  }

  container.addSeparatorComponents(divider()).addTextDisplayComponents(text(`-# ${E.info} ${m.quiz_msg_hint({}, { locale })}`));
  // Discord refuse un bouton lien en http : en local, pas de bouton.
  if (quiz.webUrl.startsWith('https://')) {
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(linkButton(m.quiz_msg_play_web({}, { locale }), quiz.webUrl)));
  }
  return payload(container);
}

export function quizResultsMessage(locale: BotLocale, quiz: {
  eventId: string;
  title: string;
  lastAnswer: string | null;
  leaderboard: Array<{ name: string; score: number }>;
  dashboardUrl: string;
}) {
  const ranks = [E.rank1, E.rank2, E.rank3];
  const podium = quiz.leaderboard
    .map((p, i) => `${ranks[i] ?? `**${i + 1}.**`} ${truncate(p.name, 80)} ${E.dot} ${m.quiz_msg_points({ count: p.score }, { locale })}`)
    .join('\n') || m.quiz_msg_nobody({}, { locale });

  const container = new ContainerBuilder()
    .setAccentColor(COLORS_RAW.success)
    .addTextDisplayComponents(heading(E.trophy, m.quiz_msg_finished({ title: quiz.title }, { locale })));
  if (quiz.lastAnswer !== null) {
    container.addTextDisplayComponents(text(`${E.success} ${m.quiz_msg_previous({ answer: truncate(quiz.lastAnswer, 100) }, { locale })}`));
  }
  container.addSeparatorComponents(divider()).addTextDisplayComponents(text(podium));

  const buttons = [
    new ButtonBuilder().setCustomId(`event-stats:${quiz.eventId}`).setLabel(m.quiz_msg_stats({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`event-result-page:${quiz.eventId}:0`).setLabel(m.quiz_msg_details({}, { locale })).setStyle(ButtonStyle.Primary),
  ];
  const emojis = [componentEmoji(E.stats), componentEmoji(E.profile)];
  buttons.forEach((button, i) => { if (emojis[i]) button.setEmoji(emojis[i]!); });
  if (/^https:\/\//.test(quiz.dashboardUrl)) buttons.push(linkButton(m.quiz_msg_dashboard({}, { locale }), quiz.dashboardUrl));
  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons));
  return payload(container);
}
