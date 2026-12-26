import { MessageFlags, type ButtonInteraction } from 'discord.js';
import prisma from '../../utils/db.js';
import { getCachedGuild } from '../../utils/cache.js';
import { getEffectiveLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { runInChannelOrder } from './funChannelQueue.js';
import { riddleHint } from './funRules.js';
import { riddleAnswers, riddleButtons, skipEmojiRiddle } from './funService.js';

/** Boutons « Indice » et « Passer » sous un rébus. Ils valent pour le rébus en cours, même depuis un ancien message. */
export async function handleRiddleButton(interaction: ButtonInteraction): Promise<void> {
  const { guildId, channelId } = interaction;
  if (!guildId) return;
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const locale = await getEffectiveLocale(interaction);

  const [enabled, guild] = await Promise.all([isModuleEnabled(guildId, 'fun'), getCachedGuild(guildId)]);
  if (!enabled || guild?.funEmojiRiddleChannelId !== channelId) {
    await interaction.editReply(m.fun_riddle_off({}, { locale }));
    return;
  }

  if (interaction.customId === 'funriddle:hint') {
    const state = await prisma.funGameState.findUnique({ where: { guildId } });
    const [answer] = riddleAnswers(state?.emojiRiddleAnswer);
    await interaction.editReply(answer && state?.emojiRiddleEmojis
      ? m.fun_riddle_hint({ clue: state.emojiRiddleEmojis, hint: riddleHint(answer) }, { locale })
      : m.fun_riddle_off({}, { locale }));
    return;
  }

  // Dans la file du salon : une bonne réponse déjà reçue passe avant.
  await runInChannelOrder(channelId, async () => {
    const skipped = await skipEmojiRiddle(guildId, interaction.guildLocale);
    if (!skipped.ok) {
      await interaction.editReply(m.fun_riddle_skip_wait({ when: `<t:${Math.ceil(skipped.readyAt / 1000)}:R>` }, { locale }));
      return;
    }
    const { clue, answer, next } = skipped;
    if (interaction.channel?.isSendable()) {
      await interaction.channel.send({
        content: m.fun_riddle_skipped({ user: `${interaction.user}`, clue, answer, next }, { locale }),
        components: [riddleButtons(locale)],
        allowedMentions: { parse: [] },
      });
    }
    await interaction.editReply(m.fun_riddle_skip_done({}, { locale }));
  });
}
