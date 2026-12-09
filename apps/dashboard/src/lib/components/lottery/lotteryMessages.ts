/**
 * Textes des refus de validation des loteries, partagés par le formulaire et la
 * traduction des codes d'erreur de l'API : les deux appliquent les mêmes règles.
 */
import {
  DISCORD_BUTTON_EMOJI_MAX,
  DISCORD_BUTTON_LABEL_MAX,
  LOTTERY_APPEARANCE_ERRORS,
  LOTTERY_DESCRIPTION_MAX,
  LOTTERY_DETAILS_ERRORS,
  LOTTERY_DURATION_MINUTES,
  LOTTERY_ITEM_QUANTITY,
  LOTTERY_MAX_TICKETS_PER_MEMBER,
  LOTTERY_MAX_TICKETS_TOTAL,
  LOTTERY_OFFER_LABEL_MAX,
  LOTTERY_OFFERS_MAX,
  LOTTERY_OFFER_COINS,
  LOTTERY_OFFER_ERRORS,
  LOTTERY_OFFER_TICKETS,
  LOTTERY_PRIZES_MAX,
  LOTTERY_PRIZE_COINS,
  LOTTERY_PRIZE_ERRORS,
  LOTTERY_PRIZE_LABEL_MAX,
  LOTTERY_PUBLISH_BLOCKERS,
  LOTTERY_REQUIRED_ROLES_MAX,
  LOTTERY_TITLE_MAX,
  lotteryErrorCode,
  type LotteryAppearanceError,
  type LotteryDetailsError,
  type LotteryOfferError,
  type LotteryPrizeError,
  type LotteryPublishBlocker,
} from '@kotbo/shared';
import { m, dateLocale } from '../../i18n';

const number = (value: number) => value.toLocaleString(dateLocale());

export const LOTTERY_DETAILS_MESSAGES: Record<LotteryDetailsError, () => string> = {
  BAD_TITLE: () => m.lot_error_title({ max: LOTTERY_TITLE_MAX }),
  BAD_DESCRIPTION: () => m.lot_error_description({ max: number(LOTTERY_DESCRIPTION_MAX) }),
  BAD_END_DATE: () => m.lot_error_end_date(),
  END_TOO_SOON: () => m.lot_error_end_too_soon({ min: LOTTERY_DURATION_MINUTES.min }),
  END_TOO_FAR: () => m.lot_error_end_too_far({ days: Math.floor(LOTTERY_DURATION_MINUTES.max / (24 * 60)) }),
  BAD_MAX_TICKETS: () => m.lot_error_max_tickets({ max: number(LOTTERY_MAX_TICKETS_PER_MEMBER.max) }),
  BAD_MAX_TOTAL: () => m.lot_error_max_total({ max: number(LOTTERY_MAX_TICKETS_TOTAL.max) }),
  BAD_REQUIRED_ROLES: () => m.lot_error_required_roles({ max: LOTTERY_REQUIRED_ROLES_MAX }),
};

export const LOTTERY_OFFER_MESSAGES: Record<LotteryOfferError, () => string> = {
  OFFERS_NOT_ARRAY: () => m.lot_error_offer_invalid(),
  TOO_MANY_OFFERS: () => m.lot_error_offers_too_many({ max: LOTTERY_OFFERS_MAX }),
  BAD_OFFER_KIND: () => m.lot_error_offer_invalid(),
  BAD_OFFER_TICKETS: () => m.lot_error_offer_tickets({ max: LOTTERY_OFFER_TICKETS.max }),
  BAD_OFFER_COINS: () => m.lot_error_offer_coins({ max: number(LOTTERY_OFFER_COINS.max) }),
  BAD_OFFER_ITEM: () => m.lot_error_offer_item(),
  BAD_OFFER_QUANTITY: () => m.lot_error_quantity({ max: number(LOTTERY_ITEM_QUANTITY.max) }),
  BAD_OFFER_LABEL: () => m.lot_error_offer_label({ max: LOTTERY_OFFER_LABEL_MAX }),
  BAD_OFFER_BUTTON: () => m.lot_error_button({ max: DISCORD_BUTTON_LABEL_MAX, emojiMax: DISCORD_BUTTON_EMOJI_MAX }),
  DUPLICATE_OFFER: () => m.lot_error_offer_duplicate(),
  TOO_MANY_FREE_OFFERS: () => m.lot_error_offers_free(),
};

