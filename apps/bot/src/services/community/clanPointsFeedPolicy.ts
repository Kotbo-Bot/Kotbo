/**
 * Mise en forme du relais Discord des gains de points de clan.
 *
 * Même contenu que le flux « derniers scores » des pages publiques : qui, combien,
 * d'où, pour quel clan. Les membres sont cités par mention, que l'envoi neutralise :
 * le nom s'affiche sans notifier personne.
 *
 * Tout part dans le texte du message et non dans un embed : Discord ne résout une mention
 * d'embed que si le lecteur a déjà le membre en mémoire, et affiche sinon `<@id>` brut.
 */

import { escapeMarkdown } from 'discord.js';
import * as m from '../../lib/paraglide/messages.js';
import type { BotLocale } from '../../utils/i18n.js';

export const CLAN_WIDE_USER_ID = 'system_manual_points';

/** Limite du texte d'un message Discord. */
export const MESSAGE_CONTENT_LIMIT = 2000;

export type ClanPointsFeedEvent = {
  clanId: string;
  userId: string;
  amount: number;
  source: string;
  credit: number | null;
};

const SOURCE_LABELS: Record<string, (locale: BotLocale) => string> = {
  XP: (locale) => m.x3_clanfeed_src_xp({}, { locale }),
  ADMIN: (locale) => m.x3_clanfeed_src_admin({}, { locale }),
  BOOST: (locale) => m.x3_clanfeed_src_boost({}, { locale }),
  DAILY_ALGO: (locale) => m.x3_clanfeed_src_daily_algo({}, { locale }),
  BET: (locale) => m.x3_clanfeed_src_bet({}, { locale }),
  BET_TOP1: (locale) => m.x3_clanfeed_src_bet_top1({}, { locale }),
  BET_TOP2: (locale) => m.x3_clanfeed_src_bet_top2({}, { locale }),
  BET_TOP3: (locale) => m.x3_clanfeed_src_bet_top3({}, { locale }),
  DEBT: (locale) => m.x3_clanfeed_src_debt({}, { locale }),
  QUESTION: (locale) => m.x3_clanfeed_src_question({}, { locale }),
  DROP: (locale) => m.x3_clanfeed_src_drop({}, { locale }),
  RPG: (locale) => m.x3_clanfeed_src_rpg({}, { locale }),
  RPG_BOSS: (locale) => m.x3_clanfeed_src_rpg_boss({}, { locale }),
  RPG_MOB: (locale) => m.x3_clanfeed_src_rpg_mob({}, { locale }),
  RPG_ITEM: (locale) => m.x3_clanfeed_src_rpg_item({}, { locale }),
  RPG_RAID: (locale) => m.x3_clanfeed_src_rpg_raid({}, { locale }),
  RPG_QUEST: (locale) => m.x3_clanfeed_src_rpg_quest({}, { locale }),
  RPG_FIRST_KILL: (locale) => m.x3_clanfeed_src_rpg_first_kill({}, { locale }),
  RPG_FISHBOOK: (locale) => m.x3_clanfeed_src_rpg_fishbook({}, { locale }),
  RPG_TOWER: (locale) => m.x3_clanfeed_src_rpg_tower({}, { locale }),
  RPG_TOWER_CLAN: (locale) => m.x3_clanfeed_src_rpg_tower_clan({}, { locale }),
};

export function feedSourceLabel(source: string, locale: BotLocale = 'fr'): string {
  return SOURCE_LABELS[source]?.(locale) ?? source;
}

function numLocale(locale: BotLocale): string {
  return locale === 'fr' ? 'fr-FR' : 'en-US';
}

function signed(amount: number, locale: BotLocale = 'fr'): string {
  const formatted = Math.abs(amount).toLocaleString(numLocale(locale));
  return amount < 0 ? `-${formatted}` : `+${formatted}`;
}

/** Nom de clan affichable : sa mise en forme Discord est neutralisée et sa longueur bornée. */
function clanLabel(name: string, max = 100): string {
  const trimmed = name.length > max ? `${name.slice(0, max - 1)}…` : name;
  return escapeMarkdown(trimmed);
}

export function formatFeedLine(event: ClanPointsFeedEvent, clanName: string | null, locale: BotLocale = 'fr'): string {
  const who = event.userId === CLAN_WIDE_USER_ID ? m.x3_clanfeed_whole_clan({}, { locale }) : `<@${event.userId}>`;
  const clan = clanName ? `**${clanLabel(clanName)}**` : m.x3_clanfeed_deleted_clan_lower({}, { locale });
  const credit = event.credit && event.credit > 0
    ? ` ${m.x3_clanfeed_credit_part({ amount: event.credit.toLocaleString(numLocale(locale)) }, { locale })}`
    : '';
  // Une mise entièrement à crédit est journalisée à zéro : seule sa part à crédit a un sens.
  const amount = event.amount === 0 && credit ? '±0' : signed(event.amount, locale);

  return `\`${amount}\`${credit} · ${who} · ${clan} · ${feedSourceLabel(event.source, locale)}`;
}

/**
 * Regroupe les lignes en messages sous la limite Discord.
 *
 * Une ligne n'est jamais coupée : elle passe entière au message suivant.
 */
