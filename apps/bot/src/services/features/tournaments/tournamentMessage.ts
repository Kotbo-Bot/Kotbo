/**
 * Message Discord d'un tournoi du module Tournois : inscriptions ouvertes avec leurs
 * boutons, puis suivi (phase en cours, matchs à jouer, podium) une fois lancé. Un
 * bouton lien mène toujours à la page publique du tableau.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { TOURNAMENT_MAX_ENTRANTS, swissRoundCount, tournamentMatchesToPlay, tournamentPlacesLeft, type TournamentBoard, type TournamentMatch, type TournamentPhase } from '@kotbo/shared';
import { COLORS } from '../../../utils/embeds.js';
import type { BotLocale } from '../../../utils/i18n.js';
import * as m from '../../../lib/paraglide/messages.js';

export const TOURNEY_PREFIX = 'tourney:';
export const JOIN_ACTION = 'join';
export const LEAVE_ACTION = 'leave';
/** Saisie d'un résultat par le staff, traitée par `tournamentReport.ts`. */
export const REPORT_ACTION = 'report';
/** Ouverture de pronostics (module Paris) par le staff, traitée par `tournamentReport.ts`. */
export const BETS_ACTION = 'bets';
/** Match et adversaire de qui clique, en réponse privée. */
export const MY_MATCH_ACTION = 'mymatch';
/** Voix d'un membre dans un tournoi de votes. */
export const VOTE_ACTION = 'vote';

export const BOARD_IMAGE_NAME = 'tableau.png';

/** Noms listés dans le message ; au-delà, un compte. Un champ d'embed tient 1024 caractères. */
const LISTED_ENTRANTS = 30;
/** Matchs à jouer listés ; au-delà, un compte. */
const LISTED_MATCHES = 10;
const LISTED_WAITERS = 15;
const FIELD_MAX = 1024;
const PODIUM_SIZE = 3;

export type MessageTournament = {
  id: string;
  title: string;
  description: string;
  status: string;
  maxEntrants: number;
  requiredRoleIds: string[];
  voteMinutes: number;
};
export type MessageEntrant = { id: string; userId: string | null; name: string };

const actionId = (action: string, tournamentId: string) => `${TOURNEY_PREFIX}${action}:${tournamentId}`;

/** Un membre s'affiche par sa mention (sans notification : le message n'en autorise aucune). */
const entrantLabel = (entrant: MessageEntrant) => (entrant.userId ? `<@${entrant.userId}>` : entrant.name);

const phaseName = (phases: TournamentPhase[], index: number, locale: BotLocale) =>
  phases[index].name || m.tourney_phase_default_name({ number: index + 1 }, { locale });

/** D'où viennent les joueurs : rien pour tous les inscrits, sinon la tranche jouée. */
function sourceLabel(phases: TournamentPhase[], phase: TournamentPhase, locale: BotLocale): string {
  const { phase: from, first, last } = phase.source;
  if (from !== null) return ` ${m.tourney_phase_from({ first, last, phase: phaseName(phases, from, locale) }, { locale })}`;
  return first === 1 && last >= TOURNAMENT_MAX_ENTRANTS ? '' : ` ${m.tourney_phase_from_entrants({ first, last }, { locale })}`;
}

function phaseLabel(phases: TournamentPhase[], index: number, entrantCount: number, locale: BotLocale): string {
  const phase = phases[index];
  const kind = (() => {
    switch (phase.kind) {
      case 'SINGLE': return m.tourney_phase_single({}, { locale });
      case 'DOUBLE': return m.tourney_phase_double({}, { locale });
      case 'GROUPS': return m.tourney_phase_groups({ count: phase.groupCount }, { locale }) + (phase.legs === 2 ? ` ${m.tourney_phase_legs({}, { locale })}` : '');
      case 'SWISS': return m.tourney_phase_swiss({ count: swissRoundCount(phase.rounds, entrantCount) }, { locale });
      case 'POINTS': return m.tourney_phase_points({ count: phase.games }, { locale });
      case 'HEATS': return m.tourney_phase_heats({ size: phase.lobbySize, keep: phase.keep }, { locale });
    }
  })();
  return `**${phaseName(phases, index, locale)}** : ${kind}${sourceLabel(phases, phase, locale)}`;
}

