/**
 * Loteries organisées par le staff.
 *
 * Le dashboard crée la loterie en brouillon, puis la publie : le bot pose alors dans le
 * salon un message avec un bouton par offre de tickets. À l'échéance, le cycle tire les
 * gagnants (un ticket = une chance, un lot par gagnant), remet les lots et publie les
 * résultats. Une annulation rembourse chaque achat.
 *
 * Les règles (validation, plafond, tirage) vivent dans `@kotbo/shared` ; ce service les
 * applique, écrit en base et parle à Discord.
 */
import { randomInt } from 'node:crypto';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
  PermissionFlagsBits,
  type APIMessageTopLevelComponent,
  type Client,
  type Message,
} from 'discord.js';
import type { Prisma } from '@prisma/client';
import {
  LOTTERY_PAYOUT_MAX_ATTEMPTS,
  drawLotteryReplacement,
  drawLotteryWinners,
  lotteryMemberLimitReached,
  lotteryPublishBlocker,
  lotteryRoleAllowed,
  lotteryPurchaseBlocker,
  lotteryRerollExcluded,
  lotteryWinChance,
  readStoredLotteryAppearance,
  readStoredLotteryOffers,
  readStoredLotteryPrizes,
  type LotteryOffer,
  type LotteryPrize,
  type LotteryPublishBlocker,
} from '@kotbo/shared';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { servedGuildIds } from '../../utils/servedGuilds.js';
import { actionCard, type ActionInteraction } from '../../utils/actionMenu.js';
import { COLORS_RAW, joinFieldEntries } from '../../utils/embeds.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { channelHomeGuild, fetchGuildChannel } from '../../utils/panelMessage.js';
import { botMember, roleBlockerOf } from '../../utils/botRoleAccess.js';
import { memberRoleIds } from '../../utils/memberRoleIds.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { loadEventCover } from './eventCover.js';
import { syncMirrorEvent } from './mirrorEvent.js';
import { lotteryMirrorEvent } from './mirrorEventPlan.js';
import { presentAmong } from '../analytics/memberPresenceService.js';
import { broadcastDashboardStateChange } from '../../api/shared/sharding.js';
import { getOrCreateRpgProfile } from './economyService.js';
import { addInventoryQuantity, lockRpgProfile, takeInventoryQuantity } from './rpg/rpgInventoryWrites.js';
import { renderLotteryWheel, type WheelPerson } from './lotteryWheel.js';
import {
  ACCEPT_ACTION,
  BUY_ACTION,
  LOTTERY_PREFIX,
  MINE_ACTION,
  PICK_ACTION,
  REJECT_ACTION,
  lotteryActionId,
  lotteryActionRows,
  lotteryOfferRows,
  type OfferButton,
} from './lotteryActions.js';

/**
 * Délai avant de remettre à jour le compteur du message après un achat : les achats
 * rapprochés n'en déclenchent qu'une, pour ne pas buter sur les limites de Discord.
 */
const REFRESH_DELAY_MS = 15_000;

/** Loteries échues tirées par passage du cycle. */
const DRAW_BATCH = 10;
/** Lots en attente repris par passage du cycle. */
const PAYOUT_BATCH = 50;
/** Délai entre deux tentatives de remise d'un même lot. */
const PAYOUT_RETRY_MS = 5 * 60 * 1000;

type LotteryRow = NonNullable<Awaited<ReturnType<typeof prisma.lottery.findUnique>>>;
type WinnerRow = NonNullable<Awaited<ReturnType<typeof prisma.lotteryWinner.findFirst>>>;
/** Noms des objets cités et de la monnaie du serveur, lus une fois par message. */
type Labels = { items: Map<string, string>; currency: string };

export type LotteryPrizeFailure = 'member_left' | 'role_blocked' | 'item_gone' | 'error';

/** Échecs qu'une nouvelle tentative ne changera pas : le lot n'est plus repris. */
const TERMINAL_FAILURES: ReadonlySet<LotteryPrizeFailure> = new Set(['member_left', 'item_gone']);

function formatNumber(value: number, locale: BotLocale): string {
  return value.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-US');
}

/** Valeur dans [0, 1) tirée par le générateur cryptographique : un tirage ne se devine pas. */
function secureRandom(): number {
  return randomInt(0, 2 ** 32) / 2 ** 32;
}

/**
 * Objets nommés par les offres et les lots, et monnaie du serveur (celle de l'économie,
 * renommable). Un objet supprimé est absent de la table.
 */
async function labelsFor(guildId: string, itemIds: string[]): Promise<Labels> {
  const ids = [...new Set(itemIds)];
  const [items, economy] = await Promise.all([
    prisma.rpgItem.findMany({
      where: { id: { in: ids }, OR: [{ guildId: null }, { guildId }] },
      select: { id: true, name: true, emoji: true },
    }),
    prisma.economyConfig.findUnique({ where: { guildId }, select: { currencyName: true, currencyEmoji: true } }),
  ]);
  return {
    items: new Map(items.map((item) => [item.id, `${item.emoji} ${item.name}`.trim()])),
    currency: `${economy?.currencyEmoji ?? ''} ${economy?.currencyName ?? 'KotboCoins'}`.trim(),
  };
}

function itemIdsOf(offers: readonly LotteryOffer[], prizes: readonly LotteryPrize[]): string[] {
  return [
    ...offers.flatMap((offer) => (offer.kind === 'ITEM' ? [offer.itemId] : [])),
    ...prizes.flatMap((prize) => (prize.kind === 'ITEM' ? [prize.itemId] : [])),
  ];
}

function itemLabel(labels: Labels, itemId: string, quantity: number, locale: BotLocale): string {
  return m.lottery_cost_item({ quantity: formatNumber(quantity, locale), item: labels.items.get(itemId) ?? itemId }, { locale });
}

export function lotteryPrizeLabel(prize: LotteryPrize, labels: Labels, locale: BotLocale): string {
  switch (prize.kind) {
    case 'COINS':
      return m.lottery_cost_coins({ amount: formatNumber(prize.coins, locale), currency: labels.currency }, { locale });
    case 'ITEM':
      return itemLabel(labels, prize.itemId, prize.quantity, locale);
    case 'ROLE':
      return `<@&${prize.roleId}>`;
    case 'CUSTOM':
      return m.lottery_prize_custom({ label: prize.label }, { locale });
  }
}

/** Ce que coûte une offre payante ; une offre gratuite n'a pas de coût. */
function offerCost(offer: Exclude<LotteryOffer, { kind: 'FREE' }>, labels: Labels, locale: BotLocale): string {
  switch (offer.kind) {
    case 'COINS':
      return m.lottery_cost_coins({ amount: formatNumber(offer.coins, locale), currency: labels.currency }, { locale });
    case 'ITEM':
      return itemLabel(labels, offer.itemId, offer.quantity, locale);
    case 'CUSTOM':
      return offer.label;
  }
}

function offerLabel(offer: LotteryOffer, labels: Labels, locale: BotLocale): string {
  if (offer.kind === 'FREE') return m.lottery_offer_free({ tickets: formatNumber(offer.tickets, locale) }, { locale });
  const cost = offerCost(offer, labels, locale);
  return offer.tickets === 1
    ? m.lottery_offer_one({ cost }, { locale })
    : m.lottery_offer_many({ tickets: formatNumber(offer.tickets, locale), cost }, { locale });
}

/** Lots numérotés par rang. Dix lots libres de cent caractères dépassent un champ d'embed. */
function prizeList(lines: string[], locale: BotLocale): string {
  return joinFieldEntries(lines.map((line, index) => `${index + 1}. ${line}`), {
    more: (count) => m.lottery_embed_more({ count }, { locale }),
  });
}

/** Tickets en jeu, rapportés au plafond de la loterie s'il y en a un. */
function poolValue(lottery: LotteryRow, locale: BotLocale): string {
  const count = formatNumber(lottery.ticketCount, locale);
  return lottery.maxTickets === null
    ? m.lottery_embed_pool_value({ count }, { locale })
    : m.lottery_embed_pool_max({ count, max: formatNumber(lottery.maxTickets, locale) }, { locale });
}

function roleMentions(roleIds: readonly string[]): string {
  return roleIds.map((roleId) => `<@&${roleId}>`).join(', ');
}

const offerButtonsOf = (offers: readonly LotteryOffer[], labels: Labels, locale: BotLocale): OfferButton[] =>
  offers.map((offer) => ({ label: offerLabel(offer, labels, locale), free: offer.kind === 'FREE', look: offer.button }));