export function chunkFeedLines(lines: string[], limit = MESSAGE_CONTENT_LIMIT): string[] {
  const chunks: string[] = [];
  let current = '';

  for (const line of lines) {
    const safe = line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
    if (current && current.length + 1 + safe.length > limit) {
      chunks.push(current);
      current = safe;
    } else {
      current = current ? `${current}\n${safe}` : safe;
    }
  }
  if (current) chunks.push(current);

  return chunks;
}

/** Au-delà, la rafale est résumée par clan plutôt que détaillée ligne à ligne. */
export const DETAILED_FEED_MAX_EVENTS = 10;

/** Place minimale laissée à chaque clan, pour qu'il affiche au moins une origine. */
const MIN_CLAN_BUDGET = 120;

/**
 * Résume une rafale en un seul message : un bloc par clan, avec son total puis chaque
 * origine, ses membres et ce qu'ils ont gagné.
 *
 * Les membres qui ne rentrent plus sont comptés en fin de bloc, les clans en fin de
 * message, plutôt que de déborder sur un second message.
 */
export function summarizeFeed(
  events: ClanPointsFeedEvent[],
  clanNames: Map<string, string>,
  dropped = 0,
  limit = MESSAGE_CONTENT_LIMIT,
  locale: BotLocale = 'fr',
): string {
  type SourceGroup = { total: number; members: Map<string, number> };
  const byClan = new Map<string, { total: number; sources: Map<string, SourceGroup> }>();

  for (const event of events) {
    const clan = byClan.get(event.clanId) ?? { total: 0, sources: new Map<string, SourceGroup>() };
    byClan.set(event.clanId, clan);
    clan.total += event.amount;

    const group = clan.sources.get(event.source) ?? { total: 0, members: new Map<string, number>() };
    clan.sources.set(event.source, group);
    group.total += event.amount;
    group.members.set(event.userId, (group.members.get(event.userId) ?? 0) + event.amount);
  }

  const total = events.length + dropped;
  const header = m.x3_clanfeed_summary_header({ total: total.toLocaleString(numLocale(locale)) }, { locale })
    + (dropped > 0 ? ` ${m.x3_clanfeed_summary_undetailed({ count: dropped.toLocaleString(numLocale(locale)) }, { locale })}` : '');
  const clans = [...byClan.entries()].sort(([, a], [, b]) => b.total - a.total);

  const titles = new Map(clans.map(([clanId, clan]) => [
    clanId,
    `**${clanNames.has(clanId) ? clanLabel(clanNames.get(clanId)!, 80) : m.x3_clanfeed_deleted_clan({}, { locale })} · ${signed(clan.total, locale)}**`,
  ]));
  const titlesLength = [...titles.values()].reduce((sum, title) => sum + title.length + 3, 0);
  // Marge pour la ligne « … et N autres clans » quand tout ne rentre pas.
  const available = limit - header.length - titlesLength - 40;
  const budget = Math.max(MIN_CLAN_BUDGET, Math.floor(available / Math.max(1, clans.length)));

  const blocks = clans.map(([clanId, clan]) => {
    const segments: Segment[] = [];
    const sources = [...clan.sources.entries()].sort(([, a], [, b]) => b.total - a.total);

    for (const [source, group] of sources) {
      segments.push({ text: `${feedSourceLabel(source, locale)} · \`${signed(group.total, locale)}\``, member: false });
      [...group.members.entries()]
        .sort(([, a], [, b]) => b - a)
        .forEach(([userId, amount], index) => {
          const who = userId === CLAN_WIDE_USER_ID ? m.x3_clanfeed_whole_clan({}, { locale }) : `<@${userId}>`;
          segments.push({ text: `${who} \`${signed(amount, locale)}\``, member: true, sameLine: index > 0 });
        });
    }

    return `${titles.get(clanId)!}\n${fitClanBlock(segments, budget, locale)}`;
  });

  let message = header;
  let shown = 0;
  for (const block of blocks) {
    const hiddenAfter = blocks.length - shown - 1;
    const tail = hiddenAfter > 0 ? `\n\n${m.x3_clanfeed_more_clans({ count: hiddenAfter }, { locale })}` : '';
    if (`${message}\n\n${block}${tail}`.length > limit) break;
    message = `${message}\n\n${block}`;
    shown += 1;
  }
  if (shown < blocks.length) message += `\n\n${m.x3_clanfeed_more_clans({ count: blocks.length - shown }, { locale })}`;

  return message;
}

export type Segment = { text: string; member: boolean; sameLine?: boolean };

/**
 * Assemble le bloc d'un clan en s'arrêtant avant la limite.
 *
 * La coupe tombe toujours entre deux segments, jamais au milieu : une mention tronquée
 * s'affiche en texte brut dans Discord. Seuls les membres écartés sont comptés.
 */
export function fitClanBlock(segments: Segment[], limit: number, locale: BotLocale = 'fr'): string {
  const suffix = (hidden: number) => (hidden > 0 ? `\n${m.x3_clanfeed_more_members({ count: hidden }, { locale })}` : '');
  const totalMembers = segments.filter((segment) => segment.member).length;

  let value = '';
  let shownMembers = 0;
  for (const segment of segments) {
    const next = value ? `${value}${segment.sameLine ? ' · ' : '\n'}${segment.text}` : segment.text;
    const hiddenAfter = totalMembers - shownMembers - (segment.member ? 1 : 0);
    if (next.length + suffix(hiddenAfter).length > limit) break;
    value = next;
    if (segment.member) shownMembers += 1;
  }

  return `${value}${suffix(totalMembers - shownMembers)}`;
}
