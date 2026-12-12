/**
 * Loteries organisées par le staff : règles partagées entre le bot et le dashboard.
 *
 * Une loterie liste des offres de tickets (« 100 pièces = 1 ticket », « 1 Épée = 2
 * tickets ») et des lots classés par rang. À l'échéance, chaque ticket vaut une chance,
 * et un membre ne remporte qu'un lot : une fois tiré, il sort du tirage.
 *
 * Le formulaire et l'API valident avec les mêmes fonctions : la page ne peut pas
 * proposer ce que l'API refuserait ensuite.
 */
import {
  readDiscordButtonLook,
  readEmbedColor,
  readEmbedImageUrl,
  type DiscordButtonLook,
} from '../discordAppearance.js';

export const LOTTERY_TITLE_MAX = 80;
export const LOTTERY_DESCRIPTION_MAX = 1000;
/** Une offre = un bouton, et une rangée Discord en tient cinq. */
export const LOTTERY_OFFERS_MAX = 5;
export const LOTTERY_PRIZES_MAX = 10;
export const LOTTERY_PRIZE_LABEL_MAX = 100;
/** Billet d'entrée libre (« 5 diamants Minecraft ») : il tient sur un bouton avec ses tickets. */
export const LOTTERY_OFFER_LABEL_MAX = 60;
/** Rôles dont l'un est demandé pour participer ; aucun = loterie ouverte à tous. */
export const LOTTERY_REQUIRED_ROLES_MAX = 10;
export const LOTTERY_OFFER_TICKETS = { min: 1, max: 100 } as const;
export const LOTTERY_OFFER_COINS = { min: 1, max: 1_000_000 } as const;
export const LOTTERY_ITEM_QUANTITY = { min: 1, max: 1000 } as const;
export const LOTTERY_PRIZE_COINS = { min: 1, max: 10_000_000 } as const;
/** Tickets max par membre ; 0 = sans limite. */
export const LOTTERY_MAX_TICKETS_PER_MEMBER = { min: 0, max: 10_000 } as const;
/** Tickets en jeu dans toute la loterie, facultatif : une fois atteint, plus rien ne se vend. */
export const LOTTERY_MAX_TICKETS_TOTAL = { min: 1, max: 1_000_000 } as const;
/** Durée entre maintenant et le tirage : assez pour que les membres voient passer l'annonce. */
export const LOTTERY_DURATION_MINUTES = { min: 5, max: 90 * 24 * 60 } as const;
/** Durée proposée à une nouvelle loterie. */
export const LOTTERY_DEFAULT_DURATION_MINUTES = 7 * 24 * 60;
/** Reprises d'un lot non remis (rôle refusé par Discord, erreur passagère) avant abandon. */
export const LOTTERY_PAYOUT_MAX_ATTEMPTS = 5;

export const LOTTERY_STATUSES = ['DRAFT', 'OPEN', 'DRAWN', 'CANCELLED'] as const;
export type LotteryStatus = (typeof LOTTERY_STATUSES)[number];

/**
 * Offre de tickets. `FREE` : gratuite, une fois par membre. `CUSTOM` : billet payé hors de
 * Discord (jeu externe…), décrit en texte libre ; le membre en fait la demande et le staff
 * la valide avant que les tickets comptent.
 */
export type LotteryOfferTerms =
  | { kind: 'COINS'; coins: number; tickets: number }
  | { kind: 'ITEM'; itemId: string; quantity: number; tickets: number }
  | { kind: 'FREE'; tickets: number }
  | { kind: 'CUSTOM'; label: string; tickets: number };

/**
 * Offre de tickets avec l'apparence de son bouton. `button` absent : texte tiré de l'offre
 * (« 100 pièces → 1 ticket »), vert pour l'offre gratuite, bleu pour les autres.
 */
export type LotteryOffer = LotteryOfferTerms & { button?: DiscordButtonLook };

/**
 * Apparence de l'annonce d'une loterie ouverte. Chaque réglage absent garde la valeur par
 * défaut : couleur du bot, pas d'image, bouton « Mes tickets » gris.
 */
export type LotteryAppearance = {
  embedColor?: string;
  imageUrl?: string;
  mineButton?: DiscordButtonLook;
};

/** Lot d'un rang. `CUSTOM` : lot libre, le bot désigne le gagnant et le staff le remet. */
export type LotteryPrize =
  | { kind: 'COINS'; coins: number }
  | { kind: 'ITEM'; itemId: string; quantity: number }
  | { kind: 'ROLE'; roleId: string }
  | { kind: 'CUSTOM'; label: string };

