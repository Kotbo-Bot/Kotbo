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
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type Client,
} from 'discord.js';
import type { Prisma } from '@prisma/client';
import {
  LOTTERY_PAYOUT_MAX_ATTEMPTS,
  drawLotteryWinners,
  lotteryPublishBlocker,
  lotteryPurchaseBlocker,
  lotteryWinChance,
  readStoredLotteryOffers,
  readStoredLotteryPrizes,
  type LotteryOffer,
  type LotteryPrize,
  type LotteryPublishBlocker,
} from '@kotbo/shared';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { COLORS, joinFieldEntries } from '../../utils/embeds.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { fetchGuildChannel } from '../../utils/panelMessage.js';
import { botMember, roleBlockerOf } from '../../utils/botRoleAccess.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { getOrCreateRpgProfile } from './economyService.js';
import { addInventoryQuantity, lockRpgProfile, takeInventoryQuantity } from './rpg/rpgInventoryWrites.js';

export const LOTTERY_PREFIX = 'lottery:';
const BUY_ACTION = 'buy';
const MINE_ACTION = 'mine';

/** Loteries échues tirées par passage du cycle. */
const DRAW_BATCH = 10;
/** Lots en attente repris par passage du cycle. */
const PAYOUT_BATCH = 50;
/** Délai entre deux tentatives de remise d'un même lot. */
const PAYOUT_RETRY_MS = 5 * 60 * 1000;
/** Une rangée de boutons Discord en tient cinq, autant que d'offres possibles. */
const BUTTON_LABEL_MAX = 80;

type LotteryRow = NonNullable<Awaited<ReturnType<typeof prisma.lottery.findUnique>>>;
type WinnerRow = NonNullable<Awaited<ReturnType<typeof prisma.lotteryWinner.findFirst>>>;
type ItemNames = Map<string, string>;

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

/** Objets nommés par les offres et les lots, en une lecture. Un objet supprimé est absent. */
async function itemNamesFor(guildId: string, itemIds: string[]): Promise<ItemNames> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Map();
  const items = await prisma.rpgItem.findMany({
    where: { id: { in: ids }, OR: [{ guildId: null }, { guildId }] },
    select: { id: true, name: true, emoji: true },
  });
  return new Map(items.map((item) => [item.id, `${item.emoji} ${item.name}`.trim()]));
}

function itemIdsOf(offers: readonly LotteryOffer[], prizes: readonly LotteryPrize[]): string[] {
  return [
    ...offers.flatMap((offer) => (offer.kind === 'ITEM' ? [offer.itemId] : [])),
    ...prizes.flatMap((prize) => (prize.kind === 'ITEM' ? [prize.itemId] : [])),
  ];
}

function itemLabel(items: ItemNames, itemId: string, quantity: number, locale: BotLocale): string {
  return m.lottery_cost_item({ quantity: formatNumber(quantity, locale), item: items.get(itemId) ?? itemId }, { locale });
}

export function lotteryPrizeLabel(prize: LotteryPrize, items: ItemNames, locale: BotLocale): string {
  switch (prize.kind) {
    case 'COINS':
      return m.lottery_cost_coins({ amount: formatNumber(prize.coins, locale) }, { locale });
    case 'ITEM':
      return itemLabel(items, prize.itemId, prize.quantity, locale);
    case 'ROLE':
      return `<@&${prize.roleId}>`;
    case 'CUSTOM':
      return m.lottery_prize_custom({ label: prize.label }, { locale });
  }
}

function offerCost(offer: LotteryOffer, items: ItemNames, locale: BotLocale): string {
  return offer.kind === 'COINS'
    ? m.lottery_cost_coins({ amount: formatNumber(offer.coins, locale) }, { locale })
    : itemLabel(items, offer.itemId, offer.quantity, locale);
}

