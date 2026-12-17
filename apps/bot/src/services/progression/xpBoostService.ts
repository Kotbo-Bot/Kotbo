/**
 * Périodes d'XP boostée : multiplicateur en cours pour le calcul des gains,
 * création et arrêt depuis le dashboard, annonces de début et de fin.
 */
import type { Client } from 'discord.js';
import { memberXpBoostMultiplier, xpBoostStatus, type XpBoostInput, type XpBoostPeriod } from '@kotbo/shared';
import prisma from '../../utils/db.js';
import { cache } from '../../utils/cache.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { fetchGuildChannel } from '../../utils/panelMessage.js';

const cacheKey = (guildId: string) => `guild:${guildId}:xp_boosts`;

type CachedBoost = { multiplier: number; startsAt: string; endsAt: string; userId: string | null };

/**
 * Boosts en cours ou à venir, du serveur et personnels, en cache : chaque
 * message d'un membre le consulte. Les boosts personnels sont ceux des
 * anniversaires du jour, quelques lignes au plus.
 */
export async function getPendingXpBoosts(guildId: string, now = new Date()): Promise<XpBoostPeriod[]> {
  const cached = await cache.get<CachedBoost[]>(cacheKey(guildId));
  const rows = cached ?? (await prisma.xpBoost.findMany({
    where: { guildId, endsAt: { gt: now } },
    select: { multiplier: true, startsAt: true, endsAt: true, userId: true },
  })).map((row) => ({ multiplier: row.multiplier, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(), userId: row.userId }));
  if (!cached) await cache.set(cacheKey(guildId), rows, 60);
  // Le cache passe par du JSON : les dates reviennent en texte.
  return rows.map((row) => ({ multiplier: row.multiplier, startsAt: new Date(row.startsAt), endsAt: new Date(row.endsAt), userId: row.userId }));
}

/** Multiplicateur du boost qui s'applique au membre, 1 sans boost. */
export async function getMemberXpBoostMultiplier(guildId: string, userId: string, now = new Date()): Promise<number> {
  return memberXpBoostMultiplier(await getPendingXpBoosts(guildId, now), userId, now);
}

/** Boost en cours le plus fort pour ce membre, du serveur ou le sien, pour l'afficher (`/rank`). */
export async function getActiveXpBoost(guildId: string, userId: string, now = new Date()): Promise<XpBoostPeriod | null> {
  const active = (await getPendingXpBoosts(guildId, now))
    .filter((boost) => (!boost.userId || boost.userId === userId) && xpBoostStatus(boost, now) === 'active');
  return active.reduce<XpBoostPeriod | null>((best, boost) => (!best || boost.multiplier > best.multiplier ? boost : best), null);
}

/** Boosts du serveur à venir, en cours et terminés depuis moins de 30 jours (sans les boosts personnels). */
export async function listXpBoosts(guildId: string, now = new Date()) {
  return prisma.xpBoost.findMany({
    where: { guildId, userId: null, endsAt: { gt: new Date(now.getTime() - 30 * 86_400_000) } },
    orderBy: { startsAt: 'desc' },
    take: 50,
  });
}

export async function createXpBoost(guildId: string, input: XpBoostInput & { userId?: string | null }, createdById: string) {
  const boost = await prisma.xpBoost.create({ data: { guildId, ...input, createdById } });
  await cache.delete(cacheKey(guildId));
  return boost;
}

/**
 * Un boost en cours s'arrête (sa fin passe à maintenant, le balayage annonce
 * la fin) ; un boost à venir ou terminé est supprimé. `false` : introuvable.
 */
export async function stopOrDeleteXpBoost(guildId: string, boostId: string, now = new Date()): Promise<boolean> {
  const boost = await prisma.xpBoost.findFirst({ where: { id: boostId, guildId, userId: null } });
  if (!boost) return false;
  if (xpBoostStatus(boost, now) === 'active') {
    await prisma.xpBoost.update({ where: { id: boostId }, data: { endsAt: now } });
  } else {
    await prisma.xpBoost.delete({ where: { id: boostId } });
  }
  await cache.delete(cacheKey(guildId));
  return true;
}