export const LOTTERY_OFFER_ERRORS = [
  'OFFERS_NOT_ARRAY',
  'TOO_MANY_OFFERS',
  'BAD_OFFER_KIND',
  'BAD_OFFER_TICKETS',
  'BAD_OFFER_COINS',
  'BAD_OFFER_ITEM',
  'BAD_OFFER_QUANTITY',
  'BAD_OFFER_LABEL',
  'BAD_OFFER_BUTTON',
  'DUPLICATE_OFFER',
  'TOO_MANY_FREE_OFFERS',
] as const;
export type LotteryOfferError = (typeof LOTTERY_OFFER_ERRORS)[number];

export const LOTTERY_PRIZE_ERRORS = [
  'PRIZES_NOT_ARRAY',
  'TOO_MANY_PRIZES',
  'BAD_PRIZE_KIND',
  'BAD_PRIZE_COINS',
  'BAD_PRIZE_ITEM',
  'BAD_PRIZE_QUANTITY',
  'BAD_PRIZE_ROLE',
  'BAD_PRIZE_LABEL',
] as const;
export type LotteryPrizeError = (typeof LOTTERY_PRIZE_ERRORS)[number];

export const LOTTERY_DETAILS_ERRORS = [
  'BAD_TITLE',
  'BAD_DESCRIPTION',
  'BAD_END_DATE',
  'END_TOO_SOON',
  'END_TOO_FAR',
  'BAD_MAX_TICKETS',
  'BAD_MAX_TOTAL',
  'BAD_REQUIRED_ROLES',
] as const;
export type LotteryDetailsError = (typeof LOTTERY_DETAILS_ERRORS)[number];

export const LOTTERY_APPEARANCE_ERRORS = ['BAD_APPEARANCE', 'BAD_EMBED_COLOR', 'BAD_IMAGE_URL', 'BAD_MINE_BUTTON'] as const;
export type LotteryAppearanceError = (typeof LOTTERY_APPEARANCE_ERRORS)[number];

export const LOTTERY_PUBLISH_BLOCKERS = ['NO_CHANNEL', 'NO_OFFER', 'NO_PRIZE', 'END_TOO_SOON'] as const;
export type LotteryPublishBlocker = (typeof LOTTERY_PUBLISH_BLOCKERS)[number];

export type LotteryPurchaseBlocker = 'CLOSED' | 'SOLD_OUT' | 'LIMIT_REACHED';

/**
 * Code d'erreur renvoyé par l'API pour une erreur de validation ou un refus de publication :
 * `BAD_TITLE` devient `lot_bad_title`. Le dashboard traduit chacun.
 */
export function lotteryErrorCode(error: string): string {
  return `lot_${error.toLowerCase()}`;
}

export interface LotteryDetails {
  title: string;
  description: string;
  endsAt: Date;
  maxTicketsPerMember: number;
  /** Plafond de tickets de toute la loterie ; `null` = sans limite. */
  maxTickets: number | null;
  requiredRoleIds: string[];
}

const MINUTE_MS = 60 * 1000;

function isIntIn(value: unknown, range: { min: number; max: number }): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= range.min && value <= range.max;
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function readOfferTerms(item: Record<string, unknown> | null): LotteryOfferTerms | LotteryOfferError {
  const tickets = item?.tickets;
  if (item?.kind === 'COINS') {
    if (!isIntIn(tickets, LOTTERY_OFFER_TICKETS)) return 'BAD_OFFER_TICKETS';
    if (!isIntIn(item.coins, LOTTERY_OFFER_COINS)) return 'BAD_OFFER_COINS';
    return { kind: 'COINS', coins: item.coins, tickets };
  }
  if (item?.kind === 'ITEM') {
    if (!isIntIn(tickets, LOTTERY_OFFER_TICKETS)) return 'BAD_OFFER_TICKETS';
    if (!isId(item.itemId)) return 'BAD_OFFER_ITEM';
    if (!isIntIn(item.quantity, LOTTERY_ITEM_QUANTITY)) return 'BAD_OFFER_QUANTITY';
    return { kind: 'ITEM', itemId: item.itemId, quantity: item.quantity, tickets };
  }
  if (item?.kind === 'FREE') {
    return isIntIn(tickets, LOTTERY_OFFER_TICKETS) ? { kind: 'FREE', tickets } : 'BAD_OFFER_TICKETS';
  }
  if (item?.kind === 'CUSTOM') {
    if (!isIntIn(tickets, LOTTERY_OFFER_TICKETS)) return 'BAD_OFFER_TICKETS';
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    if (label.length === 0 || label.length > LOTTERY_OFFER_LABEL_MAX) return 'BAD_OFFER_LABEL';
    return { kind: 'CUSTOM', label, tickets };
  }
  return 'BAD_OFFER_KIND';
}

