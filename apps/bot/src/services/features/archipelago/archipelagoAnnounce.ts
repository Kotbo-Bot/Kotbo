/**
 * Ce que tout le serveur doit savoir d'une mer : kraken aperçu ou repoussé, trésor englouti
 * trouvé, ville qui grandit, assiégée, sauvée ou pillée, moitié explorée, entièrement explorée, ou refermée par le staff. Une mer qui se termine laisse un souvenir en image.
 */

import type { Client, MessageCreateOptions } from 'discord.js';
import * as m from '../../../lib/paraglide/messages.js';
import type { BotLocale } from '../../../utils/i18n.js';
import { logger } from '../../../utils/logger.js';
import { renderSouvenirImage } from './archipelagoChart.js';
import { krakenSlayers, krakens } from './archipelagoEngine.js';
import { archipelagoLeaderboard, getEndedSea, sailorNames } from './archipelagoService.js';
import { getArchipelagoSettings } from './archipelagoSettings.js';
import { sceneOf } from './archipelagoTown.js';

export type SeaNews = 'HALF' | 'DONE' | 'CLOSED' | 'KRAKEN' | 'BEATEN' | 'RIDDLE' | 'TOWN_1' | 'TOWN_2' | 'TOWN_3' | 'RAID' | 'RAID_WON' | 'RAID_LOST';
/** La mer se termine : elle laisse un souvenir. */
const ENDINGS: readonly SeaNews[] = ['DONE', 'CLOSED'];

const TEXTS = { HALF: m.arc_announce_half, DONE: m.arc_announce_done, CLOSED: m.arc_announce_closed, KRAKEN: m.arc_announce_kraken, BEATEN: m.arc_announce_beaten, RIDDLE: m.arc_announce_riddle, TOWN_1: m.arc_announce_town_1, TOWN_2: m.arc_announce_town_2, TOWN_3: m.arc_announce_town_3,
  RAID: m.arc_announce_raid, RAID_WON: m.arc_announce_raid_won, RAID_LOST: m.arc_announce_raid_lost,
} as const;
const SOUVENIR_FILENAME = 'archipel-souvenir.jpg';
const SOUVENIR_RANKS = 5;
const DAY_MS = 86_400_000;

/** `null` sur incident : l'annonce part alors sans image. */
async function drawSouvenir(guildId: string, seaNumber: number, locale: BotLocale): Promise<Buffer | null> {
  try {
    const ended = await getEndedSea(guildId, seaNumber);
    if (!ended) return null;
    const { sea, progress, percent, startedAt, completedAt, dayKey, sailors } = ended;
    const ranking = (await archipelagoLeaderboard(guildId, seaNumber)).slice(0, SOUVENIR_RANKS);
    const slayers = [...new Set(krakenSlayers(sea, progress).values())];
    const names = await sailorNames(guildId, [...ranking.map((entry) => entry.userId), ...slayers]);
    const nameOf = (userId: string) => names.get(userId) || m.arc_unknown_sailor({}, { locale });
    return await renderSouvenirImage({
      sea,
      ...progress,
      krakens: krakens(sea, progress),
      scene: sceneOf(sea, progress, dayKey),
      title: m.arc_sea_title({ name: sea.name }, { locale }),
      facts: [
        m.arc_explored({ percent }, { locale }),
        m.arc_souvenir_days({ count: Math.max(1, Math.ceil((completedAt.getTime() - startedAt.getTime()) / DAY_MS)) }, { locale }),
        m.arc_souvenir_crew({ count: sailors }, { locale }),
        ...slayers.map((userId) => m.arc_souvenir_slayer({ name: nameOf(userId) }, { locale })),
      ],
      rankingTitle: m.arc_souvenir_top({}, { locale }),
      ranking: ranking.map((entry) => ({
        name: nameOf(entry.userId),
        score: m.arc_souvenir_renown({ amount: entry.renown }, { locale }),
      })),
    });
  } catch (error) {
    logger.error('Archipelago', "Souvenir de L'Archipel en échec :", error);
    return null;
  }
}

/** `details` : une ligne de plus sous la nouvelle. */
type News = { guildId: string; seaNumber: number; seaName: string; news: SeaNews; locale: BotLocale; details?: string };

/** Publie la nouvelle dans le salon réglé. Sans salon utilisable, `fallback` la reçoit. */
export async function announceSea(client: Client, { guildId, seaNumber, seaName, news, locale, details }: News, fallback?: (message: MessageCreateOptions) => Promise<unknown>): Promise<void> {
  const { announceChannelId } = await getArchipelagoSettings(guildId);
  if (!announceChannelId && !fallback) return;
  const souvenir = ENDINGS.includes(news) ? await drawSouvenir(guildId, seaNumber, locale) : null;
  const content = [TEXTS[news]({ name: seaName }, { locale }), ...(details ? [details] : [])].join('\n');
  const text: MessageCreateOptions = { content, allowedMentions: { parse: [] } };
  const message = souvenir ? { ...text, files: [{ attachment: souvenir, name: SOUVENIR_FILENAME }] } : text;
  const channel = announceChannelId ? await client.channels.fetch(announceChannelId).catch(() => null) : null;
  if (channel?.isSendable()) {
    // Sans le droit de joindre un fichier, la nouvelle part quand même, sans son image.
    for (const attempt of souvenir ? [message, text] : [text]) {
      if (await channel.send(attempt).catch(() => null)) return;
    }
  }
  await fallback?.(message).catch(() => null);
}
