/**
 * Boutons des cartes AegisAI. Le droit de modérer est vérifié par
 * l'aiguilleur des interactions avant d'arriver ici.
 */
import { MessageFlags } from 'discord.js';
import type { ActionInteraction } from '../../../utils/actionMenu.js';
import { resolveGuildLocale, type BotLocale } from '../../../utils/i18n.js';
import * as m from '../../../lib/paraglide/messages.js';
import { parseAegisButton } from './aegisAlerts.js';
import { confirmDetection, dismissDetection, unslowDetection } from './aegisActions.js';

const DONE: Record<string, (locale: BotLocale) => string> = {
  confirm: (locale) => m.y3_aegisbtn_confirm({}, { locale }),
  dismiss: (locale) => m.y3_aegisbtn_dismiss({}, { locale }),
  unslow: (locale) => m.y3_aegisbtn_unslow({}, { locale }),
};

export async function handleAegisButton(interaction: ActionInteraction): Promise<void> {
  const route = parseAegisButton(interaction.customId);
  if (!route || !interaction.guild) return;
  // La décision peut prendre quelques secondes (sanction, retrait) : on
  // accuse réception tout de suite.
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

  const actor = { id: interaction.user.id, tag: interaction.user.tag };
  const result =
    route.action === 'confirm'
      ? await confirmDetection(interaction.client, interaction.guild, route.detectionId, actor)
      : route.action === 'dismiss'
        ? await dismissDetection(interaction.guild, route.detectionId, actor)
        : await unslowDetection(interaction.guild, route.detectionId, actor);

  await interaction.editReply({ content: result.ok ? DONE[route.action]!(await resolveGuildLocale(interaction.guild.id, interaction.guild.preferredLocale)) : `❌ ${result.error}` });
}
