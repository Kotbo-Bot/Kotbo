/**
 * Ce que tout le serveur doit savoir d'une mer : kraken aperçu ou repoussé, trésor englouti
 * trouvé, ville qui grandit, assiégée, sauvée ou pillée, moitié explorée, entièrement explorée, ou refermée par le staff. Une mer qui se termine laisse un souvenir en image.
 * Chaque nouvelle est une carte illustrée, avec un bouton pour prendre la mer.
 */

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type Client, type MessageActionRowComponentBuilder } from 'discord.js';
import * as m from '../../../lib/paraglide/messages.js';
import { actionCard } from '../../../utils/actionMenu.js';
import type { BotLocale } from '../../../utils/i18n.js';
import { logger } from '../../../utils/logger.js';
import { renderSouvenirImage } from './archipelagoChart.js';
import { explorationPercent, krakenSlayers, krakens } from './archipelagoEngine.js';
import { townOf } from './archipelagoMap.js';
import { renderIslandImage, renderNewsImage, type ImageCard, type NewsSubject } from './archipelagoRender.js';
import { archipelagoLeaderboard, getEndedSea, sailorNames, type SeaMoment } from './archipelagoService.js';
import { getArchipelagoSettings } from './archipelagoSettings.js';
import { NEW_SHIP } from './archipelagoShip.js';
import { sceneOf } from './archipelagoTown.js';

export const ARCHIPELAGO_COLOR = 0x1c9fc9;
/** Le bouton des annonces : il ouvre sa propre partie à qui le presse. */
export const BOARD_ID = 'arc:board';

type Title = (typeof m)['arc_announce_half'];
type Note = (typeof m)['arc_announce_half_note'];
/** `picture` : le dessin de la nouvelle. `VOYAGE` montre la carte de la mer, `TOWN` sa ville. */
const NEWS = {
  HALF: { title: m.arc_announce_half, note: m.arc_announce_half_note, picture: 'VOYAGE' },
  DONE: { title: m.arc_announce_done, note: m.arc_announce_done_note, picture: 'VOYAGE' },
  CLOSED: { title: m.arc_announce_closed, note: m.arc_announce_closed_note, picture: 'VOYAGE' },
  KRAKEN: { title: m.arc_announce_kraken, note: m.arc_announce_kraken_note, picture: 'KRAKEN' },
  BEATEN: { title: m.arc_announce_beaten, note: m.arc_announce_beaten_note, picture: 'BEATEN' },
  RIDDLE: { title: m.arc_announce_riddle, note: m.arc_announce_riddle_note, picture: 'RIDDLE' },
  TOWN_1: { title: m.arc_announce_town_1, note: m.arc_announce_town_1_note, picture: 'TOWN' },
  TOWN_2: { title: m.arc_announce_town_2, note: m.arc_announce_town_2_note, picture: 'TOWN' },
  TOWN_3: { title: m.arc_announce_town_3, note: m.arc_announce_town_3_note, picture: 'TOWN' },
  RAID: { title: m.arc_announce_raid, note: m.arc_announce_raid_note, picture: 'RAID' },
  RAID_WON: { title: m.arc_announce_raid_won, note: null, picture: 'TOWN' },
  RAID_LOST: { title: m.arc_announce_raid_lost, note: m.arc_announce_raid_lost_note, picture: 'TOWN' },
} as const satisfies Record<string, { title: Title; note: Note | null; picture: 'VOYAGE' | 'TOWN' | NewsSubject }>;
export type SeaNews = keyof typeof NEWS;

const SOUVENIR_RANKS = 5;
const DAY_MS = 86_400_000;

/** `details` : une ligne de plus sous la nouvelle. `moment` : la mer à dessiner, inutile pour une mer terminée. */
type News = { guildId: string; seaNumber: number; seaName: string; news: SeaNews; locale: BotLocale; details?: string; moment?: SeaMoment };
type Picture = { attachment: Buffer; name: string };