function offerLabel(offer: LotteryOffer, items: ItemNames, locale: BotLocale): string {
  const cost = offerCost(offer, items, locale);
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

function buyCustomId(lotteryId: string, offerIndex: number): string {
  return `${LOTTERY_PREFIX}${BUY_ACTION}:${lotteryId}:${offerIndex}`;
}

function mineCustomId(lotteryId: string): string {
  return `${LOTTERY_PREFIX}${MINE_ACTION}:${lotteryId}`;
}

/** Annonce d'une loterie ouverte : lots, offres, échéance et plafond, un bouton par offre. */
function buildOpenMessage(lottery: LotteryRow, items: ItemNames, locale: BotLocale) {
  const offers = readStoredLotteryOffers(lottery.offers);
  const prizes = readStoredLotteryPrizes(lottery.prizes);
  const endsAt = Math.floor(lottery.endsAt.getTime() / 1000);

  const embed = new EmbedBuilder()
    .setTitle(lottery.title)
    .setColor(COLORS.primary)
    .addFields(
      { name: m.lottery_embed_prizes({}, { locale }), value: prizeList(prizes.map((prize) => lotteryPrizeLabel(prize, items, locale)), locale) },
      { name: m.lottery_embed_offers({}, { locale }), value: offers.map((offer) => offerLabel(offer, items, locale)).join('\n') },
      { name: m.lottery_embed_draw({}, { locale }), value: `<t:${endsAt}:F> (<t:${endsAt}:R>)`, inline: true },
      {
        name: m.lottery_embed_limit({}, { locale }),
        value: m.lottery_embed_limit_value({ count: formatNumber(lottery.maxTicketsPerMember, locale) }, { locale }),
        inline: true,
      },
    );
  if (lottery.description) embed.setDescription(lottery.description);

  const buyRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    offers.map((offer, index) => new ButtonBuilder()
      .setCustomId(buyCustomId(lottery.id, index))
      .setLabel(offerLabel(offer, items, locale).slice(0, BUTTON_LABEL_MAX))
      .setStyle(ButtonStyle.Primary)),
  );
  const mineRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(mineCustomId(lottery.id))
      .setLabel(m.lottery_button_mine({}, { locale }))
      .setStyle(ButtonStyle.Secondary),
  );

  return { embeds: [embed], components: [buyRow, mineRow] };
}

/** Bilan d'une loterie tirée : gagnants par rang, tickets vendus et participants. */
async function buildDrawnMessage(lottery: LotteryRow, items: ItemNames, locale: BotLocale) {
  const [winners, participants] = await Promise.all([
    prisma.lotteryWinner.findMany({ where: { lotteryId: lottery.id }, orderBy: { rank: 'asc' } }),
    prisma.lotteryEntry.count({ where: { lotteryId: lottery.id, tickets: { gt: 0 } } }),
  ]);

  const embed = new EmbedBuilder()
    .setTitle(m.lottery_drawn_title({ title: lottery.title }, { locale }))
    .setColor(winners.length > 0 ? COLORS.success : COLORS.dark)
    .setDescription(winners.length > 0
      ? winners.map((winner) => resultLine(winner, items, locale)).join('\n')
      : m.lottery_drawn_none({}, { locale }))
    .setFooter({
      text: m.lottery_drawn_footer({
        tickets: formatNumber(lottery.ticketCount, locale),
        participants: formatNumber(participants, locale),
      }, { locale }),
    });

  return { embeds: [embed], components: [] };
}

function buildCancelledMessage(lottery: LotteryRow, locale: BotLocale) {
  const embed = new EmbedBuilder()
    .setTitle(m.lottery_cancelled_title({ title: lottery.title }, { locale }))
    .setColor(COLORS.dark)
    .setDescription(m.lottery_cancelled_desc({}, { locale }));
  return { embeds: [embed], components: [] };
}

function resultLine(winner: WinnerRow, items: ItemNames, locale: BotLocale): string {
  const [prize] = readStoredLotteryPrizes([winner.prize]);
  return m.lottery_results_line({
    rank: winner.rank,
    user: `<@${winner.userId}>`,
    prize: prize ? lotteryPrizeLabel(prize, items, locale) : '?',
  }, { locale });
}

async function messageFor(lottery: LotteryRow, locale: BotLocale) {
  const items = await itemNamesFor(
    lottery.guildId,
    itemIdsOf(readStoredLotteryOffers(lottery.offers), readStoredLotteryPrizes(lottery.prizes)),
  );
  if (lottery.status === 'DRAWN') return buildDrawnMessage(lottery, items, locale);
  if (lottery.status === 'CANCELLED') return buildCancelledMessage(lottery, locale);
  return buildOpenMessage(lottery, items, locale);
}