const block = (name: string, value: string): string => `**${name}**\n${value}`;

/**
 * Annonce d'une loterie ouverte : lots, offres, échéance et plafond, puis ses actions.
 * La liste des offres garde leurs conditions réelles, même quand un bouton a son propre texte.
 */
function buildOpenMessage(lottery: LotteryRow, participants: number, labels: Labels, locale: BotLocale) {
  const offers = offerButtonsOf(readStoredLotteryOffers(lottery.offers), labels, locale);
  const prizes = readStoredLotteryPrizes(lottery.prizes);
  const appearance = readStoredLotteryAppearance(lottery.appearance);
  const endsAt = Math.floor(lottery.endsAt.getTime() / 1000);

  return actionCard({
    color: appearance.embedColor ? Number.parseInt(appearance.embedColor.slice(1), 16) : COLORS_RAW.primary,
    title: lottery.title,
    body: [
      lottery.description,
      block(m.lottery_embed_prizes({}, { locale }), prizeList(prizes.map((prize) => lotteryPrizeLabel(prize, labels, locale)), locale)),
      block(m.lottery_embed_offers({}, { locale }), offers.map((offer) => offer.label).join('\n')),
      block(m.lottery_embed_draw({}, { locale }), `<t:${endsAt}:F> (<t:${endsAt}:R>)`),
      lottery.requiredRoleIds.length > 0 ? block(m.lottery_embed_roles({}, { locale }), roleMentions(lottery.requiredRoleIds)) : '',
    ],
    imageUrl: appearance.imageUrl,
    meta: [
      `**${m.lottery_embed_pool({}, { locale })}** ${poolValue(lottery, locale)}`,
      `**${m.lottery_embed_participants({}, { locale })}** ${formatNumber(participants, locale)}`,
      // Une limite à 0 n'en pose aucune.
      ...(lottery.maxTicketsPerMember > 0
        ? [m.lottery_embed_limit_value({ count: formatNumber(lottery.maxTicketsPerMember, locale) }, { locale })]
        : []),
    ],
    rows: lotteryActionRows(lottery.id, offers, appearance.mineButton, locale),
  });
}

/** Bilan d'une loterie tirée : gagnants par rang, tickets vendus et participants. */
async function buildDrawnMessage(lottery: LotteryRow, labels: Labels, locale: BotLocale) {
  const [winners, participants] = await Promise.all([
    prisma.lotteryWinner.findMany({ where: { lotteryId: lottery.id }, orderBy: { rank: 'asc' } }),
    prisma.lotteryEntry.count({ where: { lotteryId: lottery.id, tickets: { gt: 0 } } }),
  ]);

  return actionCard({
    color: winners.length > 0 ? COLORS_RAW.success : COLORS_RAW.dark,
    title: m.lottery_drawn_title({ title: lottery.title }, { locale }),
    body: [winners.length > 0
      ? winners.map((winner) => resultLine(winner, labels, locale)).join('\n')
      : m.lottery_drawn_none({}, { locale })],
    meta: [m.lottery_drawn_footer({
      tickets: formatNumber(lottery.ticketCount, locale),
      participants: formatNumber(participants, locale),
    }, { locale })],
    rows: [],
  });
}

function buildCancelledMessage(lottery: LotteryRow, locale: BotLocale) {
  return actionCard({
    color: COLORS_RAW.dark,
    title: m.lottery_cancelled_title({ title: lottery.title }, { locale }),
    body: [m.lottery_cancelled_desc({}, { locale })],
    meta: [],
    rows: [],
  });
}

function resultLine(winner: WinnerRow, labels: Labels, locale: BotLocale): string {
  const [prize] = readStoredLotteryPrizes([winner.prize]);
  return m.lottery_results_line({
    rank: winner.rank,
    user: `<@${winner.userId}>`,
    prize: prize ? lotteryPrizeLabel(prize, labels, locale) : '?',
  }, { locale });
}

async function messageFor(lottery: LotteryRow, locale: BotLocale) {
  const labels = await labelsFor(
    lottery.guildId,
    itemIdsOf(readStoredLotteryOffers(lottery.offers), readStoredLotteryPrizes(lottery.prizes)),
  );
  if (lottery.status === 'DRAWN') return buildDrawnMessage(lottery, labels, locale);
  if (lottery.status === 'CANCELLED') return buildCancelledMessage(lottery, locale);
  // Participants : ceux qui ont au moins un ticket compté, comme au tirage.
  const participants = await prisma.lotteryEntry.count({ where: { lotteryId: lottery.id, tickets: { gt: 0 } } });
  return buildOpenMessage(lottery, participants, labels, locale);
}

const refreshTails = new Map<string, Promise<void>>();

/**
 * Remet le message d'une loterie à son état en base (titre modifié, tirage, annulation).
 * Une mise à jour à la fois par loterie, chacune relisant l'état à son tour : une mise à jour
 * lancée avant le tirage ne peut plus s'écrire par-dessus les résultats.
 */
export async function refreshLotteryMessage(client: Client, lotteryId: string): Promise<void> {
  const run = (refreshTails.get(lotteryId) ?? Promise.resolve()).then(() => writeLotteryMessage(client, lotteryId));
  const tail = run.catch(() => undefined);
  refreshTails.set(lotteryId, tail);
  try {
    await run;
  } finally {
    if (refreshTails.get(lotteryId) === tail) refreshTails.delete(lotteryId);
  }
}

async function writeLotteryMessage(client: Client, lotteryId: string): Promise<void> {
  const lottery = await prisma.lottery.findUnique({ where: { id: lotteryId } });
  if (!lottery?.messageId) return;

  const channel = await fetchGuildChannel(client, lottery.guildId, lottery.channelId);
  if (!channel?.isTextBased()) return;
  const message = await channel.messages.fetch(lottery.messageId).catch(() => null);
  if (!message) return;

  const locale = await resolveGuildLocale(lottery.guildId);
  await message.edit(await messageFor(lottery, locale)).catch((error: unknown) => {
    logger.warn('Lottery', `Mise à jour du message de la loterie ${lottery.id} impossible:`, error);
  });
}

/** Adresse, sur le CDN de Discord, de l'image posée dans le cadre de l'annonce. */
function announcedImageUrl(message: Message): string | undefined {
  const container = message.components
    .map((component) => component.toJSON() as APIMessageTopLevelComponent)
    .find((component) => component.type === ComponentType.Container);
  const gallery = container?.components.find((component) => component.type === ComponentType.MediaGallery);
  return gallery?.items[0]?.media.proxy_url;
}

/**
 * Image choisie par le staff, reprise de l'annonce : Discord l'y sert depuis son propre
 * CDN, le bot n'a donc jamais à contacter l'adresse saisie.
 */
async function lotteryEventCover(client: Client, lottery: LotteryRow): Promise<Buffer | undefined> {
  if (!lottery.messageId || !readStoredLotteryAppearance(lottery.appearance).imageUrl) return undefined;
  const channel = await fetchGuildChannel(client, lottery.guildId, lottery.channelId);
  if (!channel?.isTextBased()) return undefined;
  const message = await channel.messages.fetch(lottery.messageId).catch(() => null);
  return message ? loadEventCover(announcedImageUrl(message)) : undefined;
}

/** Accorde l'événement Discord de la loterie à son état en base : créé, déplacé ou retiré. */
export async function syncLotteryEvent(client: Client, lotteryId: string): Promise<void> {
  const lottery = await prisma.lottery.findUnique({ where: { id: lotteryId } });
  if (!lottery) return;
  const channel = await fetchGuildChannel(client, lottery.guildId, lottery.channelId);
  const guild = channel?.guild ?? client.guilds.cache.get(lottery.guildId);
  if (!guild) return;
  const wanted = lotteryMirrorEvent(lottery, channel?.name ?? '');
  if (wanted) wanted.image = await lotteryEventCover(client, lottery);
  await syncMirrorEvent(guild, lottery.discordEventId, wanted, async (discordEventId) => {
    const saved = await prisma.lottery.updateMany({
      where: { id: lotteryId, status: lottery.status, discordEventId: lottery.discordEventId },
      data: { discordEventId },
    });
    return saved.count > 0;
  });
}

/** Sans attendre : Discord limite fort les événements, l'action du staff n'a pas à patienter. */
export function queueLotteryEventSync(client: Client, lotteryId: string): void {
  syncLotteryEvent(client, lotteryId).catch((error: unknown) => {
    logger.warn('Lottery', `Événement Discord de la loterie ${lotteryId} non mis à jour:`, error);
  });
}

