import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, type Client, type Message, type PartialMessage } from 'discord.js';
import { kotboEventBus, type FunGameKey } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { COLORS } from '../../utils/embeds.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import { logger } from '../../utils/logger.js';
import { recordCountingMistake, recordCountingSuccess, scheduleCountingStatus } from './countingStatsService.js';
import {
  addStoryWord,
  chainWord,
  defaultRiddles,
  isStoryWord,
  normalizeAnswer,
  requiredLetter,
  saysYesOrNo,
  storyWordCount,
  type Riddle,
} from './funRules.js';
import { recordGamePoint, rewardGameWin, type FunReward } from './funScoreService.js';
import * as m from '../../lib/paraglide/messages.js';

/**
 * Gets or creates the Fun Game State for a guild.
 */
export async function getOrCreateFunGameState(guildId: string) {
  let state = await prisma.funGameState.findUnique({
    where: { guildId }
  });

  if (!state) {
    state = await prisma.funGameState.create({
      data: {
        guildId,
        countingCurrent: 0,
        countingLastUserId: null,
        oneWordStoryLastUserId: null,
        guessNumberTarget: Math.floor(Math.random() * 1000) + 1
      }
    });
  }

  return state;
}

/**
 * Resets the counting game.
 */
export async function resetCounting(guildId: string) {
  return prisma.funGameState.upsert({
    where: { guildId },
    create: {
      guildId,
      countingCurrent: 0,
      countingLastUserId: null,
      guessNumberTarget: Math.floor(Math.random() * 1000) + 1
    },
    update: {
      countingCurrent: 0,
      countingLastUserId: null,
      countingLastMessageId: null
    }
  });
}

/**
 * Resets the guess the number game with a new target.
 */
export async function resetGuessNumber(guildId: string) {
  const newTarget = Math.floor(Math.random() * 1000) + 1;
  return prisma.funGameState.upsert({
    where: { guildId },
    create: {
      guildId,
      countingCurrent: 0,
      guessNumberTarget: newTarget
    },
    update: {
      guessNumberTarget: newTarget
    }
  });
}

function messageLocale(message: Message): Promise<BotLocale> {
  return resolveGuildLocale(message.guildId, message.guild?.preferredLocale);
}

/**
 * Avertit d'une erreur sans réinitialiser l'état du jeu : supprime le message
 * fautif et prévient son auteur, le temps que quelqu'un d'autre reprenne
 * correctement. Utilisé quand le mode punitif est désactivé.
 */
async function warnMistakeWithoutReset(message: Message, text: string) {
  await message.delete().catch(() => null);
  if (!message.channel.isSendable()) return;
  const warnMsg = await message.channel.send(text).catch(() => null);
  if (warnMsg) {
    setTimeout(() => {
      warnMsg.delete().catch(() => null);
    }, 4000);
  }
}

/** Une erreur vient de remettre le comptage à zéro : `count` est le nombre perdu. */
function publishCountingBroken(message: Message, guildId: string, count: number): void {
  kotboEventBus.publish('counting:broken', {
    guildId, channelId: message.channelId, userId: message.author.id, count, timestamp: Date.now(),
  });
}

/**
 * Handles messages in the Counting channel.
 *
 * `punitiveMode` détermine ce qui arrive à une erreur : reset complet du
 * comptage (comportement historique), ou simple suppression du message avec
 * avertissement, la progression étant préservée.
 */