/** Remet le message d'une loterie à son état en base (titre modifié, tirage, annulation). */
export async function refreshLotteryMessage(client: Client, lotteryId: string): Promise<void> {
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
  const message = await channel.send({ ...(await messageFor({ ...lottery, status: 'OPEN' }, locale)), allowedMentions: { parse: [] } })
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

  logger.info('Lottery', `Loterie ${lottery.id} publiée sur ${lottery.guildId}.`);
  return { ok: true };
}

type PurchaseRefusal = 'closed' | 'limit' | 'no_coins' | 'no_items' | 'item_gone' | 'rpg_off';

class LotteryPurchaseRefused extends Error {
  constructor(readonly reason: PurchaseRefusal) {
    super(reason);
  }
}

/** L'objet demandé par une offre existe encore, et le RPG qui porte l'inventaire est actif. */
async function itemOfferRefusal(guildId: string, offer: LotteryOffer): Promise<PurchaseRefusal | null> {
  if (offer.kind !== 'ITEM') return null;
  const config = await prisma.economyConfig.findUnique({ where: { guildId }, select: { rpgEnabled: true } });
  if (!config?.rpgEnabled) return 'rpg_off';
  const item = await prisma.rpgItem.findFirst({
    where: { id: offer.itemId, OR: [{ guildId: null }, { guildId }] },
    select: { id: true },
  });
  return item ? null : 'item_gone';
}

/**
 * Achète les tickets d'une offre, en une transaction.
 *
 * La ligne de la loterie est d'abord incrémentée sous condition d'état ouvert : elle est
 * ainsi verrouillée jusqu'à la fin, ce qui range les achats d'une même loterie l'un après
 * l'autre et ferme la porte à un achat qui se glisserait après le tirage. Le plafond par
 * membre, le paiement et le journal d'achat suivent ; un refus annule le tout.
 */
async function purchaseTickets(lottery: LotteryRow, offer: LotteryOffer, userId: string) {
  const profile = await getOrCreateRpgProfile(lottery.guildId, userId);

  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const open = await tx.lottery.updateMany({
      where: { id: lottery.id, status: 'OPEN', endsAt: { gt: now } },
      data: { ticketCount: { increment: offer.tickets } },
    });
    if (open.count === 0) throw new LotteryPurchaseRefused('closed');

    const entry = await tx.lotteryEntry.upsert({
      where: { lotteryId_userId: { lotteryId: lottery.id, userId } },
      create: { lotteryId: lottery.id, guildId: lottery.guildId, userId, tickets: 0 },
      update: {},
    });
    const blocker = lotteryPurchaseBlocker({
      status: 'OPEN',
      endsAt: lottery.endsAt,
      now,
      held: entry.tickets,
      tickets: offer.tickets,
      maxTicketsPerMember: lottery.maxTicketsPerMember,
    });
    if (blocker) throw new LotteryPurchaseRefused(blocker === 'LIMIT_REACHED' ? 'limit' : 'closed');
    await tx.lotteryEntry.update({ where: { id: entry.id }, data: { tickets: { increment: offer.tickets } } });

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

    await tx.lotteryPurchase.create({
      data: {
        lotteryId: lottery.id,
        guildId: lottery.guildId,
        userId,
        tickets: offer.tickets,
        offer: offer as unknown as Prisma.InputJsonValue,
      },
    });

    const { ticketCount } = await tx.lottery.findUniqueOrThrow({ where: { id: lottery.id }, select: { ticketCount: true } });
    return { held: entry.tickets + offer.tickets, total: ticketCount };
  });
}

function refusalMessage(reason: PurchaseRefusal, lottery: LotteryRow, offer: LotteryOffer, items: ItemNames, locale: BotLocale): string {
  switch (reason) {
    case 'closed':
      return m.lottery_buy_closed({}, { locale });
    case 'limit':
      return m.lottery_buy_limit({ max: formatNumber(lottery.maxTicketsPerMember, locale) }, { locale });
    case 'no_coins':
      return m.lottery_buy_no_coins({ cost: offerCost(offer, items, locale) }, { locale });
    case 'no_items':
      return m.lottery_buy_no_items({ cost: offerCost(offer, items, locale) }, { locale });
    case 'item_gone':
      return m.lottery_buy_item_gone({}, { locale });
    case 'rpg_off':
      return m.lottery_buy_rpg_off({}, { locale });
  }
}