/** Les `max` premiers éléments, un compte pour le reste, le tout tenu dans un champ d'embed. */
function cappedList(lines: string[], max: number, separator: string, locale: BotLocale): string {
  const shown = lines.slice(0, max).join(separator);
  const rest = lines.length - max;
  const text = rest > 0 ? `${shown}${separator}${m.tourney_embed_more({ count: rest }, { locale })}` : shown;
  return text.length > FIELD_MAX ? `${text.slice(0, FIELD_MAX - 1)}…` : text;
}

function entrantList(entrants: MessageEntrant[], locale: BotLocale): string {
  if (!entrants.length) return m.tourney_embed_no_entrant({}, { locale });
  return cappedList(entrants.map(entrantLabel), LISTED_ENTRANTS, ', ', locale);
}

/** Duel : « A contre B » ; manche à points : les joueurs du salon. */
export function matchPlayers(match: TournamentMatch, labelOf: (id: string, name: string) => string, locale: BotLocale): string {
  const players = match.slots.map((slot) => (slot ? labelOf(slot.id, slot.name) : ''));
  return match.kind === 'duel' ? m.tourney_embed_versus({ a: players[0], b: players[1] }, { locale }) : players.join(', ');
}

const matchLine = (match: TournamentMatch, labelOf: (id: string, name: string) => string, locale: BotLocale) =>
  m.tourney_embed_match({ number: match.number, players: matchPlayers(match, labelOf, locale) }, { locale });

/** Durée d'un vote, dans l'unité la plus lisible. */
function voteDuration(minutes: number, locale: BotLocale): string {
  return minutes >= 60 ? m.tourney_vote_hours({ count: minutes / 60 }, { locale }) : m.tourney_vote_minutes({ count: minutes }, { locale });
}

function statusLine(tournament: MessageTournament, phases: TournamentPhase[], board: TournamentBoard, locale: BotLocale): string {
  if (tournament.status === 'REGISTRATION') return m.tourney_status_registration({}, { locale });
  if (tournament.status === 'FINISHED') return m.tourney_status_finished({}, { locale });
  if (tournament.status === 'CANCELLED') return m.tourney_status_cancelled({}, { locale });
  const current = board.phases.find((phase) => !phase.complete) ?? board.phases[board.phases.length - 1];
  const name = current ? phaseName(phases, current.index, locale) : '';
  return m.tourney_status_running({ phase: name }, { locale });
}

/** Mention du membre derrière une place du tableau, ou son nom pour une place libre. */
export function boardLabeler(entrants: MessageEntrant[]) {
  const byId = new Map(entrants.map((e) => [e.id, e]));
  return (id: string, name: string) => entrantLabel(byId.get(id) ?? { id, userId: null, name });
}

function podium(board: TournamentBoard, labelOf: (id: string, name: string) => string): string {
  return board.standings
    .filter((row) => row.placement !== null && row.placement <= PODIUM_SIZE)
    .map((row) => `${row.placement}. ${labelOf(row.entrant.id, row.entrant.name)}`)
    .join('\n');
}