function readOffer(item: Record<string, unknown> | null): LotteryOffer | LotteryOfferError {
  const terms = readOfferTerms(item);
  if (typeof terms === 'string') return terms;
  const button = readDiscordButtonLook(item?.button);
  if (!button) return 'BAD_OFFER_BUTTON';
  return Object.keys(button).length > 0 ? { ...terms, button } : terms;
}

/** Ce que l'offre vend, sans l'apparence de son bouton. */
export function lotteryOfferTermsKey(offer: LotteryOffer): string {
  const { button: _button, ...terms } = offer;
  return JSON.stringify(terms);
}

/**
 * Les deux listes vendent la même chose, dans le même ordre : seule l'apparence des
 * boutons peut différer. C'est ce qu'une loterie ouverte laisse encore modifier.
 */
export function sameLotteryOfferTerms(a: readonly LotteryOffer[], b: readonly LotteryOffer[]): boolean {
  return a.length === b.length && a.every((offer, index) => lotteryOfferTermsKey(offer) === lotteryOfferTermsKey(b[index]));
}

/** Valide les offres reçues de l'API. L'ordre est conservé : c'est celui des boutons. */
export function validateLotteryOffers(value: unknown): { offers: LotteryOffer[] } | { error: LotteryOfferError } {
  if (!Array.isArray(value)) return { error: 'OFFERS_NOT_ARRAY' };
  if (value.length > LOTTERY_OFFERS_MAX) return { error: 'TOO_MANY_OFFERS' };

  const offers: LotteryOffer[] = [];
  for (const item of value as Array<Record<string, unknown> | null>) {
    const offer = readOffer(item);
    if (typeof offer === 'string') return { error: offer };
    offers.push(offer);
  }

  // Comparées sans leur apparence : deux boutons de couleurs différentes qui vendent la
  // même chose restent en double.
  if (new Set(offers.map(lotteryOfferTermsKey)).size !== offers.length) return { error: 'DUPLICATE_OFFER' };
  // Une seule offre gratuite : chacune se prend une fois, deux reviendraient à en cumuler.
  if (offers.filter((offer) => offer.kind === 'FREE').length > 1) return { error: 'TOO_MANY_FREE_OFFERS' };
  return { offers };
}

/**
 * Relit les offres enregistrées. Ce qui ne passe plus la validation ne vend rien
 * plutôt que de vendre au mauvais prix.
 */
export function readStoredLotteryOffers(value: unknown): LotteryOffer[] {
  const result = validateLotteryOffers(value ?? []);
  return 'offers' in result ? result.offers : [];
}

function readPrize(item: Record<string, unknown> | null): LotteryPrize | LotteryPrizeError {
  switch (item?.kind) {
    case 'COINS':
      return isIntIn(item.coins, LOTTERY_PRIZE_COINS) ? { kind: 'COINS', coins: item.coins } : 'BAD_PRIZE_COINS';
    case 'ITEM':
      if (!isId(item.itemId)) return 'BAD_PRIZE_ITEM';
      if (!isIntIn(item.quantity, LOTTERY_ITEM_QUANTITY)) return 'BAD_PRIZE_QUANTITY';
      return { kind: 'ITEM', itemId: item.itemId, quantity: item.quantity };
    case 'ROLE':
      return isId(item.roleId) ? { kind: 'ROLE', roleId: item.roleId } : 'BAD_PRIZE_ROLE';
    case 'CUSTOM': {
      const label = typeof item.label === 'string' ? item.label.trim() : '';
      return label.length > 0 && label.length <= LOTTERY_PRIZE_LABEL_MAX ? { kind: 'CUSTOM', label } : 'BAD_PRIZE_LABEL';
    }
    default:
      return 'BAD_PRIZE_KIND';
  }
}