function formatMultiplier(value: number, locale: BotLocale): string {
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 2 }).format(value);
}

/** Ligne affichée sous la carte de `/rank` pendant un boost. */
export function xpBoostRankLine(boost: XpBoostPeriod, locale: BotLocale): string {
  const values = {
    multiplier: formatMultiplier(boost.multiplier, locale),
    end: `<t:${Math.floor(boost.endsAt.getTime() / 1000)}:R>`,
  };
  return boost.userId ? m.lvl_boost_rank_line_birthday(values, { locale }) : m.lvl_boost_rank_line(values, { locale });
}

async function announce(client: Client, boost: { guildId: string; announceChannelId: string | null }, content: string): Promise<void> {
  if (!boost.announceChannelId) return;
  const channel = await fetchGuildChannel(client, boost.guildId, boost.announceChannelId);
  if (!channel?.isSendable()) {
    logger.warn('XpBoost', `Salon d'annonce ${boost.announceChannelId} indisponible sur ${boost.guildId}`);
    return;
  }
  await channel.send({ content, allowedMentions: { parse: [] } }).catch((err: unknown) => {
    logger.warn('XpBoost', `Annonce de boost refusée dans ${boost.announceChannelId} :`, err);
  });
}

/**
 * Annonce les débuts et les fins de boost. Appelé chaque minute par chaque
 * shard, pour les seuls serveurs qu'il voit. Chaque annonce est réservée par
 * une écriture conditionnelle avant l'envoi : elle ne part qu'une fois.
 * Un boost terminé avant que son début ait été annoncé (bot arrêté) se clôt
 * sans annonce de fin.
 */
export async function announceXpBoosts(client: Client, now = new Date()): Promise<void> {
  const guildIds = [...client.guilds.cache.keys()];
  if (guildIds.length === 0) return;

  const [starting, ending] = await Promise.all([
    prisma.xpBoost.findMany({ where: { guildId: { in: guildIds }, startAnnouncedAt: null, startsAt: { lte: now }, endsAt: { gt: now } } }),
    prisma.xpBoost.findMany({ where: { guildId: { in: guildIds }, endAnnouncedAt: null, endsAt: { lte: now } } }),
  ]);

  for (const boost of starting) {
    const { count } = await prisma.xpBoost.updateMany({ where: { id: boost.id, startAnnouncedAt: null }, data: { startAnnouncedAt: now } });
    if (!count || !(await isModuleEnabled(boost.guildId, 'leveling'))) continue;
    const locale = await resolveGuildLocale(boost.guildId);
    const lines = [
      `### ${boost.label ?? m.lvl_boost_title({}, { locale })}`,
      m.lvl_boost_start({ multiplier: formatMultiplier(boost.multiplier, locale), end: `<t:${Math.floor(boost.endsAt.getTime() / 1000)}:f>` }, { locale }),
    ];
    await announce(client, boost, lines.join('\n'));
  }

  for (const boost of ending) {
    const { count } = await prisma.xpBoost.updateMany({ where: { id: boost.id, endAnnouncedAt: null }, data: { endAnnouncedAt: now } });
    if (!count || !boost.startAnnouncedAt || !(await isModuleEnabled(boost.guildId, 'leveling'))) continue;
    const locale = await resolveGuildLocale(boost.guildId);
    await announce(client, boost, m.lvl_boost_end({ multiplier: formatMultiplier(boost.multiplier, locale) }, { locale }));
  }

  if (starting.length || ending.length) {
    await Promise.all([...new Set([...starting, ...ending].map((boost) => boost.guildId))].map((guildId) => cache.delete(cacheKey(guildId))));
  }
}