const scheduledRefreshes = new Map<string, NodeJS.Timeout>();

/** Met à jour le message un peu plus tard ; les demandes entre-temps se fondent dans la même. */
function scheduleLotteryRefresh(client: Client, lotteryId: string): void {
  if (scheduledRefreshes.has(lotteryId)) return;
  const timer = setTimeout(() => {
    scheduledRefreshes.delete(lotteryId);
    refreshLotteryMessage(client, lotteryId).catch((error: unknown) => {
      logger.warn('Lottery', `Mise à jour différée de la loterie ${lotteryId} impossible:`, error);
    });
  }, REFRESH_DELAY_MS);
  timer.unref?.();
  scheduledRefreshes.set(lotteryId, timer);
}

export type PublishLotteryResult = { ok: true } | { ok: false; reason: LotteryPublishBlocker | 'NOT_DRAFT' | 'CHANNEL_UNAVAILABLE' };

/**
 * Publie un brouillon : pose le message dans le salon, puis passe la loterie à l'état
 * ouvert. Le passage est conditionné au brouillon : deux clics sur « Publier » ne
 * posent qu'un message, le second est retiré.
 */
export async function publishLottery(client: Client, lotteryId: string): Promise<PublishLotteryResult> {
  const lottery = await prisma.lottery.findUnique({ where: { id: lotteryId } });
  if (!lottery || lottery.status !== 'DRAFT') return { ok: false, reason: 'NOT_DRAFT' };

  const blocker = lotteryPublishBlocker({
    channelId: lottery.channelId,
    offers: readStoredLotteryOffers(lottery.offers),
    prizes: readStoredLotteryPrizes(lottery.prizes),
    endsAt: lottery.endsAt,
  }, new Date());
  if (blocker) return { ok: false, reason: blocker };

  const channel = await fetchGuildChannel(client, lottery.guildId, lottery.channelId);
  if (!channel?.isTextBased() || !channel.isSendable()) return { ok: false, reason: 'CHANNEL_UNAVAILABLE' };

  const locale = await resolveGuildLocale(lottery.guildId);
  // Le message est construit comme ouvert : c'est l'état qu'il aura une fois envoyé.
  const message = await channel.send(await messageFor({ ...lottery, status: 'OPEN' }, locale))
    .catch((error: unknown) => {
      logger.error('Lottery', `Publication de la loterie ${lottery.id} impossible:`, error);
      return null;
    });
  if (!message) return { ok: false, reason: 'CHANNEL_UNAVAILABLE' };

  const opened = await prisma.lottery.updateMany({
    where: { id: lottery.id, status: 'DRAFT' },
    data: { status: 'OPEN', messageId: message.id, openedAt: new Date() },
  });
  if (opened.count === 0) {
    await message.delete().catch(() => null);
    return { ok: false, reason: 'NOT_DRAFT' };
  }

  queueLotteryEventSync(client, lottery.id);
  logger.info('Lottery', `Loterie ${lottery.id} publiée sur ${lottery.guildId}.`);
  return { ok: true };
}

type PurchaseRefusal =
  | 'closed'
  | 'limit'
  | 'no_coins'
  | 'no_items'
  | 'item_gone'
  | 'rpg_off'
  | 'economy_off'
  | 'free_taken'
  | 'request_pending'
  | 'sold_out';

class LotteryPurchaseRefused extends Error {
  constructor(readonly reason: PurchaseRefusal) {
    super(reason);
  }
}

/** Ce qui empêche de payer une offre avant même d'ouvrir la transaction. */
async function paymentRefusal(guildId: string, offer: LotteryOffer): Promise<PurchaseRefusal | null> {
  if (offer.kind !== 'COINS' && offer.kind !== 'ITEM') return null;
  // Pièces et objets vivent dans l'économie : sans elle, il n'y a rien à débiter.
  if (!(await isModuleEnabled(guildId, 'economy'))) return 'economy_off';
  if (offer.kind === 'COINS') return null;
  const config = await prisma.economyConfig.findUnique({ where: { guildId }, select: { rpgEnabled: true } });
  if (!config?.rpgEnabled) return 'rpg_off';
  const item = await prisma.rpgItem.findFirst({
    where: { id: offer.itemId, OR: [{ guildId: null }, { guildId }] },
    select: { id: true },
  });
  return item ? null : 'item_gone';
}

/**
 * Verrouille la ligne d'une loterie ouverte et non échue, en y ajoutant `tickets`. Les
 * achats d'une même loterie passent ainsi l'un après l'autre, et aucun ne se glisse après
 * le tirage, qui prend le même verrou. Renvoie les tickets en jeu avant cet ajout.
 */
async function lockOpenLottery(tx: Prisma.TransactionClient, lotteryId: string, tickets: number, now: Date): Promise<number> {
  const open = await tx.lottery.updateMany({
    where: { id: lotteryId, status: 'OPEN', endsAt: { gt: now } },
    data: { ticketCount: { increment: tickets } },
  });
  if (open.count === 0) throw new LotteryPurchaseRefused('closed');
  const { ticketCount } = await tx.lottery.findUniqueOrThrow({ where: { id: lotteryId }, select: { ticketCount: true } });
  return ticketCount - tickets;
}

const BLOCKER_REFUSALS = { CLOSED: 'closed', SOLD_OUT: 'sold_out', LIMIT_REACHED: 'limit' } as const;

/** Plafonds de la loterie et du membre, vérifiés sous le verrou de la loterie. */
function checkLimits(lottery: LotteryRow, held: number, tickets: number, ticketCount: number, now: Date): void {
  const blocker = lotteryPurchaseBlocker({
    status: 'OPEN',
    endsAt: lottery.endsAt,
    now,
    held,
    tickets,
    maxTicketsPerMember: lottery.maxTicketsPerMember,
    ticketCount,
    maxTickets: lottery.maxTickets,
  });
  if (blocker) throw new LotteryPurchaseRefused(BLOCKER_REFUSALS[blocker]);
}

/** Tickets comptés pour un membre : un workflow peut le remercier ou suivre la loterie. */
function publishTicketsBought(lottery: LotteryRow, userId: string, tickets: number, counts: { held: number; total: number }): void {
  kotboEventBus.publish('lottery:tickets-bought', {
    guildId: lottery.guildId,
    lotteryId: lottery.id,
    title: lottery.title,
    userId,
    tickets,
    held: counts.held,
    total: counts.total,
    timestamp: Date.now(),
  });
}

/** Un gagnant par rang, lot en clair dans la langue du serveur. */
async function publishWinners(lotteryId: string, winners: readonly WinnerRow[]): Promise<void> {
  const lottery = await prisma.lottery.findUnique({ where: { id: lotteryId }, select: { id: true, guildId: true, title: true } });
  if (!lottery || winners.length === 0) return;
  const locale = await resolveGuildLocale(lottery.guildId);
  const prizes = readStoredLotteryPrizes(winners.map((winner) => winner.prize));
  const labels = await labelsFor(lottery.guildId, itemIdsOf([], prizes));
  for (const winner of winners) {
    const [prize] = readStoredLotteryPrizes([winner.prize]);
    kotboEventBus.publish('lottery:winner', {
      guildId: lottery.guildId,
      lotteryId: lottery.id,
      title: lottery.title,
      userId: winner.userId,
      rank: winner.rank,
      prize: prize ? lotteryPrizeLabel(prize, labels, locale) : '',
      timestamp: Date.now(),
    });
  }
}

/**
 * Prend les tickets d'une offre payée sur Discord (pièces, objets) ou gratuite, en une
 * transaction : verrou, plafond, paiement, journal. Un refus annule le tout.
 */