/** Valide les lots reçus de l'API. Le premier va au premier tiré, et ainsi de suite. */
export function validateLotteryPrizes(value: unknown): { prizes: LotteryPrize[] } | { error: LotteryPrizeError } {
  if (!Array.isArray(value)) return { error: 'PRIZES_NOT_ARRAY' };
  if (value.length > LOTTERY_PRIZES_MAX) return { error: 'TOO_MANY_PRIZES' };

  const prizes: LotteryPrize[] = [];
  for (const item of value as Array<Record<string, unknown> | null>) {
    const prize = readPrize(item);
    if (typeof prize === 'string') return { error: prize };
    prizes.push(prize);
  }
  return { prizes };
}

/** Relit les lots enregistrés ; ce qui ne passe plus la validation n'est pas remis. */
export function readStoredLotteryPrizes(value: unknown): LotteryPrize[] {
  const result = validateLotteryPrizes(value ?? []);
  return 'prizes' in result ? result.prizes : [];
}

/**
 * Valide l'apparence de l'annonce. Absente, ou chaque réglage vide : valeur par défaut.
 * Elle ne change rien à ce que les membres paient : une loterie ouverte la modifie encore.
 */
export function validateLotteryAppearance(value: unknown): { appearance: LotteryAppearance } | { error: LotteryAppearanceError } {
  if (value === undefined || value === null) return { appearance: {} };
  if (typeof value !== 'object' || Array.isArray(value)) return { error: 'BAD_APPEARANCE' };
  const source = value as Record<string, unknown>;
  const isBlank = (field: unknown) => field === undefined || field === null || (typeof field === 'string' && field.trim() === '');

  const appearance: LotteryAppearance = {};
  if (!isBlank(source.embedColor)) {
    const embedColor = readEmbedColor(source.embedColor);
    if (!embedColor) return { error: 'BAD_EMBED_COLOR' };
    appearance.embedColor = embedColor;
  }
  if (!isBlank(source.imageUrl)) {
    const imageUrl = readEmbedImageUrl(source.imageUrl);
    if (!imageUrl) return { error: 'BAD_IMAGE_URL' };
    appearance.imageUrl = imageUrl;
  }
  const mineButton = readDiscordButtonLook(source.mineButton);
  if (!mineButton) return { error: 'BAD_MINE_BUTTON' };
  if (Object.keys(mineButton).length > 0) appearance.mineButton = mineButton;
  return { appearance };
}

/** Relit l'apparence enregistrée ; si elle ne passe plus, l'annonce reprend l'apparence par défaut. */
export function readStoredLotteryAppearance(value: unknown): LotteryAppearance {
  const result = validateLotteryAppearance(value);
  return 'appearance' in result ? result.appearance : {};
}

/** Valide le titre et la description, rendus sans espaces autour. */
export function validateLotteryText(input: { title: unknown; description: unknown }):
  | { text: { title: string; description: string } }
  | { error: 'BAD_TITLE' | 'BAD_DESCRIPTION' } {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (title.length === 0 || title.length > LOTTERY_TITLE_MAX) return { error: 'BAD_TITLE' };

  const description = input.description === undefined || input.description === null ? '' : input.description;
  if (typeof description !== 'string' || description.trim().length > LOTTERY_DESCRIPTION_MAX) return { error: 'BAD_DESCRIPTION' };

  return { text: { title, description: description.trim() } };
}

/**
 * Valide une échéance de tirage. Validée seule quand elle change : une loterie ouverte
 * dont le tirage approche doit pouvoir changer de titre sans repousser sa date.
 */
export function validateLotteryEndsAt(value: unknown, now: Date):
  | { endsAt: Date }
  | { error: 'BAD_END_DATE' | 'END_TOO_SOON' | 'END_TOO_FAR' } {
  const endsAt = value instanceof Date ? value : new Date(typeof value === 'string' ? value : NaN);
  if (Number.isNaN(endsAt.getTime())) return { error: 'BAD_END_DATE' };
  const minutes = (endsAt.getTime() - now.getTime()) / MINUTE_MS;
  if (minutes < LOTTERY_DURATION_MINUTES.min) return { error: 'END_TOO_SOON' };
  if (minutes > LOTTERY_DURATION_MINUTES.max) return { error: 'END_TOO_FAR' };
  return { endsAt };
}

/** Tirage proposé à une nouvelle loterie. */
export function lotteryDefaultEndsAt(now: Date): Date {
  return new Date(now.getTime() + LOTTERY_DEFAULT_DURATION_MINUTES * MINUTE_MS);
}