export async function handleCountingMessage(message: Message, guildId: string, punitiveMode: boolean) {
  const content = message.content.trim();

  // Only process if the message is exactly a number
  if (!/^\d+$/.test(content)) {
    return;
  }

  const num = parseInt(content, 10);
  const gameState = await getOrCreateFunGameState(guildId);
  const nextNumber = gameState.countingCurrent + 1;

  // Rule 1: Incorrect number resets the game
  if (num !== nextNumber) {
    await recordCountingMistake(guildId, message.author.id);
    scheduleCountingStatus(message.client, guildId, message.channelId);
    const locale = await messageLocale(message);
    if (punitiveMode) {
      await resetCounting(guildId);
      publishCountingBroken(message, guildId, gameState.countingCurrent);
      await message.react('❌').catch(() => null);
      await message.reply(m.y1_fun_counting_wrong_reset({ user: `${message.author}`, count: gameState.countingCurrent }, { locale })).catch(() => null);
    } else {
      await warnMistakeWithoutReset(message, m.y1_fun_counting_wrong({ user: `${message.author}`, next: nextNumber }, { locale }));
    }
    return;
  }

  // Rule 2: Same user cannot count twice in a row
  if (gameState.countingLastUserId === message.author.id) {
    await recordCountingMistake(guildId, message.author.id);
    scheduleCountingStatus(message.client, guildId, message.channelId);
    const locale = await messageLocale(message);
    if (punitiveMode) {
      await resetCounting(guildId);
      publishCountingBroken(message, guildId, gameState.countingCurrent);
      await message.react('❌').catch(() => null);
      await message.reply(m.y1_fun_counting_twice_reset({}, { locale })).catch(() => null);
    } else {
      await warnMistakeWithoutReset(message, m.y1_fun_counting_twice({ user: `${message.author}`, next: nextNumber }, { locale }));
    }
    return;
  }

  // Correct count! Update state
  // Conditionné sur la valeur lue : de deux « 42 » postés en même temps, un seul avance le compteur.
  const { count: advanced } = await prisma.funGameState.updateMany({
    where: { guildId, countingCurrent: gameState.countingCurrent },
    data: {
      countingCurrent: nextNumber,
      countingLastUserId: message.author.id,
      countingLastMessageId: message.id,
      countingUpdatedAt: new Date()
    }
  });

  if (advanced === 0) {
    await warnMistakeWithoutReset(message, m.y1_fun_counting_too_slow({ user: `${message.author}` }, { locale: await messageLocale(message) }));
    return;
  }

  await recordCountingSuccess(guildId, message.author.id, nextNumber);
  kotboEventBus.publish('counting:counted', {
    guildId, channelId: message.channelId, userId: message.author.id, before: gameState.countingCurrent, after: nextNumber, timestamp: Date.now(),
  });
  scheduleCountingStatus(message.client, guildId, message.channelId);
  await message.react('✅').catch(() => null);

  // Celebratory milestones
  if (nextNumber % 100 === 0) {
    await message.react('🎉').catch(() => null);
    await message.react('💯').catch(() => null);
    if (!message.channel.isSendable()) {
      return;
    }
    await message.channel.send(m.y1_fun_counting_milestone({ number: nextNumber }, { locale: await messageLocale(message) })).catch(() => null);
  } else if (nextNumber % 10 === 0) {
    await message.react('⭐').catch(() => null);
  }
}

/**
 * Le dernier nombre validé vient d'être supprimé (`content` null) ou modifié :
 * sans rappel, le joueur suivant se tromperait. Une seule alerte par nombre.
 */
export async function handleCountingTampered(message: Message | PartialMessage, guildId: string, content: string | null) {
  const state = await prisma.funGameState.findUnique({
    where: { guildId },
    select: { countingCurrent: true, countingLastMessageId: true },
  });
  if (state?.countingLastMessageId !== message.id) return;
  // Discord signale aussi une modification pour un simple épinglage.
  if (content !== null && /^\d+$/.test(content.trim()) && Number(content) === state.countingCurrent) return;

  const { count: claimed } = await prisma.funGameState.updateMany({
    where: { guildId, countingLastMessageId: message.id },
    data: { countingLastMessageId: null },
  });
  if (claimed === 0 || !message.channel.isSendable()) return;
  const locale = await resolveGuildLocale(guildId, message.guild?.preferredLocale);
  await message.channel
    .send(m.fun_counting_tampered({ count: state.countingCurrent, next: state.countingCurrent + 1 }, { locale }))
    .catch(() => null);
}