async function handleBuy(interaction: ButtonInteraction, lotteryId: string, offerIndex: number, locale: BotLocale): Promise<string> {
  const lottery = await prisma.lottery.findUnique({ where: { id: lotteryId } });
  if (!lottery || lottery.guildId !== interaction.guildId) return m.lottery_buy_gone({}, { locale });

  const offer = readStoredLotteryOffers(lottery.offers)[offerIndex];
  if (!offer) return m.lottery_buy_gone({}, { locale });
  const items = await itemNamesFor(lottery.guildId, itemIdsOf([offer], []));

  const itemRefusal = await itemOfferRefusal(lottery.guildId, offer);
  if (itemRefusal) return refusalMessage(itemRefusal, lottery, offer, items, locale);

  try {
    const { held, total } = await purchaseTickets(lottery, offer, interaction.user.id);
    return m.lottery_buy_success({
      held: formatNumber(held, locale),
      total: formatNumber(total, locale),
      chance: formatNumber(lotteryWinChance(held, total), locale),
    }, { locale });
  } catch (error) {
    if (error instanceof LotteryPurchaseRefused) return refusalMessage(error.reason, lottery, offer, items, locale);
    logger.error('Lottery', `Achat sur la loterie ${lotteryId} impossible pour ${interaction.user.id}:`, error);
    return m.lottery_buy_failed({}, { locale });
  }
}

async function handleMine(interaction: ButtonInteraction, lotteryId: string, locale: BotLocale): Promise<string> {
  const lottery = await prisma.lottery.findUnique({ where: { id: lotteryId }, select: { guildId: true, ticketCount: true } });
  if (!lottery || lottery.guildId !== interaction.guildId) return m.lottery_buy_gone({}, { locale });

  const entry = await prisma.lotteryEntry.findUnique({
    where: { lotteryId_userId: { lotteryId, userId: interaction.user.id } },
    select: { tickets: true },
  });
  const held = entry?.tickets ?? 0;
  if (held === 0) return m.lottery_mine_none({}, { locale });
  return m.lottery_mine({
    held: formatNumber(held, locale),
    total: formatNumber(lottery.ticketCount, locale),
    chance: formatNumber(lotteryWinChance(held, lottery.ticketCount), locale),
  }, { locale });
}

/** Boutons du message d'une loterie : acheter une offre, ou voir ses tickets. */
export async function handleLotteryInteraction(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] }).catch(() => null);
  const locale = await resolveGuildLocale(interaction.guildId ?? '');
  const reply = (content: string) => interaction.editReply({ content }).catch(() => null);

  if (!interaction.guildId || !(await isModuleEnabled(interaction.guildId, 'lottery'))) {
    await reply(m.lottery_buy_module_off({}, { locale }));
    return;
  }

  const [action, lotteryId, rawIndex] = interaction.customId.slice(LOTTERY_PREFIX.length).split(':');
  if (!lotteryId) return;

  if (action === MINE_ACTION) {
    await reply(await handleMine(interaction, lotteryId, locale));
    return;
  }
  const offerIndex = Number(rawIndex);
  if (action !== BUY_ACTION || !Number.isInteger(offerIndex)) return;
  await reply(await handleBuy(interaction, lotteryId, offerIndex, locale));
}

/**
 * Tire une loterie ouverte, échue ou non (le dashboard peut avancer le tirage).
 *
 * Le passage à l'état tiré et l'écriture des gagnants partagent une transaction : la
 * condition sur l'état ouvert verrouille la ligne, un achat en cours attend donc sa fin
 * et se trouve refusé. Renvoie `false` quand la loterie n'était plus ouverte.
 */