/** Réglages du formulaire d'une loterie, tels que l'API les reçoit. */
export interface LotterySettings {
  title: string;
  description: string;
  channelId: string | null;
  endsAt: string;
  maxTicketsPerMember: number;
  maxTickets: number | null;
  requestChannelId: string | null;
  wheelAnimation: boolean;
  requiredRoleIds: string[];
  offers: LotteryOffer[];
  prizes: LotteryPrize[];
  appearance: LotteryAppearance;
}

/**
 * Réglages d'une nouvelle loterie copiée sur une autre. Ni les tickets ni les gagnants ne
 * suivent. Le tirage garde la durée d'origine, comptée à partir de maintenant, ou la durée
 * par défaut si l'API la refuserait.
 */
export function lotteryCopy(
  source: Omit<LotterySettings, 'title' | 'appearance'> & { appearance?: LotteryAppearance; openedAt: string | null; createdAt: string },
  title: string,
  now: Date,
): LotterySettings {
  const duration = new Date(source.endsAt).getTime() - new Date(source.openedAt ?? source.createdAt).getTime();
  const schedule = validateLotteryEndsAt(new Date(now.getTime() + duration), now);
  return {
    title: title.slice(0, LOTTERY_TITLE_MAX),
    description: source.description,
    channelId: source.channelId,
    endsAt: ('endsAt' in schedule ? schedule.endsAt : lotteryDefaultEndsAt(now)).toISOString(),
    maxTicketsPerMember: source.maxTicketsPerMember,
    maxTickets: source.maxTickets,
    requestChannelId: source.requestChannelId,
    wheelAnimation: source.wheelAnimation,
    requiredRoleIds: source.requiredRoleIds,
    offers: source.offers,
    prizes: source.prizes,
    appearance: source.appearance ?? {},
  };
}

/** Rôles demandés pour participer, sans doublon ; `null` quand la liste est invalide. */
export function readLotteryRequiredRoles(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every(isId)) return null;
  const roleIds = [...new Set(value as string[])];
  return roleIds.length <= LOTTERY_REQUIRED_ROLES_MAX ? roleIds : null;
}

/** Un membre participe s'il porte l'un des rôles demandés, ou si aucun ne l'est. */
export function lotteryRoleAllowed(memberRoleIds: readonly string[], requiredRoleIds: readonly string[]): boolean {
  return requiredRoleIds.length === 0 || requiredRoleIds.some((roleId) => memberRoleIds.includes(roleId));
}

/** Plafond total de tickets : absent ou vide = sans limite ; `undefined` quand il est invalide. */
export function readLotteryMaxTickets(value: unknown): number | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  return isIntIn(value, LOTTERY_MAX_TICKETS_TOTAL) ? value : undefined;
}

/** Valide le titre, la description, l'échéance, les plafonds et les rôles demandés. */
export function validateLotteryDetails(
  input: { title: unknown; description: unknown; endsAt: unknown; maxTicketsPerMember: unknown; maxTickets?: unknown; requiredRoleIds?: unknown },
  now: Date,
): { details: LotteryDetails } | { error: LotteryDetailsError } {
  const text = validateLotteryText(input);
  if ('error' in text) return text;
  const schedule = validateLotteryEndsAt(input.endsAt, now);
  if ('error' in schedule) return schedule;
  if (!isIntIn(input.maxTicketsPerMember, LOTTERY_MAX_TICKETS_PER_MEMBER)) return { error: 'BAD_MAX_TICKETS' };
  const maxTickets = readLotteryMaxTickets(input.maxTickets);
  if (maxTickets === undefined) return { error: 'BAD_MAX_TOTAL' };
  const requiredRoleIds = readLotteryRequiredRoles(input.requiredRoleIds);
  if (!requiredRoleIds) return { error: 'BAD_REQUIRED_ROLES' };

  return { details: { ...text.text, endsAt: schedule.endsAt, maxTicketsPerMember: input.maxTicketsPerMember, maxTickets, requiredRoleIds } };
}

/** Ce qui empêche de publier un brouillon, dans l'ordre du formulaire ; `null` s'il est prêt. */
export function lotteryPublishBlocker(
  lottery: { channelId: string | null; offers: readonly LotteryOffer[]; prizes: readonly LotteryPrize[]; endsAt: Date },
  now: Date,
): LotteryPublishBlocker | null {
  if (!lottery.channelId) return 'NO_CHANNEL';
  if (lottery.offers.length === 0) return 'NO_OFFER';
  if (lottery.prizes.length === 0) return 'NO_PRIZE';
  if (lottery.endsAt.getTime() - now.getTime() < LOTTERY_DURATION_MINUTES.min * MINUTE_MS) return 'END_TOO_SOON';
  return null;
}