const STORY_AUTHORS_SHOWN = 30;
const STORY_TEXT_SHOWN = 3100;

/** Publie l'histoire terminée. Faux si Discord refuse : elle reste alors en cours. */
async function publishStory(message: Message, text: string, authorIds: string[]): Promise<boolean> {
  if (!message.channel.isSendable()) return false;
  const locale = await messageLocale(message);
  const shown = authorIds.slice(0, STORY_AUTHORS_SHOWN).map((id) => `<@${id}>`).join(' ');
  const more = authorIds.length > STORY_AUTHORS_SHOWN ? ` +${authorIds.length - STORY_AUTHORS_SHOWN}` : '';
  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(`📖 ${m.fun_story_title({}, { locale })}`)
    .setDescription(`${text.slice(0, STORY_TEXT_SHOWN)}\n\n-# ${m.fun_story_authors({ authors: `${shown}${more}` }, { locale })}`)
    .setFooter({ text: m.fun_story_footer({ count: storyWordCount(text) }, { locale }) });
  return message.channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).then(() => true, () => false);
}

/**
 * Handles messages in the One Word Story channel.
 */
export async function handleOneWordStoryMessage(message: Message, guildId: string) {
  const content = message.content.trim();
  
  if (!content) return;

  const gameState = await getOrCreateFunGameState(guildId);

  // Validate: exactly one word AND user is not the same as the last one
  const isInvalid = !isStoryWord(content) || gameState.oneWordStoryLastUserId === message.author.id;

  if (isInvalid) {
    await message.delete().catch(() => null);
    if (!message.channel.isSendable()) {
      return;
    }
    const locale = await messageLocale(message);
    const warnMsg = await message.channel.send(m.y1_fun_story_invalid({ user: `${message.author}` }, { locale })).catch(() => null);
    if (warnMsg) {
      setTimeout(() => {
        warnMsg.delete().catch(() => null);
      }, 3000);
    }
    return;
  }

  const story = addStoryWord(gameState.oneWordStoryText, content);
  const authorIds = [...new Set([...gameState.oneWordStoryAuthorIds, message.author.id])];
  const published = story.finished && (await publishStory(message, story.text, authorIds));
  await prisma.funGameState.update({
    where: { guildId },
    data: {
      oneWordStoryLastUserId: message.author.id,
      oneWordStoryText: published ? '' : story.text,
      oneWordStoryAuthorIds: published ? [] : authorIds
    }
  });
}

/**
 * Signale une victoire aux automatisations. Ne lève jamais : un abonné en échec
 * ne doit pas priver le gagnant de sa réponse dans le salon.
 */
function publishGameWon(message: Message, guildId: string, game: FunGameKey, answer: string) {
  try {
    kotboEventBus.publish('fun:game-won', {
      guildId,
      game,
      userId: message.author.id,
      channelId: message.channelId,
      messageId: message.id,
      content: message.content,
      answer,
      timestamp: Date.now(),
    });
  } catch (err) {
    logger.error('Fun', `Publication de la victoire (${game}) impossible pour ${guildId} :`, err);
  }
}

/**
 * Handles messages in the Guess the Number channel.
 */
export async function handleGuessNumberMessage(message: Message, guildId: string, reward: FunReward) {
  const content = message.content.trim();
  
  if (!/^\d+$/.test(content)) {
    return;
  }

  const guess = parseInt(content, 10);
  const gameState = await getOrCreateFunGameState(guildId);
  const target = gameState.guessNumberTarget;

  if (guess < target) {
    await message.react('⬆️').catch(() => null);
  } else if (guess > target) {
    await message.react('⬇️').catch(() => null);
  } else {
    // Winner! Generate new target
    const newTarget = Math.floor(Math.random() * 1000) + 1;
    await prisma.funGameState.update({
      where: { guildId },
      data: {
        guessNumberTarget: newTarget
      }
    });

    await message.react('🎉').catch(() => null);
    const locale = await messageLocale(message);
    const gains = await rewardGameWin(message, guildId, 'guess_number', reward, locale);
    await message.reply(`${m.y1_fun_guess_won({ user: `${message.author}`, target }, { locale })}${gains}`).catch(() => null);
    publishGameWon(message, guildId, 'guess_number', String(target));
  }
}

