/**
 * Nouvelles du marché : message privé aux joueurs concernés, annonces dans le salon réglé.
 *
 * Tout part après la transaction et sans attente : une vente conclue le reste, même si
 * Discord refuse le message.
 */

import { marketSettings } from '@kotbo/shared';
import * as m from '../../lib/paraglide/messages.js';
import { getClient } from '../../utils/client.js';
import prisma from '../../utils/db.js';
import { truncate } from '../../utils/embeds.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import { logger } from '../../utils/logger.js';

/** `name` : nom d'un objet supprimé, qui ne se lit plus en base. */
type NoticeItem = { itemId: string; quantity: number; upgrade?: number | null; name?: string };

type MemberNotice = { guildId: string; item: NoticeItem; userId: string } & (
  | { kind: 'OUTBID' | 'BID_LOST' | 'WON'; amount: number }
  | { kind: 'EXPIRED' }
  | { kind: 'REMOVED'; reason: string | null }
);

export type MarketNotice =
  | MemberNotice
  | { kind: 'LISTED'; listing: NoticeItem & { guildId: string; sellerId: string; price: number; type: 'FIXED_PRICE' | 'AUCTION' } }
  | { kind: 'SOLD'; guildId: string; buyerId: string; sale: NoticeItem & { sellerId: string; price: number; tax: number } };

const DISCORD_MESSAGE_MAX = 2_000;

type Context = { guildId: string; locale: BotLocale; emoji: string; item: string; settings: ReturnType<typeof marketSettings> };

async function readContext(guildId: string, item: NoticeItem): Promise<Context> {
  const client = getClient();
  const [config, row, locale] = await Promise.all([
    prisma.economyConfig.findUnique({ where: { guildId } }),
    prisma.rpgItem.findUnique({ where: { id: item.itemId }, select: { name: true, emoji: true } }),
    resolveGuildLocale(guildId, client.guilds.cache.get(guildId)?.preferredLocale),
  ]);
  const name = row ? `${row.emoji} ${row.name}` : item.name ?? item.itemId;
  return {
    guildId,
    locale,
    emoji: config?.currencyEmoji ?? '',
    item: `**${name}${item.upgrade ? ` +${item.upgrade}` : ''}** ×${item.quantity}`,
    settings: marketSettings(config),
  };
}

async function sendDm({ guildId, locale, settings }: Context, userId: string, text: string): Promise<void> {
  if (!settings.marketDmEnabled) return;
  const profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { marketDmEnabled: true },
  });
  if (!profile?.marketDmEnabled) return;

  const client = getClient();
  const server = client.guilds.cache.get(guildId)?.name ?? guildId;
  const content = truncate(`${text}\n-# ${m.mkt_dm_footer({ server }, { locale })}`, DISCORD_MESSAGE_MAX);
  // Messages privés fermés : rien à signaler, le joueur l'a voulu.
  const user = await client.users.fetch(userId).catch(() => null);
  await user?.send({ content, allowedMentions: { parse: [] } }).catch(() => null);
}

async function announce({ guildId, settings }: Context, content: string): Promise<void> {
  if (!settings.marketAnnounceChannelId) return;
  const channel = await getClient().channels.fetch(settings.marketAnnounceChannelId).catch(() => null);
  if (!channel?.isSendable()) {
    logger.warn('Marketplace', `Salon d'annonces du marché injoignable pour ${guildId}.`);
    return;
  }
  await channel.send({ content, allowedMentions: { parse: [] } });
}

function memberText(notice: MemberNotice, { item, emoji, locale }: Context): string {
  switch (notice.kind) {
    case 'OUTBID': return m.mkt_dm_outbid({ item, amount: notice.amount, emoji }, { locale });
    case 'BID_LOST': return m.mkt_dm_bid_lost({ item, amount: notice.amount, emoji }, { locale });
    case 'WON': return m.mkt_dm_won({ item, amount: notice.amount, emoji }, { locale });
    case 'EXPIRED': return m.mkt_dm_expired({ item }, { locale });
    case 'REMOVED': return notice.reason
      ? m.mkt_dm_removed_reason({ item, reason: notice.reason }, { locale })
      : m.mkt_dm_removed({ item }, { locale });
  }
}

async function deliver(notice: MarketNotice): Promise<void> {
  if (notice.kind === 'LISTED') {
    const { listing } = notice;
    const context = await readContext(listing.guildId, listing);
    if (!context.settings.marketAnnounceListings) return;
    const text = listing.type === 'AUCTION' ? m.mkt_announce_auction : m.mkt_announce_listing;
    await announce(context, text({ item: context.item, price: listing.price, emoji: context.emoji, seller: `<@${listing.sellerId}>` }, { locale: context.locale }));
    return;
  }

  if (notice.kind === 'SOLD') {
    const { sale, buyerId } = notice;
    const context = await readContext(notice.guildId, sale);
    const { item, emoji, locale, settings } = context;
    await sendDm(context, sale.sellerId, m.mkt_dm_sold({ item, amount: sale.price - sale.tax, emoji }, { locale }));
    if (settings.marketBigSalePrice > 0 && sale.price >= settings.marketBigSalePrice) {
      await announce(context, m.mkt_announce_big_sale({ item, price: sale.price, emoji, seller: `<@${sale.sellerId}>`, buyer: `<@${buyerId}>` }, { locale }));
    }
    return;
  }

  const context = await readContext(notice.guildId, notice.item);
  await sendDm(context, notice.userId, memberText(notice, context));
}

export function notifyMarket(notice: MarketNotice): void {
  deliver(notice).catch((error: unknown) => {
    logger.warn('Marketplace', `Notification ${notice.kind} non envoyée :`, error);
  });
}