export async function drawLottery(client: Client, lotteryId: string, random: () => number = secureRandom): Promise<boolean> {
  const drawn = await prisma.$transaction(async (tx) => {
    const claimed = await tx.lottery.updateMany({
      where: { id: lotteryId, status: 'OPEN' },
      data: { status: 'DRAWN', drawnAt: new Date() },
    });
    if (claimed.count === 0) return false;

    const lottery = await tx.lottery.findUniqueOrThrow({ where: { id: lotteryId } });
    const entries = await tx.lotteryEntry.findMany({
      where: { lotteryId, tickets: { gt: 0 } },
      orderBy: { createdAt: 'asc' },
      select: { userId: true, tickets: true },
    });
    const prizes = readStoredLotteryPrizes(lottery.prizes);
    const winners = drawLotteryWinners(entries, prizes.length, random);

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

  logger.info('Lottery', `Loterie ${lotteryId} tirée.`);
  const pending = await prisma.lotteryWinner.findMany({ where: { lotteryId, paidAt: null, prizeKind: { not: 'CUSTOM' } } });
  for (const winner of pending) await settleWinner(client, winner);
  await refreshLotteryMessage(client, lotteryId);
  await announceLotteryResults(client, lotteryId);
  return true;
}

/** Résultats en réponse au message de la loterie : les gagnants y sont mentionnés. */
async function announceLotteryResults(client: Client, lotteryId: string): Promise<void> {
  const lottery = await prisma.lottery.findUnique({ where: { id: lotteryId } });
  if (!lottery) return;
  const channel = await fetchGuildChannel(client, lottery.guildId, lottery.channelId);
  if (!channel?.isTextBased() || !channel.isSendable()) return;

  const locale = await resolveGuildLocale(lottery.guildId);
  const winners = await prisma.lotteryWinner.findMany({ where: { lotteryId }, orderBy: { rank: 'asc' } });
  const items = await itemNamesFor(lottery.guildId, itemIdsOf([], readStoredLotteryPrizes(winners.map((winner) => winner.prize))));

  const content = winners.length > 0
    ? [m.lottery_results_announce({ title: lottery.title }, { locale }), ...winners.map((winner) => resultLine(winner, items, locale))].join('\n')
    : m.lottery_results_none({ title: lottery.title }, { locale });

  await channel.send({
    content,
    reply: lottery.messageId ? { messageReference: lottery.messageId, failIfNotExists: false } : undefined,
    allowedMentions: { users: winners.map((winner) => winner.userId), roles: [] },
  }).catch((error: unknown) => {
    logger.warn('Lottery', `Annonce des résultats de la loterie ${lotteryId} impossible:`, error);
  });
}

/** Marque un lot remis, sous condition : `false` quand un autre passage l'a déjà fait. */
async function markWinnerPaid(db: Prisma.TransactionClient, winnerId: string): Promise<boolean> {
  const marked = await db.lotteryWinner.updateMany({ where: { id: winnerId, paidAt: null }, data: { paidAt: new Date(), failure: null } });
  return marked.count > 0;
}

/** Remet un lot rangé en base, dans la transaction qui le marque remis : jamais deux fois. */
async function payInTransaction(winnerId: string, profileId: string, pay: (tx: Prisma.TransactionClient) => Promise<unknown>): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (!(await markWinnerPaid(tx, winnerId))) return;
    await lockRpgProfile(tx, profileId);
    await pay(tx);
  });
}

/** Remet le lot d'un gagnant. Renvoie le motif d'échec, `null` quand le lot est remis. */
async function payWinner(client: Client, winner: WinnerRow): Promise<LotteryPrizeFailure | null> {
  const [prize] = readStoredLotteryPrizes([winner.prize]);
  if (!prize || prize.kind === 'CUSTOM') return null;

  if (prize.kind === 'ROLE') {
    const guild = client.guilds.cache.get(winner.guildId);
    if (!guild) return 'error';
    const member = await guild.members.fetch(winner.userId).catch(() => null);
    if (!member) return 'member_left';
    const role = guild.roles.cache.get(prize.roleId) ?? await guild.roles.fetch(prize.roleId).catch(() => null);
    if (!role || roleBlockerOf(role, await botMember(guild))) return 'role_blocked';
    await member.roles.add(role, 'Loterie : lot gagné');
    await markWinnerPaid(prisma, winner.id);
    return null;
  }

  const profile = await getOrCreateRpgProfile(winner.guildId, winner.userId);
  if (prize.kind === 'COINS') {
    await payInTransaction(winner.id, profile.id, (tx) =>
      tx.rpgProfile.update({ where: { id: profile.id }, data: { balance: { increment: prize.coins } } }));
    return null;
  }

  const item = await prisma.rpgItem.findFirst({
    where: { id: prize.itemId, OR: [{ guildId: null }, { guildId: winner.guildId }] },
    select: { id: true },
  });
  if (!item) return 'item_gone';
  await payInTransaction(winner.id, profile.id, (tx) => addInventoryQuantity(tx, profile.id, prize.itemId, prize.quantity));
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

  await prisma.lotteryWinner.updateMany({
    where: { id: winner.id, paidAt: null },
    data: {
      failure,
      attempts: TERMINAL_FAILURES.has(failure) ? LOTTERY_PAYOUT_MAX_ATTEMPTS : { increment: 1 },
    },
  });
}