/**
 * Resets the word chain game.
 */
export async function resetWordChain(guildId: string) {
  const [, state] = await prisma.$transaction([
    prisma.funWordChainWord.deleteMany({ where: { guildId } }),
    prisma.funGameState.upsert({
      where: { guildId },
      create: {
        guildId,
        guessNumberTarget: Math.floor(Math.random() * 1000) + 1
      },
      update: {
        wordChainLastWord: null,
        wordChainLastUserId: null,
        wordChainLength: 0
      }
    }),
  ]);
  return state;
}

/**
 * Handles messages in the Word Chain channel : chaque mot doit commencer par
 * la dernière lettre du précédent, posé par quelqu'un d'autre. Un mot déjà
 * joué est refusé sans jamais casser la chaîne : personne ne les retient tous.
 *
 * `punitiveMode` détermine ce qui arrive à une erreur, comme pour le comptage.
 */
export async function handleWordChainMessage(message: Message, guildId: string, punitiveMode: boolean) {
  const content = message.content.trim();

  // La discussion est laissée tranquille, comme pour le comptage.
  const word = chainWord(content);
  if (!word) return;

  const gameState = await getOrCreateFunGameState(guildId);
  const expected = requiredLetter(gameState.wordChainLastWord);

  const sameUserTwice = gameState.wordChainLastUserId === message.author.id;
  const wrongLetter = expected !== null && word[0] !== expected;

  if (sameUserTwice || wrongLetter) {
    const locale = await messageLocale(message);
    const letter = expected?.toUpperCase() ?? '';
    if (punitiveMode) {
      await resetWordChain(guildId);
      await message.react('❌').catch(() => null);
      const reason = sameUserTwice
        ? m.y1_fun_chain_twice_formal({}, { locale })
        : m.y1_fun_chain_letter({ letter }, { locale });
      await message.reply(m.y1_fun_chain_broken({ user: `${message.author}`, reason, count: gameState.wordChainLength, record: gameState.wordChainRecord }, { locale })).catch(() => null);
    } else {
      const reason = sameUserTwice
        ? m.y1_fun_chain_twice_casual({}, { locale })
        : m.y1_fun_chain_letter({ letter }, { locale });
      await warnMistakeWithoutReset(message, m.y1_fun_chain_wrong({ user: `${message.author}`, reason }, { locale }));
    }
    return;
  }

  const { count: isNew } = await prisma.funWordChainWord.createMany({ data: [{ guildId, word }], skipDuplicates: true });
  if (isNew === 0) {
    await warnMistakeWithoutReset(message, m.fun_chain_repeated({ user: `${message.author}`, word: content }, { locale: await messageLocale(message) }));
    return;
  }

  const length = gameState.wordChainLength + 1;
  await prisma.funGameState.update({
    where: { guildId },
    data: {
      wordChainLastWord: content,
      wordChainLastUserId: message.author.id,
      wordChainLength: length,
      wordChainRecord: Math.max(gameState.wordChainRecord, length)
    }
  });
  await recordGamePoint(guildId, message.author.id, 'word_chain');

  await message.react('✅').catch(() => null);
}

/**
 * Tire un rébus parmi ceux du staff et, si le serveur le garde, ceux fournis.
 * Le rébus en cours est écarté quand il reste un autre choix : sinon la bonne
 * réponse qu'on vient de donner resservirait aussitôt.
 */