/**
 * Ce qui empêche un membre d'acheter `tickets` tickets, `null` sinon. Le paiement
 * lui-même (solde, inventaire) est vérifié à l'écriture, dans la transaction.
 */
export function lotteryPurchaseBlocker(input: {
  status: string;
  endsAt: Date;
  now: Date;
  held: number;
  tickets: number;
  maxTicketsPerMember: number;
  /** Tickets déjà en jeu dans la loterie, sans ceux de cet achat. */
  ticketCount?: number;
  maxTickets?: number | null;
}): LotteryPurchaseBlocker | null {
  if (input.status !== 'OPEN' || input.endsAt.getTime() <= input.now.getTime()) return 'CLOSED';
  if (input.maxTickets != null && (input.ticketCount ?? 0) + input.tickets > input.maxTickets) return 'SOLD_OUT';
  if (lotteryMemberLimitReached(input.held, input.tickets, input.maxTicketsPerMember)) return 'LIMIT_REACHED';
  return null;
}

/** `tickets` de plus feraient dépasser la limite par membre ; une limite à 0 n'en pose aucune. */
export function lotteryMemberLimitReached(held: number, tickets: number, maxTicketsPerMember: number): boolean {
  return maxTicketsPerMember > 0 && held + tickets > maxTicketsPerMember;
}

/**
 * Tire jusqu'à `prizeCount` gagnants distincts, dans l'ordre des lots.
 *
 * Chaque ticket est une chance ; un membre tiré sort du tirage, il ne remporte donc
 * qu'un lot. Avec moins de participants que de lots, les lots restants ne sont pas
 * attribués. `excluded` : membres qui ne peuvent pas gagner (partis du serveur, déjà
 * gagnants). `random` rend une valeur dans [0, 1), injecté pour les tests.
 */
export function drawLotteryWinners(
  entries: ReadonlyArray<{ userId: string; tickets: number }>,
  prizeCount: number,
  random: () => number,
  excluded: ReadonlySet<string> = new Set(),
): string[] {
  let pool = entries.filter((entry) => entry.tickets > 0 && !excluded.has(entry.userId));
  const winners: string[] = [];

  while (winners.length < prizeCount && pool.length > 0) {
    const total = pool.reduce((sum, entry) => sum + entry.tickets, 0);
    const target = random() * total;
    let cumulative = 0;
    // Le dernier sert de repli si l'arrondi laisse la cible au bout de l'intervalle.
    let picked = pool[pool.length - 1];
    for (const entry of pool) {
      cumulative += entry.tickets;
      if (target < cumulative) {
        picked = entry;
        break;
      }
    }
    winners.push(picked.userId);
    pool = pool.filter((entry) => entry !== picked);
  }

  return winners;
}

/**
 * Nouveau gagnant pour un seul rang, quand le premier ne peut pas recevoir son lot. Les
 * autres rangs ne bougent pas : `excluded` écarte leurs gagnants. `null` : plus personne.
 */
export function drawLotteryReplacement(
  entries: ReadonlyArray<{ userId: string; tickets: number }>,
  excluded: ReadonlySet<string>,
  random: () => number,
): string | null {
  return drawLotteryWinners(entries, 1, random, excluded)[0] ?? null;
}

/**
 * Membres écartés d'un nouveau tirage : les gagnants de chaque rang et ceux qu'un nouveau
 * tirage a déjà remplacés, pour qu'un même membre ne revienne pas sur le rang qu'il a perdu.
 */
export function lotteryRerollExcluded(winners: ReadonlyArray<{ userId: string; replacedUserIds: readonly string[] }>): Set<string> {
  return new Set(winners.flatMap((winner) => [winner.userId, ...winner.replacedUserIds]));
}

/** Part des tickets vendus que détient un membre, en pourcentage arrondi au dixième. */
export function lotteryWinChance(held: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((held / total) * 1000) / 10;
}

/** Lien vers l'annonce de la loterie sur Discord ; `null` tant qu'elle n'est pas publiée. */
export function lotteryMessageUrl(guildId: string, lottery: { channelId: string | null; messageId: string | null }): string | null {
  return lottery.channelId && lottery.messageId
    ? `https://discord.com/channels/${guildId}/${lottery.channelId}/${lottery.messageId}`
    : null;
}
