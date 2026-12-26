import { ButtonBuilder, ButtonStyle } from 'discord.js';
import type { ClanBet, ClanBetParticipant, ClanBetSide } from '@prisma/client';
import { actionRows, menuGroup, staffGroup, type MenuEntry } from '../../utils/actionMenu.js';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

export type SideWithParticipants = ClanBetSide & { participants: ClanBetParticipant[] };
/** Un pari ne se lit jamais seul : son argent vit sur ses participants. */
export type FullBet = ClanBet & { sides: SideWithParticipants[] };

/** Participants ayant réellement engagé une mise. Les invités n'ont rien payé. */
export function joinedOf(side: SideWithParticipants): ClanBetParticipant[] {
  return side.participants.filter((entry) => entry.status === 'JOINED');
}

/** Un camp plein n'accepte plus personne ; une capacité nulle ne limite rien. */
export function sideHasRoom(side: SideWithParticipants): boolean {
  if (side.capacity === null) return true;
  return side.participants.filter((entry) => entry.status !== 'DECLINED').length < side.capacity;
}

/** Deux camps occupés au minimum : un pari à camp unique n'a pas d'adversaire. */
export function hasOpposition(bet: FullBet): boolean {
  return bet.sides.filter((side) => joinedOf(side).length > 0).length >= 2;
}

const button = (id: string, label: string, emoji: string | null, style: ButtonStyle = ButtonStyle.Success) => {
  const built = new ButtonBuilder().setCustomId(id).setLabel(label.slice(0, 80)).setStyle(style);
  return emoji ? built.setEmoji(emoji) : built;
};

/** Boutons pour entrer dans le pari, selon sa forme. */
function joinButtons(bet: FullBet, locale: BotLocale): ButtonBuilder[] {
  // Duel nominatif : la place est réservée à la personne défiée, un
  // « Rejoindre » laisserait croire qu'elle est ouverte.
  if (bet.shape === 'DUEL' && bet.access === 'TARGETED') {
    return [
      button(`bet:accept:${bet.id}`, m.y4_clanBet_btn_accept({}, { locale }), '\u2705'),
      button(`bet:decline:${bet.id}`, m.y4_clanBet_btn_decline({}, { locale }), '\u274C', ButtonStyle.Danger),
    ];
  }
  // Duel ouvert : une seule place est à prendre, celle d'en face.
  if (bet.shape === 'DUEL') {
    const free = bet.sides.find(sideHasRoom);
    return [button(`bet:join:${bet.id}:${free?.position ?? 1}`, m.y4_clanBet_btn_challenge({}, { locale }), '\u2694\uFE0F').setDisabled(!free)];
  }
  // Tous les camps d'un pool sont équivalents : le premier siège libre est pris.
  if (bet.shape === 'POOL') {
    return [button(`bet:join:${bet.id}:*`, m.y4_clanBet_btn_join_bet({}, { locale }), '\u{1F3B2}').setDisabled(!bet.sides.some(sideHasRoom))];
  }
  return bet.sides.map((side) =>
    button(`bet:join:${bet.id}:${side.position}`, m.y4_clanBet_btn_join_side({ side: side.label }, { locale }), null).setDisabled(!sideHasRoom(side)));
}

/** Actions d'un pari. Le menu est le même pour tous : le droit est vérifié au clic. */
export function betActionRows(bet: FullBet, locale: BotLocale) {
  const referee = m.action_access_referee({}, { locale });
  const voidItem = { id: `bet:void:${bet.id}`, label: m.y4_clanBet_btn_void({}, { locale }), description: referee, danger: true };

  if (bet.status === 'ACTIVE') {
    return actionRows([], [staffGroup(locale, [
      { id: `bet:resolve:${bet.id}`, label: m.y4_clanBet_btn_resolve({}, { locale }), description: referee },
      voidItem,
    ])]);
  }
  if (bet.status !== 'PENDING') return [];

  // Sur un duel nominatif, l'auteur est seul inscrit : personne à faire sortir,
  // aucun adversaire à opposer.
  const targetedDuel = bet.shape === 'DUEL' && bet.access === 'TARGETED';
  const author: MenuEntry[] = [
    ...(!targetedDuel && hasOpposition(bet) ? [{ id: `bet:start:${bet.id}`, label: m.y4_clanBet_btn_start({}, { locale }) }] : []),
    { id: `bet:cancel:${bet.id}`, label: m.y4_clanBet_btn_cancel({}, { locale }), danger: true },
  ];
  const participant: MenuEntry[] = targetedDuel ? [] : [{ id: `bet:leave:${bet.id}`, label: m.y4_clanBet_btn_leave({}, { locale }) }];

  return actionRows(joinButtons(bet, locale), [
    menuGroup(m.y4_clanBet_menu_author({}, { locale }), author),
    menuGroup(m.action_menu_participant({}, { locale }), participant),
    staffGroup(locale, [voidItem]),
  ]);
}