/** Reprend les lots restés en attente (rôle refusé, erreur passagère) sur les serveurs où le module tourne. */
async function retryPendingPrizes(client: Client): Promise<void> {
  const pending = await prisma.lotteryWinner.findMany({
    where: {
      paidAt: null,
      prizeKind: { not: 'CUSTOM' },
      attempts: { lt: LOTTERY_PAYOUT_MAX_ATTEMPTS },
      attemptedAt: { lte: new Date(Date.now() - PAYOUT_RETRY_MS) },
    },
    orderBy: { attemptedAt: 'asc' },
    take: PAYOUT_BATCH,
  });
  for (const winner of pending) {
    if (!(await isModuleEnabled(winner.guildId, 'lottery'))) continue;
    await settleWinner(client, winner);
  }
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

/** Tirage des loteries échues, puis reprise des lots en attente. Appelé chaque minute. */
export async function runLotteryCycle(client: Client): Promise<void> {
  const due = await prisma.lottery.findMany({
    where: { status: 'OPEN', endsAt: { lte: new Date() } },
    orderBy: { endsAt: 'asc' },
    take: DRAW_BATCH,
    select: { id: true, guildId: true },
  });
  for (const lottery of due) {
    // Un module éteint garde sa loterie ouverte jusqu'à son retour : tirer sans pouvoir
    // remettre les lots ni annoncer les gagnants ne servirait personne.
    if (!(await isModuleEnabled(lottery.guildId, 'lottery'))) continue;
    await drawLottery(client, lottery.id).catch((error: unknown) => {
      logger.error('Lottery', `Tirage de la loterie ${lottery.id} impossible:`, error);
    });
  }
  await retryPendingPrizes(client);
}

/** Rend un achat à son auteur, dans la transaction qui le marque remboursé. */
async function refundPurchase(purchase: { id: string; guildId: string; userId: string; offer: Prisma.JsonValue }): Promise<boolean> {
  const [offer] = readStoredLotteryOffers([purchase.offer]);
  if (!offer) return false;
  const profile = await getOrCreateRpgProfile(purchase.guildId, purchase.userId);

  return prisma.$transaction(async (tx) => {
    const marked = await tx.lotteryPurchase.updateMany({ where: { id: purchase.id, refundedAt: null }, data: { refundedAt: new Date() } });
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
 * (objet supprimé depuis) reste non remboursé et compté : la page le signale.
 */
export async function cancelLottery(client: Client, lotteryId: string): Promise<{ cancelled: boolean; refunded: number; failed: number }> {
  const cancelled = await prisma.lottery.updateMany({
    where: { id: lotteryId, status: 'OPEN' },
    data: { status: 'CANCELLED', cancelledAt: new Date() },
  });
  if (cancelled.count === 0) return { cancelled: false, refunded: 0, failed: 0 };

  const purchases = await prisma.lotteryPurchase.findMany({
    where: { lotteryId, refundedAt: null },
    select: { id: true, guildId: true, userId: true, offer: true },
  });
  let refunded = 0;
  let failed = 0;
  for (const purchase of purchases) {
    const ok = await refundPurchase(purchase).catch((error: unknown) => {
      logger.error('Lottery', `Remboursement de l'achat ${purchase.id} (loterie ${lotteryId}) impossible:`, error);
      return false;
    });
    if (ok) refunded += 1;
    else failed += 1;
  }

  await refreshLotteryMessage(client, lotteryId);
  logger.info('Lottery', `Loterie ${lotteryId} annulée : ${refunded} achats remboursés, ${failed} en échec.`);
  return { cancelled: true, refunded, failed };
}