async function pickEmojiRiddle(guildId: string, currentEmojis: string | null, discordLocale?: string | null): Promise<Riddle> {
  const [locale, guild, custom] = await Promise.all([
    resolveGuildLocale(guildId, discordLocale),
    prisma.guild.findUnique({ where: { id: guildId }, select: { funEmojiRiddleUseDefaults: true } }),
    prisma.funEmojiRiddle.findMany({ where: { guildId }, select: { emojis: true, answers: true } }),
  ]);

  let pool = custom.filter((r) => r.answers.length > 0);
  if (guild?.funEmojiRiddleUseDefaults !== false || pool.length === 0) {
    pool = [...pool, ...defaultRiddles(locale)];
  }

  const others = pool.filter((r) => r.emojis !== currentEmojis);
  const candidates = others.length > 0 ? others : pool;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

/**
 * Génère un nouveau rébus emoji.
 */
export async function resetEmojiRiddle(guildId: string, discordLocale?: string | null) {
  const current = await prisma.funGameState.findUnique({ where: { guildId }, select: { emojiRiddleEmojis: true } });
  const riddle = await pickEmojiRiddle(guildId, current?.emojiRiddleEmojis ?? null, discordLocale);
  return prisma.funGameState.upsert({
    where: { guildId },
    create: {
      guildId,
      guessNumberTarget: Math.floor(Math.random() * 1000) + 1,
      emojiRiddleEmojis: riddle.emojis,
      emojiRiddleAnswer: JSON.stringify(riddle.answers),
      emojiRiddleStartedAt: new Date()
    },
    update: {
      emojiRiddleEmojis: riddle.emojis,
      emojiRiddleAnswer: JSON.stringify(riddle.answers),
      emojiRiddleStartedAt: new Date()
    }
  });
}

export function riddleAnswers(stored: string | null | undefined): string[] {
  try {
    return JSON.parse(stored ?? '[]');
  } catch {
    return [];
  }
}

export function riddleButtons(locale: BotLocale) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('funriddle:hint').setStyle(ButtonStyle.Secondary).setLabel(m.fun_riddle_btn_hint({}, { locale })),
    new ButtonBuilder().setCustomId('funriddle:skip').setStyle(ButtonStyle.Secondary).setLabel(m.fun_riddle_btn_skip({}, { locale })),
  );
}

const RIDDLE_SKIP_DELAY_MS = 5 * 60 * 1000;

type SkipResult =
  | { ok: true; clue: string; answer: string; next: string }
  | { ok: false; readyAt: number };

/** Passe le rébus en cours, une fois que le salon a eu le temps de chercher. */
export async function skipEmojiRiddle(guildId: string, discordLocale?: string | null): Promise<SkipResult> {
  const state = await getOrCreateFunGameState(guildId);
  const readyAt = (state.emojiRiddleStartedAt?.getTime() ?? 0) + RIDDLE_SKIP_DELAY_MS;
  if (readyAt > Date.now()) return { ok: false, readyAt };
  const next = await resetEmojiRiddle(guildId, discordLocale);
  return {
    ok: true,
    clue: state.emojiRiddleEmojis ?? '',
    answer: riddleAnswers(state.emojiRiddleAnswer)[0] ?? '',
    next: next.emojiRiddleEmojis ?? '',
  };
}

/**
 * Publie le rébus en cours dans son salon : l'indice n'est stocké qu'en base,
 * les joueurs ne le voient que par ce message.
 */
export async function announceEmojiRiddle(client: Client, channelId: string, emojis: string, locale?: BotLocale) {
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.isSendable()) return;
  const guild = 'guild' in channel ? channel.guild : null;
  const lang = locale ?? (await resolveGuildLocale(guild?.id, guild?.preferredLocale));
  await channel.send({ content: m.y1_fun_riddle_new({ emojis }, { locale: lang }), components: [riddleButtons(lang)] }).catch(() => null);
}

/**
 * Handles messages in the Emoji Riddle channel. Sans pénalité en cas
 * d'erreur : on laisse le salon deviner librement, comme pour le nombre
 * mystère.
 */