async function purchaseTickets(lottery: LotteryRow, offer: Exclude<LotteryOffer, { kind: 'CUSTOM' }>, userId: string) {
  // Lu sans être créé : sans profil, il n'y a rien à débiter, et un clic refusé n'en laisse pas un vide.
  const profile = offer.kind === 'FREE' ? null : await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId: lottery.guildId, userId } },
    select: { id: true },
  });
  if (!profile && offer.kind !== 'FREE') throw new LotteryPurchaseRefused(offer.kind === 'COINS' ? 'no_coins' : 'no_items');

  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const before = await lockOpenLottery(tx, lottery.id, offer.tickets, now);

    const entry = await tx.lotteryEntry.upsert({
      where: { lotteryId_userId: { lotteryId: lottery.id, userId } },
      create: { lotteryId: lottery.id, guildId: lottery.guildId, userId, tickets: 0 },
      update: {},
    });
    checkLimits(lottery, entry.tickets, offer.tickets, before, now);
    await tx.lotteryEntry.update({ where: { id: entry.id }, data: { tickets: { increment: offer.tickets } } });

    if (offer.kind === 'FREE') {
      const taken = await tx.lotteryPurchase.count({ where: { lotteryId: lottery.id, userId, offerKind: 'FREE' } });
      if (taken > 0) throw new LotteryPurchaseRefused('free_taken');
    } else if (profile) {
      await lockRpgProfile(tx, profile.id);
      if (offer.kind === 'COINS') {
        const paid = await tx.rpgProfile.updateMany({
          where: { id: profile.id, balance: { gte: offer.coins } },
          data: { balance: { decrement: offer.coins } },
        });
        if (paid.count === 0) throw new LotteryPurchaseRefused('no_coins');
      } else if (!(await takeInventoryQuantity(tx, profile.id, offer.itemId, offer.quantity))) {
        throw new LotteryPurchaseRefused('no_items');
      }
    }

    await tx.lotteryPurchase.create({
      data: {
        lotteryId: lottery.id,
        guildId: lottery.guildId,
        userId,
        tickets: offer.tickets,
        offer: offer as unknown as Prisma.InputJsonValue,
        offerKind: offer.kind,
      },
    });

    return { held: entry.tickets + offer.tickets, total: before + offer.tickets };
  });
}

/**
 * Billet libre, payé hors de Discord : la demande attend le staff, rien n'est compté avant.
 * Une seule demande en attente par membre, et elle doit tenir sous le plafond.
 */
async function requestTickets(client: Client, lottery: LotteryRow, offer: Extract<LotteryOffer, { kind: 'CUSTOM' }>, userId: string): Promise<void> {
  const request = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const ticketCount = await lockOpenLottery(tx, lottery.id, 0, now);

    const pending = await tx.lotteryPurchase.count({ where: { lotteryId: lottery.id, userId, status: 'PENDING' } });
    if (pending > 0) throw new LotteryPurchaseRefused('request_pending');
    const entry = await tx.lotteryEntry.findUnique({ where: { lotteryId_userId: { lotteryId: lottery.id, userId } }, select: { tickets: true } });
    checkLimits(lottery, entry?.tickets ?? 0, offer.tickets, ticketCount, now);

    return tx.lotteryPurchase.create({
      data: {
        lotteryId: lottery.id,
        guildId: lottery.guildId,
        userId,
        tickets: offer.tickets,
        offer: offer as unknown as Prisma.InputJsonValue,
        offerKind: offer.kind,
        status: 'PENDING',
      },
      select: { id: true },
    });
  });
  broadcastDashboardStateChange(lottery.guildId, 'lottery_updated');
  // La demande est enregistrée : un salon des demandes injoignable ne doit pas faire croire au membre qu'elle a échoué.
  await postRequestNotice(client, lottery, request.id, userId, offer).catch((error: unknown) => {
    logger.warn('Lottery', `Avis de la demande ${request.id} impossible:`, error);
  });
}

/** Pose la demande dans le salon des demandes, avec de quoi l'accepter ou la refuser. */
async function postRequestNotice(
  client: Client,
  lottery: LotteryRow,
  requestId: string,
  userId: string,
  offer: Extract<LotteryOffer, { kind: 'CUSTOM' }>,
): Promise<void> {
  if (!lottery.requestChannelId) return;
  const channel = await fetchGuildChannel(client, lottery.guildId, lottery.requestChannelId);
  if (!channel?.isTextBased() || !channel.isSendable()) return;

  const locale = await resolveGuildLocale(lottery.guildId);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(lotteryActionId(ACCEPT_ACTION, lottery.id, requestId))
      .setLabel(m.lottery_request_button_accept({}, { locale }))
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(lotteryActionId(REJECT_ACTION, lottery.id, requestId))
      .setLabel(m.lottery_request_button_reject({}, { locale }))
      .setStyle(ButtonStyle.Danger),
  );
  const message = await channel.send({
    content: m.lottery_request_notice({
      user: `<@${userId}>`,
      tickets: formatNumber(offer.tickets, locale),
      title: lottery.title,
      cost: offer.label,
    }, { locale }),
    components: [row],
    allowedMentions: { parse: [] },
  }).catch((error: unknown) => {
    logger.warn('Lottery', `Demande ${requestId} non postée dans le salon des demandes:`, error);
    return null;
  });
  if (message) await prisma.lotteryPurchase.update({ where: { id: requestId }, data: { noticeMessageId: message.id } });
}

/** Retire les boutons d'une demande traitée et dit qui l'a fait. */
async function closeRequestNotice(
  client: Client,
  lottery: LotteryRow,
  request: { noticeMessageId: string | null; userId: string; tickets: number; offer: Prisma.JsonValue },
  outcome: string,
): Promise<void> {
  if (!lottery.requestChannelId || !request.noticeMessageId) return;
  const channel = await fetchGuildChannel(client, lottery.guildId, lottery.requestChannelId);
  if (!channel?.isTextBased()) return;
  const message = await channel.messages.fetch(request.noticeMessageId).catch(() => null);
  if (!message) return;

  const locale = await resolveGuildLocale(lottery.guildId);
  const [offer] = readStoredLotteryOffers([request.offer]);
  const notice = m.lottery_request_notice({
    user: `<@${request.userId}>`,
    tickets: formatNumber(request.tickets, locale),
    title: lottery.title,
    cost: offer?.kind === 'CUSTOM' ? offer.label : '?',
  }, { locale });
  await message.edit({ content: `${notice}\n${outcome}`, components: [], allowedMentions: { parse: [] } }).catch(() => null);
}

function refusalMessage(reason: PurchaseRefusal, lottery: LotteryRow, offer: LotteryOffer, labels: Labels, locale: BotLocale): string {
  const cost = offer.kind === 'FREE' ? '' : offerCost(offer, labels, locale);
  switch (reason) {
    case 'closed':
      return m.lottery_buy_closed({}, { locale });
    case 'limit':
      return m.lottery_buy_limit({ max: formatNumber(lottery.maxTicketsPerMember, locale) }, { locale });
    case 'no_coins':
      return m.lottery_buy_no_coins({ cost }, { locale });
    case 'no_items':
      return m.lottery_buy_no_items({ cost }, { locale });
    case 'item_gone':
      return m.lottery_buy_item_gone({}, { locale });
    case 'rpg_off':
      return m.lottery_buy_rpg_off({}, { locale });
    case 'economy_off':
      return m.lottery_buy_economy_off({}, { locale });
    case 'free_taken':
      return m.lottery_buy_free_taken({}, { locale });
    case 'request_pending':
      return m.lottery_request_pending({}, { locale });
    case 'sold_out':
      return m.lottery_buy_sold_out({}, { locale });
  }
}

/**
 * Loterie du serveur du clic, ou `null`. Dans un réseau, la ligne porte le serveur principal :
 * paiement et objets sont ceux du serveur où le membre clique.
 */
async function clickedLottery(interaction: ActionInteraction, lotteryId: string): Promise<LotteryRow | null> {
  const guildId = interaction.guildId;
  const lottery = guildId ? await prisma.lottery.findFirst({ where: { id: lotteryId, guildId } }) : null;
  return lottery && guildId ? { ...lottery, guildId } : null;
}

async function handleBuy(interaction: ActionInteraction, lotteryId: string, offerIndex: number, locale: BotLocale): Promise<string> {
  const lottery = await clickedLottery(interaction, lotteryId);
  if (!lottery) return m.lottery_buy_gone({}, { locale });
  if (!lotteryRoleAllowed(memberRoleIds(interaction), lottery.requiredRoleIds)) {
    return m.lottery_buy_role_missing({ roles: roleMentions(lottery.requiredRoleIds) }, { locale });
  }

  const offer = readStoredLotteryOffers(lottery.offers)[offerIndex];
  if (!offer) return m.lottery_buy_gone({}, { locale });
  const labels = await labelsFor(lottery.guildId, itemIdsOf([offer], []));

  const refusal = await paymentRefusal(lottery.guildId, offer);
  if (refusal) return refusalMessage(refusal, lottery, offer, labels, locale);

  try {
    if (offer.kind === 'CUSTOM') {
      await requestTickets(interaction.client, lottery, offer, interaction.user.id);
      return m.lottery_request_sent({ tickets: formatNumber(offer.tickets, locale), cost: offer.label }, { locale });
    }
    const { held, total } = await purchaseTickets(lottery, offer, interaction.user.id);
    publishTicketsBought(lottery, interaction.user.id, offer.tickets, { held, total });
    scheduleLotteryRefresh(interaction.client, lottery.id);
    return m.lottery_buy_success({
      held: formatNumber(held, locale),
      total: formatNumber(total, locale),
      chance: formatNumber(lotteryWinChance(held, total), locale),
    }, { locale });
  } catch (error) {
    if (error instanceof LotteryPurchaseRefused) return refusalMessage(error.reason, lottery, offer, labels, locale);
    logger.error('Lottery', `Achat sur la loterie ${lotteryId} impossible pour ${interaction.user.id}:`, error);
    return m.lottery_buy_failed({}, { locale });
  }
}

