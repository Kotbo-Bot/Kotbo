import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import type { DiscordButtonLook } from '@kotbo/shared';
import { actionRows, memberGroup } from '../../utils/actionMenu.js';
import { toDiscordButtonStyle } from '../../utils/discordButtonStyle.js';
import { resolveEmojiShortcodes } from '../../utils/emojis.js';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

export const LOTTERY_PREFIX = 'lottery:';
export const BUY_ACTION = 'buy';
export const PICK_ACTION = 'pick';
export const MINE_ACTION = 'mine';
/** Boutons du salon des demandes : `lottery:accept:<loterie>:<demande>`. */
export const ACCEPT_ACTION = 'accept';
export const REJECT_ACTION = 'reject';

const BUTTON_LABEL_MAX = 80;

/** Offre prête à afficher ; `label` dit son prix réel, quel que soit l'habillage du bouton. */
export interface OfferButton { label: string; free: boolean; look?: DiscordButtonLook }

export const lotteryActionId = (action: string, lotteryId: string, target?: string | number): string =>
  `${LOTTERY_PREFIX}${action}:${lotteryId}${target === undefined ? '' : `:${target}`}`;

/**
 * Bouton habillé par le staff : chaque réglage absent garde la valeur par défaut. Le texte
 * est coupé à la limite de Discord, qui refuserait sinon tout le message.
 */
function lookedButton(customId: string, look: DiscordButtonLook | undefined, fallback: { label: string; style: ButtonStyle }): ButtonBuilder {
  const button = new ButtonBuilder()
    .setCustomId(customId)
    .setLabel((look?.label ?? fallback.label).slice(0, BUTTON_LABEL_MAX))
    .setStyle(look?.style ? toDiscordButtonStyle(look.style) : fallback.style);
  if (look?.emoji) button.setEmoji(resolveEmojiShortcodes(look.emoji));
  return button;
}

const offerButtons = (lotteryId: string, offers: OfferButton[]): ButtonBuilder[] => offers.map((offer, index) =>
  lookedButton(lotteryActionId(BUY_ACTION, lotteryId, index), offer.look, {
    label: offer.label,
    style: offer.free ? ButtonStyle.Success : ButtonStyle.Primary,
  }));

/** Un bouton par offre, en réponse privée à « Prendre des tickets ». Une rangée en tient cinq, autant que d'offres possibles. */
export const lotteryOfferRows = (lotteryId: string, offers: OfferButton[]): ActionRowBuilder<ButtonBuilder>[] =>
  [new ActionRowBuilder<ButtonBuilder>().addComponents(...offerButtons(lotteryId, offers))];

/** Actions d'une loterie ouverte : deux offres tiennent en boutons, au-delà le choix se fait en réponse privée. */
export function lotteryActionRows(lotteryId: string, offers: OfferButton[], mineLook: DiscordButtonLook | undefined, locale: BotLocale) {
  const mineId = lotteryActionId(MINE_ACTION, lotteryId);
  const mineLabel = m.lottery_button_mine({}, { locale });
  const mine = lookedButton(mineId, mineLook, { label: mineLabel, style: ButtonStyle.Secondary });

  if (offers.length === 2) {
    return actionRows(offerButtons(lotteryId, offers), [memberGroup(locale, [{ id: mineId, label: mineLook?.label ?? mineLabel }])]);
  }
  if (offers.length > 2) {
    const pick = new ButtonBuilder()
      .setCustomId(lotteryActionId(PICK_ACTION, lotteryId))
      .setLabel(m.lottery_button_pick({}, { locale }))
      .setStyle(ButtonStyle.Primary);
    return actionRows([pick, mine], []);
  }
  return actionRows([...offerButtons(lotteryId, offers), mine], []);
}