/** La carte de la mer, son bilan et ses meilleurs explorateurs. */
async function drawVoyage(guildId: string, seaNumber: number, { sea, progress, dayKey }: SeaMoment, facts: readonly string[], locale: BotLocale): Promise<Buffer> {
  const ranking = (await archipelagoLeaderboard(guildId, seaNumber)).slice(0, SOUVENIR_RANKS);
  const slayers = [...new Set(krakenSlayers(sea, progress).values())];
  const names = await sailorNames(guildId, [...ranking.map((entry) => entry.userId), ...slayers]);
  const nameOf = (userId: string) => names.get(userId) || m.arc_unknown_sailor({}, { locale });
  return renderSouvenirImage({
    sea,
    ...progress,
    krakens: krakens(sea, progress),
    scene: sceneOf(sea, progress, dayKey),
    title: m.arc_sea_title({ name: sea.name }, { locale }),
    facts: [
      m.arc_explored({ percent: explorationPercent(sea, progress) }, { locale }),
      ...facts,
      ...slayers.map((userId) => m.arc_souvenir_slayer({ name: nameOf(userId) }, { locale })),
    ],
    rankingTitle: m.arc_souvenir_top({}, { locale }),
    ranking: ranking.map((entry) => ({
      name: nameOf(entry.userId),
      score: m.arc_souvenir_renown({ amount: entry.renown }, { locale }),
    })),
  });
}

/** `null` si la mer n'est pas terminée. */
async function drawSouvenir(guildId: string, seaNumber: number, locale: BotLocale): Promise<Buffer | null> {
  const ended = await getEndedSea(guildId, seaNumber);
  if (!ended) return null;
  const days = Math.max(1, Math.ceil((ended.completedAt.getTime() - ended.startedAt.getTime()) / DAY_MS));
  return drawVoyage(guildId, seaNumber, ended, [
    m.arc_souvenir_days({ count: days }, { locale }),
    m.arc_souvenir_crew({ count: ended.sailors }, { locale }),
  ], locale);
}

async function drawPicture({ guildId, seaNumber, news, locale, moment }: News): Promise<Picture | null> {
  const { picture } = NEWS[news];
  if (picture === 'VOYAGE') {
    const image = await (news === 'HALF' ? moment && drawVoyage(guildId, seaNumber, moment, [], locale) : drawSouvenir(guildId, seaNumber, locale));
    return image ? { attachment: image, name: 'archipel-souvenir.jpg' } : null;
  }
  if (!moment) return null;
  const { sea, progress, dayKey } = moment;
  const percent = explorationPercent(sea, progress);
  const card: ImageCard = { title: m.arc_sea_title({ name: sea.name }, { locale }), subtitle: m.arc_explored({ percent }, { locale }), progress: percent / 100 };
  const image = await (picture === 'TOWN'
    ? renderIslandImage({ sea, scene: sceneOf(sea, progress, dayKey), island: townOf(sea), ship: NEW_SHIP, lit: false, actions: [], card })
    : renderNewsImage({ theme: sea.theme, subject: picture, card }));
  return image ? { attachment: image, name: 'archipel-nouvelle.png' } : null;
}

/** La carte publiée. Sans image, le reste se lit quand même. */
export function newsCard({ seaName, news, locale, details }: Pick<News, 'seaName' | 'news' | 'locale' | 'details'>, picture: Picture | null) {
  const { title, note } = NEWS[news];
  const board = new ButtonBuilder().setCustomId(BOARD_ID).setLabel(m.arc_announce_board({}, { locale })).setStyle(ButtonStyle.Primary);
  return {
    ...actionCard({
      color: ARCHIPELAGO_COLOR,
      title: title({ name: seaName }, { locale }),
      body: [note?.({}, { locale }) ?? '', details ?? ''],
      ...(picture ? { imageUrl: `attachment://${picture.name}` } : {}),
      meta: [],
      rows: [new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(board)],
    }),
    files: picture ? [picture] : [],
  };
}

/** Publie la nouvelle dans le salon réglé. Sans salon utilisable, `fallback` la reçoit. */
export async function announceSea(client: Client, news: News, fallback?: (message: ReturnType<typeof newsCard>) => Promise<unknown>): Promise<void> {
  const { announceChannelId } = await getArchipelagoSettings(news.guildId);
  if (!announceChannelId && !fallback) return;
  const picture = await drawPicture(news).catch((error) => {
    logger.error('Archipelago', "Image d'annonce de L'Archipel en échec :", error);
    return null;
  });
  const channel = announceChannelId ? await client.channels.fetch(announceChannelId).catch(() => null) : null;
  if (channel?.isSendable()) {
    // Sans le droit de joindre un fichier, la nouvelle part quand même, sans son image.
    for (const attempt of picture ? [picture, null] : [null]) {
      if (await channel.send(newsCard(news, attempt)).catch(() => null)) return;
    }
  }
  await fallback?.(newsCard(news, picture)).catch(() => null);
}