async function handleMine(interaction: ActionInteraction, lotteryId: string, locale: BotLocale): Promise<string> {
  const lottery = await clickedLottery(interaction, lotteryId);
  if (!lottery) return m.lottery_buy_gone({}, { locale });

  const userId = interaction.user.id;
  const [entry, request] = await Promise.all([
    prisma.lotteryEntry.findUnique({ where: { lotteryId_userId: { lotteryId, userId } }, select: { tickets: true } }),
    prisma.lotteryPurchase.findFirst({ where: { lotteryId, userId, status: 'PENDING' }, select: { tickets: true, offer: true } }),
  ]);
  const held = entry?.tickets ?? 0;
  const lines = [held === 0
    ? m.lottery_mine_none({}, { locale })
    : m.lottery_mine({
      held: formatNumber(held, locale),
      total: formatNumber(lottery.ticketCount, locale),
      chance: formatNumber(lotteryWinChance(held, lottery.ticketCount), locale),
    }, { locale })];
  const [pendingOffer] = request ? readStoredLotteryOffers([request.offer]) : [];
  if (request && pendingOffer?.kind === 'CUSTOM') {
    lines.push(m.lottery_mine_pending({ tickets: formatNumber(request.tickets, locale), cost: pendingOffer.label }, { locale }));
  }
  return lines.join('\n');
}

/** Offres d'une loterie qui en a trop pour les montrer toutes sous son message. */
async function handlePick(interaction: ActionInteraction, lotteryId: string, locale: BotLocale) {
  const lottery = await clickedLottery(interaction, lotteryId);
  if (!lottery) return { content: m.lottery_buy_gone({}, { locale }) };
  if (lottery.status !== 'OPEN' || lottery.endsAt <= new Date()) return { content: m.lottery_buy_closed({}, { locale }) };
  if (!lotteryRoleAllowed(memberRoleIds(interaction), lottery.requiredRoleIds)) {
    return { content: m.lottery_buy_role_missing({ roles: roleMentions(lottery.requiredRoleIds) }, { locale }) };
  }

  const offers = readStoredLotteryOffers(lottery.offers);
  if (offers.length === 0) return { content: m.lottery_buy_gone({}, { locale }) };
  const labels = await labelsFor(lottery.guildId, itemIdsOf(offers, []));
  return {
    content: m.lottery_pick_offer({}, { locale }),
    components: lotteryOfferRows(lottery.id, offerButtonsOf(offers, labels, locale)),
  };
}

/** Actions du message d'une loterie : prendre des tickets, ou voir les siens. */
export async function handleLotteryInteraction(interaction: ActionInteraction): Promise<void> {
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] }).catch(() => null);
  const locale = await resolveGuildLocale(interaction.guildId ?? '');
  const reply = (content: string) => interaction.editReply({ content, allowedMentions: { parse: [] } }).catch(() => null);

  if (!interaction.guildId || !(await isModuleEnabled(interaction.guildId, 'lottery'))) {
    await reply(m.lottery_buy_module_off({}, { locale }));
    return;
  }

  const [action, lotteryId, rawIndex] = interaction.customId.slice(LOTTERY_PREFIX.length).split(':');
  const offerIndex = Number(rawIndex);
  const known = action === MINE_ACTION || action === PICK_ACTION
    || (action === BUY_ACTION && Boolean(rawIndex) && Number.isInteger(offerIndex))
    || ((action === ACCEPT_ACTION || action === REJECT_ACTION) && Boolean(rawIndex));
  if (!lotteryId || !known) {
    await reply(m.lottery_buy_gone({}, { locale }));
    return;
  }

  if (action === MINE_ACTION) {
    await reply(await handleMine(interaction, lotteryId, locale));
    return;
  }
  if (action === PICK_ACTION) {
    await interaction.editReply({ ...(await handlePick(interaction, lotteryId, locale)), allowedMentions: { parse: [] } }).catch(() => null);
    return;
  }
  if (action === ACCEPT_ACTION || action === REJECT_ACTION) {
    await reply(await handleDecisionButton(interaction, lotteryId, rawIndex, action === ACCEPT_ACTION, locale));
    return;
  }
  await reply(await handleBuy(interaction, lotteryId, offerIndex, locale));
}

export type LotteryRequestDecision = 'accepted' | 'rejected' | 'not_pending' | 'closed' | 'limit' | 'sold_out';

/** Prévient le membre de la décision sur son billet libre ; un MP fermé n'est pas une erreur. */
async function notifyRequestDecision(client: Client, lottery: LotteryRow, userId: string, tickets: number, accepted: boolean): Promise<void> {
  const locale = await resolveGuildLocale(lottery.guildId);
  const content = accepted
    ? m.lottery_request_accepted_dm({ title: lottery.title, tickets: formatNumber(tickets, locale) }, { locale })
    : m.lottery_request_rejected_dm({ title: lottery.title }, { locale });
  await client.users.send(userId, { content }).catch(() => null);
}

/** Compte les tickets d'un billet accepté, sous le verrou de la loterie, plafonds revérifiés. */
async function acceptRequest(lottery: LotteryRow, request: { id: string; userId: string; tickets: number }, staffId: string): Promise<{ held: number; total: number }> {
  return prisma.$transaction(async (tx) => {
    const open = await tx.lottery.updateMany({
      where: { id: lottery.id, status: 'OPEN' },
      data: { ticketCount: { increment: request.tickets } },
    });
    if (open.count === 0) throw new LotteryPurchaseRefused('closed');
    const { ticketCount } = await tx.lottery.findUniqueOrThrow({ where: { id: lottery.id }, select: { ticketCount: true } });
    if (lottery.maxTickets !== null && ticketCount > lottery.maxTickets) throw new LotteryPurchaseRefused('sold_out');

    const decided = await tx.lotteryPurchase.updateMany({
      where: { id: request.id, status: 'PENDING' },
      data: { status: 'PAID', decidedAt: new Date(), decidedBy: staffId },
    });
    if (decided.count === 0) throw new LotteryPurchaseRefused('request_pending');

    const entry = await tx.lotteryEntry.upsert({
      where: { lotteryId_userId: { lotteryId: lottery.id, userId: request.userId } },
      create: { lotteryId: lottery.id, guildId: lottery.guildId, userId: request.userId, tickets: 0 },
      update: {},
    });
    if (lotteryMemberLimitReached(entry.tickets, request.tickets, lottery.maxTicketsPerMember)) throw new LotteryPurchaseRefused('limit');
    await tx.lotteryEntry.update({ where: { id: entry.id }, data: { tickets: { increment: request.tickets } } });
    return { held: entry.tickets + request.tickets, total: ticketCount };
  });
}

/**
 * Accepte ou refuse un billet libre, depuis le dashboard ou le salon des demandes. La
 * demande ne passe qu'une fois de l'attente à la décision ; le membre est prévenu, le
 * message du salon des demandes perd ses boutons et le compteur de la loterie suit.
 */