export function buildTournamentMessage(
  tournament: MessageTournament,
  phases: TournamentPhase[],
  entrants: MessageEntrant[],
  board: TournamentBoard,
  locale: BotLocale,
  /** Page publique du tableau. */
  publicUrl: string,
  {
    betsAvailable = false,
    waiters = [],
    hasImage = false,
  }: {
    /** Le module Paris tourne : le staff peut ouvrir des pronostics sur les matchs. */
    betsAvailable?: boolean;
    /** Liste d'attente, dans l'ordre. */
    waiters?: Array<{ userId: string }>;
    /** L'image du tableau est jointe sous `BOARD_IMAGE_NAME`. */
    hasImage?: boolean;
  } = {},
) {
  const color = tournament.status === 'CANCELLED' ? COLORS.dark : tournament.status === 'FINISHED' ? COLORS.success : COLORS.primary;
  const count = tournament.maxEntrants > 0 ? `${entrants.length} / ${tournament.maxEntrants}` : String(entrants.length);
  const embed = new EmbedBuilder()
    .setTitle(tournament.title)
    .setColor(color)
    .addFields(
      { name: m.tourney_embed_status({}, { locale }), value: statusLine(tournament, phases, board, locale) },
      { name: m.tourney_embed_format({}, { locale }), value: phases.map((_, i) => phaseLabel(phases, i, entrants.length, locale)).join('\n') },
      { name: m.tourney_embed_entrants({ count }, { locale }), value: entrantList(entrants, locale) },
    );
  if (tournament.description) embed.setDescription(tournament.description);
  if (tournament.voteMinutes > 0) {
    embed.addFields({ name: m.tourney_embed_votes({}, { locale }), value: m.tourney_embed_votes_value({ duration: voteDuration(tournament.voteMinutes, locale) }, { locale }) });
  }
  if (tournament.status === 'REGISTRATION' && waiters.length) {
    embed.addFields({ name: m.tourney_embed_waiters({ count: waiters.length }, { locale }), value: cappedList(waiters.map((waiter) => `<@${waiter.userId}>`), LISTED_WAITERS, ', ', locale) });
  }
  if (hasImage) embed.setImage(`attachment://${BOARD_IMAGE_NAME}`);
  if (tournament.requiredRoleIds.length && tournament.status === 'REGISTRATION') {
    embed.addFields({ name: m.tourney_embed_roles({}, { locale }), value: tournament.requiredRoleIds.map((id) => `<@&${id}>`).join(' '), inline: true });
  }
  const labelOf = boardLabeler(entrants);
  const toPlay = tournament.status === 'RUNNING' ? tournamentMatchesToPlay(board) : [];
  if (toPlay.length) {
    const lines = toPlay.map((match) => matchLine(match, labelOf, locale));
    embed.addFields({ name: m.tourney_embed_to_play({}, { locale }), value: cappedList(lines, LISTED_MATCHES, '\n', locale) });
  }
  const top = tournament.status === 'FINISHED' ? podium(board, labelOf) : '';
  if (top) embed.addFields({ name: m.tourney_embed_podium({}, { locale }), value: top });

  const row = new ActionRowBuilder<ButtonBuilder>();
  if (tournament.status === 'REGISTRATION') {
    const full = tournamentPlacesLeft(tournament.maxEntrants, entrants.length) === 0;
    row.addComponents(
      new ButtonBuilder().setCustomId(actionId(JOIN_ACTION, tournament.id)).setLabel(full ? m.tourney_button_wait({}, { locale }) : m.tourney_button_join({}, { locale })).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(actionId(LEAVE_ACTION, tournament.id)).setLabel(m.tourney_button_leave({}, { locale })).setStyle(ButtonStyle.Secondary),
    );
  }
  if (tournament.status === 'RUNNING') {
    // Sans aucun membre inscrit (films, équipes…), personne n'a de match à chercher.
    if (entrants.some((entrant) => entrant.userId)) {
      row.addComponents(new ButtonBuilder().setCustomId(actionId(MY_MATCH_ACTION, tournament.id)).setLabel(m.tourney_button_mymatch({}, { locale })).setStyle(ButtonStyle.Primary));
    }
    // Visible de tous, mais seul le staff passe : le clic vérifie le droit de gérer le serveur.
    row.addComponents(new ButtonBuilder().setCustomId(actionId(REPORT_ACTION, tournament.id)).setLabel(m.tourney_button_report({}, { locale })).setStyle(ButtonStyle.Secondary));
    if (betsAvailable) {
      row.addComponents(new ButtonBuilder().setCustomId(actionId(BETS_ACTION, tournament.id)).setLabel(m.tourney_button_bets({}, { locale })).setStyle(ButtonStyle.Secondary));
    }
  }
  row.addComponents(new ButtonBuilder().setURL(publicUrl).setLabel(m.tourney_button_bracket({}, { locale })).setStyle(ButtonStyle.Link));
  return { embeds: [embed], components: [row] };
}