export async function handleEmojiRiddleMessage(message: Message, guildId: string, reward: FunReward) {
  const content = message.content.trim();
  if (!content) return;

  let gameState = await getOrCreateFunGameState(guildId);
  if (!gameState.emojiRiddleEmojis || !gameState.emojiRiddleAnswer) {
    gameState = await resetEmojiRiddle(guildId, message.guild?.preferredLocale);
    if (gameState.emojiRiddleEmojis) {
      await announceEmojiRiddle(message.client, message.channelId, gameState.emojiRiddleEmojis);
    }
    return;
  }

  const answers = riddleAnswers(gameState.emojiRiddleAnswer);
  if (answers.length === 0) return;

  const guess = normalizeAnswer(content);
  const isCorrect = answers.some((a) => normalizeAnswer(a) === guess);
  if (!isCorrect) return;

  const previousClue = gameState.emojiRiddleEmojis;
  const nextState = await resetEmojiRiddle(guildId, message.guild?.preferredLocale);
  await message.react('🎉').catch(() => null);
  const locale = await messageLocale(message);
  const gains = await rewardGameWin(message, guildId, 'emoji_riddle', reward, locale);
  const won = m.y1_fun_riddle_won({ user: `${message.author}`, clue: previousClue, answer: answers[0], next: nextState.emojiRiddleEmojis ?? '' }, { locale });
  await message.reply({ content: `${won}${gains}`, components: [riddleButtons(locale)] }).catch(() => null);
  publishGameWon(message, guildId, 'emoji_riddle', answers[0]);
}

/**
 * Handles messages in the Never Say Yes/No channel : tout message contenant
 * « oui », « non » ou une variante est supprimé, et compté à son auteur.
 */
export async function handleNeverSayMessage(message: Message, guildId: string) {
  const locale = await messageLocale(message);
  if (!saysYesOrNo(message.content, locale)) return;

  await message.delete().catch(() => null);
  const count = await recordGamePoint(guildId, message.author.id, 'never_say');
  if (!message.channel.isSendable()) return;
  const warnMsg = await message.channel.send(m.y1_fun_never_say({ user: `${message.author}`, count }, { locale })).catch(() => null);
  if (warnMsg) {
    setTimeout(() => {
      warnMsg.delete().catch(() => null);
    }, 3000);
  }
}

// Au-delà d'Extended_Pictographic : emojis du serveur (<:nom:id>), teintes de
// peau, drapeaux (indicateurs régionaux, et balises pour l'Écosse ou le pays
// de Galles) et touches numérotées.
const CUSTOM_EMOJI = '<a?:\\w{2,32}:\\d{17,20}>';
const EMOJI_ONLY_PATTERN = new RegExp(
  `^(?:${CUSTOM_EMOJI}|\\p{Extended_Pictographic}|\\p{Emoji_Modifier}|\\p{Regional_Indicator}|[0-9#*]\\uFE0F?\\u20E3|[\\u{E0020}-\\u{E007F}]|\\u200D|\\uFE0F|\\s)+$`,
  'u',
);
const HAS_EMOJI_PATTERN = new RegExp(
  `${CUSTOM_EMOJI}|\\p{Extended_Pictographic}|\\p{Regional_Indicator}|\\u20E3`,
  'u',
);

/**
 * Handles messages in the Emoji Only channel : tout message contenant autre
 * chose que des emojis est supprimé.
 */
export async function handleEmojiOnlyMessage(message: Message) {
  const content = message.content;
  if (!content.trim()) return; // messages sans texte (pièces jointes...) laissés tranquilles

  if (EMOJI_ONLY_PATTERN.test(content) && HAS_EMOJI_PATTERN.test(content)) return;

  await message.delete().catch(() => null);
  if (!message.channel.isSendable()) return;
  const locale = await messageLocale(message);
  const warnMsg = await message.channel.send(m.y1_fun_emoji_only({ user: `${message.author}` }, { locale })).catch(() => null);
  if (warnMsg) {
    setTimeout(() => {
      warnMsg.delete().catch(() => null);
    }, 3000);
  }
}