export async function decideLotteryRequest(
  client: Client,
  lotteryId: string,
  requestId: string,
  accept: boolean,
  staffId: string,
): Promise<LotteryRequestDecision> {
  const lottery = await prisma.lottery.findUnique({ where: { id: lotteryId } });
  const request = await prisma.lotteryPurchase.findFirst({ where: { id: requestId, lotteryId, status: 'PENDING' } });
  if (!lottery || !request) return 'not_pending';

  if (accept) {
    try {
      publishTicketsBought(lottery, request.userId, request.tickets, await acceptRequest(lottery, request, staffId));
    } catch (error) {
      if (!(error instanceof LotteryPurchaseRefused)) throw error;
      if (error.reason === 'closed' || error.reason === 'limit' || error.reason === 'sold_out') return error.reason;
      return 'not_pending';
    }
    scheduleLotteryRefresh(client, lottery.id);
  } else {
    const rejected = await prisma.lotteryPurchase.updateMany({
      where: { id: request.id, status: 'PENDING' },
      data: { status: 'REJECTED', decidedAt: new Date(), decidedBy: staffId },
    });
    if (rejected.count === 0) return 'not_pending';
  }

  const locale = await resolveGuildLocale(lottery.guildId);
  const outcome = accept
    ? m.lottery_request_notice_accepted({ staff: `<@${staffId}>` }, { locale })
    : m.lottery_request_notice_rejected({ staff: `<@${staffId}>` }, { locale });
  await Promise.all([
    notifyRequestDecision(client, lottery, request.userId, request.tickets, accept),
    closeRequestNotice(client, lottery, request, outcome),
  ]);
  broadcastDashboardStateChange(lottery.guildId, 'lottery_updated');
  return accept ? 'accepted' : 'rejected';
}

const DECISION_REPLIES: Record<LotteryRequestDecision, (locale: BotLocale) => string> = {
  accepted: (locale) => m.lottery_request_done_accepted({}, { locale }),
  rejected: (locale) => m.lottery_request_done_rejected({}, { locale }),
  not_pending: (locale) => m.lottery_request_handled({}, { locale }),
  closed: (locale) => m.lottery_buy_closed({}, { locale }),
  limit: (locale) => m.lottery_request_over_limit({}, { locale }),
  sold_out: (locale) => m.lottery_buy_sold_out({}, { locale }),
};

/** Bouton du salon des demandes, réservé à qui peut gérer le serveur. */
async function handleDecisionButton(interaction: ActionInteraction, lotteryId: string, requestId: string, accept: boolean, locale: BotLocale): Promise<string> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return m.lottery_request_forbidden({}, { locale });
  if (!(await clickedLottery(interaction, lotteryId))) return m.lottery_buy_gone({}, { locale });

  const result = await decideLotteryRequest(interaction.client, lotteryId, requestId, accept, interaction.user.id);
  // Déjà traitée (dashboard, tirage, annulation) : le message ne doit plus proposer de boutons.
  if (result === 'not_pending') await interaction.message.edit({ components: [] }).catch(() => null);
  return DECISION_REPLIES[result](locale);
}

/** Après un tirage ou une annulation : les demandes closes d'office perdent leurs boutons. */
async function expireRequestNotices(client: Client, lotteryId: string): Promise<void> {
  const lottery = await prisma.lottery.findUnique({ where: { id: lotteryId } });
  if (!lottery?.requestChannelId) return;
  const expired = await prisma.lotteryPurchase.findMany({
    where: { lotteryId, status: 'REJECTED', decidedBy: null, noticeMessageId: { not: null } },
    select: { noticeMessageId: true, userId: true, tickets: true, offer: true },
  });
  if (expired.length === 0) return;
  const locale = await resolveGuildLocale(lottery.guildId);
  const outcome = m.lottery_request_notice_expired({}, { locale });
  for (const request of expired) await closeRequestNotice(client, lottery, request, outcome);
}

/** Billets libres restés en attente quand la loterie se ferme : refusés, sans décideur. */
async function closePendingRequests(db: Prisma.TransactionClient, lotteryId: string): Promise<void> {
  await db.lotteryPurchase.updateMany({ where: { lotteryId, status: 'PENDING' }, data: { status: 'REJECTED', decidedAt: new Date() } });
}
/**
 * Participants qui ne sont plus sur le serveur au moment de la vérification. Seule compte
 * la présence à cet instant : un membre parti puis revenu garde ses chances. Sans réponse
 * de Discord, personne n'est écarté plutôt que de conclure d'une réponse partielle.
 */
async function absentParticipants(client: Client, lottery: { id: string; guildId: string; channelId: string | null }): Promise<Set<string>> {
  const guild = client.guilds.cache.get(await channelHomeGuild(client, lottery.guildId, lottery.channelId));
  if (!guild) return new Set();
  const entries = await prisma.lotteryEntry.findMany({ where: { lotteryId: lottery.id, tickets: { gt: 0 } }, select: { userId: true } });
  const userIds = entries.map((entry) => entry.userId);
  const present = userIds.length > 0 ? await presentAmong(guild, userIds) : null;
  return present ? new Set(userIds.filter((userId) => !present.has(userId))) : new Set();
}

/**
 * Tire une loterie ouverte, échue ou non (le dashboard peut avancer le tirage). Les
 * participants partis du serveur sont écartés : leur lot irait à un absent.
 *
 * Le passage à l'état tiré et l'écriture des gagnants partagent une transaction : la
 * condition sur l'état ouvert verrouille la ligne, un achat en cours attend donc sa fin
 * et se trouve refusé. Renvoie `false` quand la loterie n'était plus ouverte, ou plus échue
 * avec `onlyDue` : le staff a pu repousser la fin depuis que le cycle l'a lue.
 */
export async function drawLottery(client: Client, lotteryId: string, { onlyDue = false } = {}): Promise<boolean> {
  const target = await prisma.lottery.findUnique({ where: { id: lotteryId }, select: { id: true, guildId: true, channelId: true, status: true } });
  if (!target || target.status !== 'OPEN') return false;
  // Présence lue avant la transaction : elle interroge Discord. Un membre qui achète
  // entre-temps vient de cliquer sur le serveur, il n'est donc pas dans les absents.
  const absent = await absentParticipants(client, target);

  const drawn = await prisma.$transaction(async (tx) => {
    const claimed = await tx.lottery.updateMany({
      where: { id: lotteryId, status: 'OPEN', ...(onlyDue ? { endsAt: { lte: new Date() } } : {}) },
      data: { status: 'DRAWN', drawnAt: new Date() },
    });
    if (claimed.count === 0) return false;
    await closePendingRequests(tx, lotteryId);

    const lottery = await tx.lottery.findUniqueOrThrow({ where: { id: lotteryId } });
    const entries = await tx.lotteryEntry.findMany({
      where: { lotteryId, tickets: { gt: 0 } },
      orderBy: { createdAt: 'asc' },
      select: { userId: true, tickets: true },
    });
    const prizes = readStoredLotteryPrizes(lottery.prizes);
    const winners = drawLotteryWinners(entries, prizes.length, secureRandom, absent);

    await tx.lotteryWinner.createMany({
      data: winners.map((userId, index) => ({
        lotteryId,
        guildId: lottery.guildId,
        rank: index + 1,
        userId,
        prize: prizes[index] as unknown as Prisma.InputJsonValue,
        prizeKind: prizes[index].kind,
      })),
    });
    return true;
  });
  if (!drawn) return false;

  queueLotteryEventSync(client, lotteryId);
  logger.info('Lottery', `Loterie ${lotteryId} tirée.`);
  const pending = await prisma.lotteryWinner.findMany({ where: { lotteryId, paidAt: null, prizeKind: { not: 'CUSTOM' } } });
  for (const winner of pending) await settleWinner(client, winner);
  await refreshLotteryMessage(client, lotteryId);
  await announceLotteryResults(client, lotteryId);
  const winners = await prisma.lotteryWinner.findMany({ where: { lotteryId }, orderBy: { rank: 'asc' } });
  await publishWinners(lotteryId, winners).catch((error: unknown) => {
    logger.warn('Lottery', `Gagnants de la loterie ${lotteryId} non transmis aux workflows:`, error);
  });
  await expireRequestNotices(client, lotteryId).catch((error: unknown) => {
    logger.warn('Lottery', `Demandes closes de la loterie ${lotteryId} non mises à jour:`, error);
  });
  return true;
}

/** Nom et avatar d'un membre pour la roue ; parti du serveur, son compte suffit. */
async function wheelPerson(client: Client, guildId: string, userId: string): Promise<WheelPerson> {
  const member = await client.guilds.cache.get(guildId)?.members.fetch(userId).catch(() => null);
  const user = member?.user ?? await client.users.fetch(userId).catch(() => null);
  return {
    name: member?.displayName ?? user?.displayName ?? userId,
    avatarUrl: (member ?? user)?.displayAvatarURL({ extension: 'png', size: 64 }) ?? null,
  };
}