export const LOTTERY_PRIZE_MESSAGES: Record<LotteryPrizeError, () => string> = {
  PRIZES_NOT_ARRAY: () => m.lot_error_prize_invalid(),
  TOO_MANY_PRIZES: () => m.lot_error_prizes_too_many({ max: LOTTERY_PRIZES_MAX }),
  BAD_PRIZE_KIND: () => m.lot_error_prize_invalid(),
  BAD_PRIZE_COINS: () => m.lot_error_prize_coins({ max: number(LOTTERY_PRIZE_COINS.max) }),
  BAD_PRIZE_ITEM: () => m.lot_error_prize_item(),
  BAD_PRIZE_QUANTITY: () => m.lot_error_quantity({ max: number(LOTTERY_ITEM_QUANTITY.max) }),
  BAD_PRIZE_ROLE: () => m.lot_error_prize_role(),
  BAD_PRIZE_LABEL: () => m.lot_error_prize_label({ max: LOTTERY_PRIZE_LABEL_MAX }),
};

export const LOTTERY_APPEARANCE_MESSAGES: Record<LotteryAppearanceError, () => string> = {
  BAD_APPEARANCE: () => m.lot_error_appearance(),
  BAD_EMBED_COLOR: () => m.lot_error_embed_color(),
  BAD_IMAGE_URL: () => m.lot_error_image_url(),
  BAD_MINE_BUTTON: () => m.lot_error_button({ max: DISCORD_BUTTON_LABEL_MAX, emojiMax: DISCORD_BUTTON_EMOJI_MAX }),
};

export const LOTTERY_PUBLISH_MESSAGES: Record<LotteryPublishBlocker, () => string> = {
  NO_CHANNEL: () => m.lot_blocker_no_channel(),
  NO_OFFER: () => m.lot_blocker_no_offer(),
  NO_PRIZE: () => m.lot_blocker_no_prize(),
  END_TOO_SOON: () => LOTTERY_DETAILS_MESSAGES.END_TOO_SOON(),
};

/**
 * Codes `lot_*` que la route des loteries peut renvoyer, avec leur texte. Les codes de
 * validation sont dérivés des listes de `@kotbo/shared`, comme côté API.
 */
export const LOTTERY_API_CODE_MESSAGES: Array<[string, () => string]> = [
  ...LOTTERY_DETAILS_ERRORS.map((error): [string, () => string] => [lotteryErrorCode(error), LOTTERY_DETAILS_MESSAGES[error]]),
  ...LOTTERY_OFFER_ERRORS.map((error): [string, () => string] => [lotteryErrorCode(error), LOTTERY_OFFER_MESSAGES[error]]),
  ...LOTTERY_PRIZE_ERRORS.map((error): [string, () => string] => [lotteryErrorCode(error), LOTTERY_PRIZE_MESSAGES[error]]),
  ...LOTTERY_APPEARANCE_ERRORS.map((error): [string, () => string] => [lotteryErrorCode(error), LOTTERY_APPEARANCE_MESSAGES[error]]),
  // `END_TOO_SOON` est aussi un refus de publication : son code vient déjà des détails.
  ...LOTTERY_PUBLISH_BLOCKERS
    .filter((blocker) => blocker !== 'END_TOO_SOON')
    .map((blocker): [string, () => string] => [lotteryErrorCode(blocker), LOTTERY_PUBLISH_MESSAGES[blocker]]),
  [lotteryErrorCode('NOT_DRAFT'), () => m.api_err_lot_not_draft()],
  [lotteryErrorCode('CHANNEL_UNAVAILABLE'), () => m.api_err_lot_channel_unavailable()],
  ['lot_forbidden', () => m.api_err_forbidden()],
  ['lot_bad_channel', () => m.api_err_lot_bad_channel()],
  ['lot_unknown_item', () => m.api_err_lot_unknown_item()],
  ['lot_bad_role', () => m.api_err_lot_bad_role()],
  ['lot_not_found', () => m.api_err_lot_not_found()],
  ['lot_not_editable', () => m.api_err_lot_not_editable()],
  ['lot_offers_locked', () => m.api_err_lot_offers_locked()],
  ['lot_not_deletable', () => m.api_err_lot_not_deletable()],
  ['lot_not_open', () => m.api_err_lot_not_open()],
  ['lot_not_custom', () => m.api_err_lot_not_custom()],
  ['lot_request_not_pending', () => m.api_err_lot_request_not_pending()],
  ['lot_request_limit', () => m.api_err_lot_request_limit()],
  ['lot_request_sold_out', () => m.api_err_lot_request_sold_out()],
  ['lot_winner_not_pending', () => m.api_err_lot_winner_not_pending()],
  ['lot_no_candidate', () => m.api_err_lot_no_candidate()],
  ['lot_bad_member', () => m.api_err_lot_bad_member()],
];
