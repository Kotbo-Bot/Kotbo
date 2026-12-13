import { MessageFlags, type ButtonInteraction, type Client } from 'discord.js';
import { BUTTON_CLICK_EVENT } from '@kotbo/shared';
import { isModuleEnabled } from '../../core/moduleGate.js';
import { logger } from '../../../utils/logger.js';
import { CLICK_FAILED, clickFeedback, resolveWorkflowButton, runClickOnce } from './buttons.js';
import { dispatchEvent, type WorkflowRunResult } from './workflowService.js';

/**
 * Attente maximale des automatisations avant de répondre. Bien en deçà des
 * 15 minutes de validité du jeton d'interaction : au-delà, le membre ne
 * saurait pas si son clic a compté.
 */
const CLICK_WAIT_MS = 10_000;

const NO_MENTIONS = { parse: [] as never[] };

/**
 * Clic sur un bouton posé par une automatisation.
 *
 * Discord exige un accusé en moins de 3 secondes : on le donne avant toute
 * lecture, en privé. Les automatisations « Clic sur un bouton » sont lancées
 * ici plutôt que par le bus, pour connaître leur issue : la réponse prévue
 * n'est montrée que si elles ont réussi.
 */
export async function handleWorkflowButtonClick(interaction: ButtonInteraction, client: Client): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const answer = (content: string) => interaction.editReply({ content, allowedMentions: NO_MENTIONS });

  try {
    const button = await resolveWorkflowButton(guildId, interaction.customId);
    if (!button) {
      await answer('Ce bouton n\'est plus disponible.');
      return;
    }
    if (!(await isModuleEnabled(guildId, 'workflows'))) {
      await answer('Les automatisations sont désactivées sur ce serveur.');
      return;
    }

    const results = await runClickOnce(
      `${interaction.message.id}:${interaction.user.id}`,
      () => dispatchEvent(client, guildId, BUTTON_CLICK_EVENT, {
        guildId,
        userId: interaction.user.id,
        channelId: interaction.channelId,
        messageId: interaction.message.id,
        buttonKey: button.key,
        buttonLabel: button.label,
        timestamp: Date.now(),
      }).catch((error): WorkflowRunResult[] => {
        // Rattrapé ici et non plus bas : passé le délai, plus personne n'attend ce lancement.
        logger.error('Workflow', `Lancement du clic ${interaction.customId} en échec :`, error);
        return ['failed'];
      }),
      CLICK_WAIT_MS,
    );

    const feedback = clickFeedback(results, button.reply);
    if (feedback) await answer(feedback);
    else await interaction.deleteReply();
  } catch (error) {
    logger.error('Workflow', `Clic sur le bouton ${interaction.customId} en échec :`, error);
    await answer(CLICK_FAILED).catch(() => undefined);
  }
}