/** GIF de la roue arrêtée sur le premier gagnant, ou `null` : l'annonce part alors sans lui. */
async function wheelAttachment(client: Client, lottery: { id: string; guildId: string; channelId: string | null }, winnerId: string, locale: BotLocale): Promise<AttachmentBuilder | null> {
  const home = await channelHomeGuild(client, lottery.guildId, lottery.channelId);
  const entries = await prisma.lotteryEntry.findMany({
    where: { lotteryId: lottery.id, tickets: { gt: 0 } },
    select: { userId: true, tickets: true },
  });
  const gif = await renderLotteryWheel({
    entries,
    winnerId,
    people: async (userIds) => new Map(await Promise.all(userIds.map(async (userId) => [userId, await wheelPerson(client, home, userId)] as const))),
    othersLabel: (count) => m.lottery_wheel_others({ count }, { locale }),
    random: secureRandom,
  });
  return gif ? new AttachmentBuilder(gif, { name: 'lottery-wheel.gif' }) : null;
}

/** Salon de l'annonce, s'il accepte encore les messages du bot. */
async function sendableLotteryChannel(client: Client, lottery: LotteryRow) {
  const channel = await fetchGuildChannel(client, lottery.guildId, lottery.channelId);
  return channel?.isTextBased() && channel.isSendable() ? channel : null;
}

/** Réponse au message de la loterie, qui ne mentionne que les gagnants cités. */
function lotteryReply(lottery: LotteryRow, userIds: string[]) {
  return {
    reply: lottery.messageId ? { messageReference: lottery.messageId, failIfNotExists: false } : undefined,
    allowedMentions: { users: userIds, roles: [] },
  };
}

/** Résultats en réponse au message de la loterie : les gagnants y sont mentionnés. */
async function announceLotteryResults(client: Client, lotteryId: string): Promise<void> {
  const lottery = await prisma.lottery.findUnique({ where: { id: lotteryId } });
  if (!lottery) return;
  const channel = await sendableLotteryChannel(client, lottery);
  if (!channel) return;

  const locale = await resolveGuildLocale(lottery.guildId);
  const winners = await prisma.lotteryWinner.findMany({ where: { lotteryId }, orderBy: { rank: 'asc' } });
  const labels = await labelsFor(lottery.guildId, itemIdsOf([], readStoredLotteryPrizes(winners.map((winner) => winner.prize))));

  const content = winners.length > 0
    ? [m.lottery_results_announce({ title: lottery.title }, { locale }), ...winners.map((winner) => resultLine(winner, labels, locale))].join('\n')
    : m.lottery_results_none({ title: lottery.title }, { locale });
  const wheel = lottery.wheelAnimation && winners[0] ? await wheelAttachment(client, lottery, winners[0].userId, locale) : null;

  await channel.send({
    content,
    files: wheel ? [wheel] : [],
    ...lotteryReply(lottery, winners.map((winner) => winner.userId)),
  }).catch((error: unknown) => {
    logger.warn('Lottery', `Annonce des résultats de la loterie ${lotteryId} impossible:`, error);
  });
}

/**
 * Marque un lot remis, sous condition : `false` quand un autre passage l'a déjà fait, ou
 * quand un nouveau tirage a donné le rang à un autre membre entre-temps.
 */
async function markWinnerPaid(db: Prisma.TransactionClient, winner: Pick<WinnerRow, 'id' | 'userId'>): Promise<boolean> {
  const marked = await db.lotteryWinner.updateMany({
    where: { id: winner.id, userId: winner.userId, paidAt: null },
    data: { paidAt: new Date(), failure: null },
  });
  return marked.count > 0;
}

/** Remet un lot rangé en base, dans la transaction qui le marque remis : jamais deux fois. */
async function payInTransaction(winner: WinnerRow, profileId: string, pay: (tx: Prisma.TransactionClient) => Promise<unknown>): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (!(await markWinnerPaid(tx, winner))) return;
    await lockRpgProfile(tx, profileId);
    await pay(tx);
  });
}

/** Remet le lot d'un gagnant. Renvoie le motif d'échec, `null` quand le lot est remis. */
async function payWinner(client: Client, winner: WinnerRow): Promise<LotteryPrizeFailure | null> {
  const [prize] = readStoredLotteryPrizes([winner.prize]);
  if (!prize || prize.kind === 'CUSTOM') return null;
  const lottery = await prisma.lottery.findUnique({ where: { id: winner.lotteryId }, select: { channelId: true } });
  const guildId = await channelHomeGuild(client, winner.guildId, lottery?.channelId);

  if (prize.kind === 'ROLE') {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return 'error';
    const member = await guild.members.fetch(winner.userId).catch(() => null);
    if (!member) return 'member_left';
    const role = guild.roles.cache.get(prize.roleId) ?? await guild.roles.fetch(prize.roleId).catch(() => null);
    if (!role || roleBlockerOf(role, await botMember(guild))) return 'role_blocked';
    await member.roles.add(role, 'Loterie : lot gagné');
    await markWinnerPaid(prisma, winner);
    return null;
  }

  const profile = await getOrCreateRpgProfile(guildId, winner.userId);
  if (prize.kind === 'COINS') {
    await payInTransaction(winner, profile.id, (tx) =>
      tx.rpgProfile.update({ where: { id: profile.id }, data: { balance: { increment: prize.coins } } }));
    return null;
  }

  const item = await prisma.rpgItem.findFirst({
    where: { id: prize.itemId, OR: [{ guildId: null }, { guildId }] },
    select: { id: true },
  });
  if (!item) return 'item_gone';
  await payInTransaction(winner, profile.id, (tx) => addInventoryQuantity(tx, profile.id, prize.itemId, prize.quantity));
  return null;
}

/**
 * Tente la remise d'un lot, après l'avoir pris à bail par une écriture conditionnelle
 * sur `attemptedAt` : deux passages ne remettent pas le même lot. Un échec est noté ;
 * un échec sans issue (membre parti, objet supprimé) épuise les reprises d'un coup.
 */
async function settleWinner(client: Client, winner: WinnerRow): Promise<void> {
  const leased = await prisma.lotteryWinner.updateMany({
    where: { id: winner.id, paidAt: null, attemptedAt: winner.attemptedAt },
    data: { attemptedAt: new Date() },
  });
  if (leased.count === 0) return;

  const failure = await payWinner(client, winner).catch((error: unknown) => {
    logger.error('Lottery', `Remise du lot ${winner.id} (loterie ${winner.lotteryId}) impossible:`, error);
    return 'error' as const;
  });
  if (!failure) return;

  // Un nouveau tirage a pu donner le rang à un autre membre : l'échec ne le concerne pas.
  await prisma.lotteryWinner.updateMany({
    where: { id: winner.id, userId: winner.userId, paidAt: null },
    data: {
      failure,
      attempts: TERMINAL_FAILURES.has(failure) ? LOTTERY_PAYOUT_MAX_ATTEMPTS : { increment: 1 },
    },
  });
}

/** Serveurs où le module tourne : filtrés avant de prendre un lot, sinon les autres le rempliraient. */
async function guildsWithLottery(rows: { guildId: string }[]): Promise<string[]> {
  const enabled = await Promise.all(rows.map(({ guildId }) => isModuleEnabled(guildId, 'lottery')));
  return rows.filter((_, index) => enabled[index]).map(({ guildId }) => guildId);
}

/** Reprend les lots restés en attente (rôle refusé, erreur passagère) sur les serveurs où le module tourne. */
async function retryPendingPrizes(client: Client): Promise<void> {
  const where = {
    guildId: { in: servedGuildIds(client) },
    paidAt: null,
    prizeKind: { not: 'CUSTOM' },
    attempts: { lt: LOTTERY_PAYOUT_MAX_ATTEMPTS },
    attemptedAt: { lte: new Date(Date.now() - PAYOUT_RETRY_MS) },
  };
  const guilds = await prisma.lotteryWinner.findMany({ where, distinct: ['guildId'], select: { guildId: true } });
  const pending = await prisma.lotteryWinner.findMany({
    where: { ...where, guildId: { in: await guildsWithLottery(guilds) } },
    orderBy: { attemptedAt: 'asc' },
    take: PAYOUT_BATCH,
  });
  for (const winner of pending) await settleWinner(client, winner);
}

/**
 * Relance la remise des lots en attente d'une loterie, reprises remises à zéro : le staff
 * a pu corriger ce qui bloquait (rôle replacé sous celui du bot). Renvoie le nombre de
 * lots toujours en attente, lots libres exclus.
 */
export async function retryLotteryPrizes(client: Client, lotteryId: string): Promise<number> {
  const where = { lotteryId, paidAt: null, prizeKind: { not: 'CUSTOM' } };
  await prisma.lotteryWinner.updateMany({ where, data: { attempts: 0, failure: null } });
  for (const winner of await prisma.lotteryWinner.findMany({ where })) await settleWinner(client, winner);
  return prisma.lotteryWinner.count({ where });
}

export type LotteryRerollResult = 'rerolled' | 'not_pending' | 'no_candidate';

/**
 * Nouveau tirage pour le seul rang d'un gagnant dont le lot n'est pas remis (parti du
 * serveur, lot libre jamais réclamé). Les autres rangs gardent leur gagnant : eux, les
 * gagnants déjà remplacés et les membres qui ne sont plus là sont écartés.
 */
export async function rerollLotteryWinner(
  client: Client,
  lotteryId: string,
  winnerId: string,
  random: () => number = secureRandom,
): Promise<LotteryRerollResult> {
  const current = await prisma.lotteryWinner.findFirst({ where: { id: winnerId, lotteryId, paidAt: null }, select: { lottery: { select: { id: true, guildId: true, channelId: true } } } });
  if (!current) return 'not_pending';
  const absent = await absentParticipants(client, current.lottery);

  const result = await prisma.$transaction(async (tx): Promise<LotteryRerollResult> => {
    // Verrou de la loterie : deux nouveaux tirages simultanés ne désignent pas le même membre.
    const locked = await tx.lottery.updateMany({ where: { id: lotteryId, status: 'DRAWN' }, data: { updatedAt: new Date() } });
    if (locked.count === 0) return 'not_pending';

    const winners = await tx.lotteryWinner.findMany({
      where: { lotteryId },
      select: { id: true, userId: true, replacedUserIds: true, paidAt: true },
    });
    const winner = winners.find((other) => other.id === winnerId);
    if (!winner || winner.paidAt) return 'not_pending';

    const entries = await tx.lotteryEntry.findMany({
      where: { lotteryId, tickets: { gt: 0 } },
      orderBy: { createdAt: 'asc' },
      select: { userId: true, tickets: true },
    });
    const userId = drawLotteryReplacement(entries, new Set([...lotteryRerollExcluded(winners), ...absent]), random);
    if (!userId) return 'no_candidate';

    await tx.lotteryWinner.update({
      where: { id: winnerId },
      data: { userId, replacedUserIds: { push: winner.userId }, attempts: 0, failure: null, attemptedAt: new Date() },
    });
    return 'rerolled';
  });
  if (result !== 'rerolled') return result;

  const winner = await prisma.lotteryWinner.findUniqueOrThrow({ where: { id: winnerId } });
  logger.info('Lottery', `Rang ${winner.rank} de la loterie ${lotteryId} tiré à nouveau.`);
  if (winner.prizeKind !== 'CUSTOM') await settleWinner(client, winner);
  await refreshLotteryMessage(client, lotteryId);
  await announceReplacement(client, winner);
  await publishWinners(lotteryId, [winner]).catch((error: unknown) => {
    logger.warn('Lottery', `Nouveau gagnant de la loterie ${lotteryId} non transmis aux workflows:`, error);
  });
  return 'rerolled';
}

/** Nouveau gagnant d'un rang, en réponse au message de la loterie. */
async function announceReplacement(client: Client, winner: WinnerRow): Promise<void> {
  const lottery = await prisma.lottery.findUnique({ where: { id: winner.lotteryId } });
  if (!lottery) return;
  const channel = await sendableLotteryChannel(client, lottery);
  if (!channel) return;

  const locale = await resolveGuildLocale(lottery.guildId);
  const labels = await labelsFor(lottery.guildId, itemIdsOf([], readStoredLotteryPrizes([winner.prize])));
  const content = [m.lottery_reroll_announce({ title: lottery.title }, { locale }), resultLine(winner, labels, locale)].join('\n');
  await channel.send({ content, ...lotteryReply(lottery, [winner.userId]) }).catch((error: unknown) => {
    logger.warn('Lottery', `Annonce du nouveau gagnant de la loterie ${lottery.id} impossible:`, error);
  });
}

/** Tirage des loteries échues, puis reprise des lots en attente. Appelé chaque minute. */
export async function runLotteryCycle(client: Client): Promise<void> {
  const where = { guildId: { in: servedGuildIds(client) }, status: 'OPEN' as const, endsAt: { lte: new Date() } };
  const guilds = await prisma.lottery.findMany({ where, distinct: ['guildId'], select: { guildId: true } });
  // Un module éteint garde sa loterie ouverte jusqu'à son retour : tirer sans pouvoir
  // remettre les lots ni annoncer les gagnants ne servirait personne.
  const due = await prisma.lottery.findMany({
    where: { ...where, guildId: { in: await guildsWithLottery(guilds) } },
    orderBy: { endsAt: 'asc' },
    take: DRAW_BATCH,
    select: { id: true },
  });
  for (const lottery of due) {
    await drawLottery(client, lottery.id, { onlyDue: true }).catch((error: unknown) => {
      logger.error('Lottery', `Tirage de la loterie ${lottery.id} impossible:`, error);
    });
  }
  await retryPendingPrizes(client);
}

/**
 * Rend un achat à son auteur, dans la transaction qui le marque remboursé. Un ticket
 * gratuit n'a rien à rendre ; un billet libre, payé hors de Discord, reste au staff.
 */
async function refundPurchase(purchase: { id: string; guildId: string; userId: string; offer: Prisma.JsonValue }): Promise<boolean> {
  const [offer] = readStoredLotteryOffers([purchase.offer]);
  if (!offer || offer.kind === 'CUSTOM') return false;
  const markRefunded = (db: Prisma.TransactionClient) =>
    db.lotteryPurchase.updateMany({ where: { id: purchase.id, refundedAt: null }, data: { refundedAt: new Date() } });
  if (offer.kind === 'FREE') return (await markRefunded(prisma)).count > 0;
  const profile = await getOrCreateRpgProfile(purchase.guildId, purchase.userId);

  return prisma.$transaction(async (tx) => {
    const marked = await markRefunded(tx);
    if (marked.count === 0) return false;
    await lockRpgProfile(tx, profile.id);
    if (offer.kind === 'COINS') {
      await tx.rpgProfile.update({ where: { id: profile.id }, data: { balance: { increment: offer.coins } } });
    } else {
      await addInventoryQuantity(tx, profile.id, offer.itemId, offer.quantity);
    }
    return true;
  });
}

/**
 * Annule une loterie ouverte et rembourse chaque achat. Un achat qui ne peut être rendu
 * (objet supprimé depuis, billet libre payé hors de Discord) reste non remboursé et
 * compté : la page le signale au staff.
 */
export async function cancelLottery(client: Client, lotteryId: string): Promise<{ cancelled: boolean; refunded: number; failed: number }> {
  const cancelled = await prisma.lottery.updateMany({
    where: { id: lotteryId, status: 'OPEN' },
    data: { status: 'CANCELLED', cancelledAt: new Date() },
  });
  if (cancelled.count === 0) return { cancelled: false, refunded: 0, failed: 0 };
  queueLotteryEventSync(client, lotteryId);
  await closePendingRequests(prisma, lotteryId);

  // Rendu là où le membre a payé : dans un réseau, l'achat porte le serveur principal.
  const lottery = await prisma.lottery.findUniqueOrThrow({ where: { id: lotteryId }, select: { guildId: true, channelId: true } });
  const guildId = await channelHomeGuild(client, lottery.guildId, lottery.channelId);
  const purchases = await prisma.lotteryPurchase.findMany({
    where: { lotteryId, refundedAt: null, status: 'PAID' },
    select: { id: true, userId: true, offer: true },
  });
  let refunded = 0;
  let failed = 0;
  for (const purchase of purchases) {
    const ok = await refundPurchase({ ...purchase, guildId }).catch((error: unknown) => {
      logger.error('Lottery', `Remboursement de l'achat ${purchase.id} (loterie ${lotteryId}) impossible:`, error);
      return false;
    });
    if (ok) refunded += 1;
    else failed += 1;
  }

  await refreshLotteryMessage(client, lotteryId);
  await expireRequestNotices(client, lotteryId).catch((error: unknown) => {
    logger.warn('Lottery', `Demandes closes de la loterie ${lotteryId} non mises à jour:`, error);
  });
  logger.info('Lottery', `Loterie ${lotteryId} annulée : ${refunded} achats remboursés, ${failed} en échec.`);
  return { cancelled: true, refunded, failed };
}
