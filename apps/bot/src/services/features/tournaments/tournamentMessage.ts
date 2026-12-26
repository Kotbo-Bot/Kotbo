/**
 * Message Discord d'un tournoi du module Tournois : inscriptions ouvertes avec leurs
 * boutons, puis suivi (phase en cours, matchs à jouer, podium) une fois lancé. Un
 * bouton lien mène toujours à la page publique du tableau.
 */
import { ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { TOURNAMENT_MAX_ENTRANTS, swissRoundCount, tournamentAgenda, tournamentPlacesLeft, type TournamentBoard, type TournamentMatch, type TournamentPhase } from '@kotbo/shared';
import { actionMessage, actionRows, menuGroup, staffGroup, type MenuGroup } from '../../../utils/actionMenu.js';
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
/** Équipes, traitées par `tournamentTeams.ts` : en créer une, en rejoindre une, voir la sienne. */
export const TEAM_NEW_ACTION = 'teamnew';
export const TEAM_JOIN_ACTION = 'teamjoin';
export const TEAM_MINE_ACTION = 'teammine';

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
  teamSize: number;
};
export type MessageEntrant = { id: string; userId: string | null; name: string; withdrawnAt?: Date | null; members?: unknown[] };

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

/** « Les Loups (2/3) » pour une équipe, avec sa mention de forfait le cas échéant. */
function listedEntrant(entrant: MessageEntrant, teamSize: number, locale: BotLocale): string {
  const label = teamSize > 1 ? `${entrant.name} (${entrant.members?.length ?? 0}/${teamSize})` : entrantLabel(entrant);
  return entrant.withdrawnAt ? m.tourney_embed_withdrawn({ name: label }, { locale }) : label;
}

function entrantList(entrants: MessageEntrant[], teamSize: number, locale: BotLocale): string {
  if (!entrants.length) return m.tourney_embed_no_entrant({}, { locale });
  return cappedList(entrants.map((entrant) => listedEntrant(entrant, teamSize, locale)), LISTED_ENTRANTS, ', ', locale);
}

/** Duel : « A contre B » ; manche à points : les joueurs du salon. */
export function matchPlayers(match: TournamentMatch, labelOf: (id: string, name: string) => string, locale: BotLocale): string {
  const players = match.slots.map((slot) => (slot ? labelOf(slot.id, slot.name) : ''));
  return match.kind === 'duel' ? m.tourney_embed_versus({ a: players[0], b: players[1] }, { locale }) : players.join(', ');
}

/** Heure (chacun la lit dans son fuseau) et lieu du match, à mettre après sa description ; vide sans l'un ni l'autre. */
export function matchSchedule(match: TournamentMatch): string {
  const { startsAt, place } = match.schedule ?? { startsAt: null, place: '' };
  const parts = [startsAt ? `<t:${Math.floor(Date.parse(startsAt) / 1000)}:f>` : '', place].filter(Boolean);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

const matchLine = (match: TournamentMatch, labelOf: (id: string, name: string) => string, locale: BotLocale) =>
  m.tourney_embed_match({ number: match.number, players: matchPlayers(match, labelOf, locale) }, { locale }) + matchSchedule(match);

/** Durée d'un vote, dans l'unité la plus lisible. */
function voteDuration(minutes: number, locale: BotLocale): string {
  return minutes >= 60 ? m.tourney_vote_hours({ count: minutes / 60 }, { locale }) : m.tourney_vote_minutes({ count: minutes }, { locale });
}

function statusLine(tournament: MessageTournament, phases: TournamentPhase[], board: TournamentBoard, drawing: boolean, locale: BotLocale): string {
  if (drawing) return m.tourney_status_drawing({}, { locale });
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

/** Boutons des membres et lien du tableau ; le reste dans le menu, où c'est le clic qui vérifie les droits. */
export function tournamentActionRows(tournament: MessageTournament, entrants: MessageEntrant[], locale: BotLocale, publicUrl: string, betsAvailable: boolean) {
  const id = (action: string) => actionId(action, tournament.id);
  const button = (action: string, label: string, style: ButtonStyle) => new ButtonBuilder().setCustomId(id(action)).setLabel(label).setStyle(style);
  const buttons: ButtonBuilder[] = [];
  const groups: MenuGroup[] = [];

  if (tournament.status === 'REGISTRATION') {
    if (tournament.teamSize > 1) {
      buttons.push(
        button(TEAM_NEW_ACTION, m.tourney_button_team_new({}, { locale }), ButtonStyle.Success),
        button(TEAM_JOIN_ACTION, m.tourney_button_team_join({}, { locale }), ButtonStyle.Primary),
        button(TEAM_MINE_ACTION, m.tourney_button_team_mine({}, { locale }), ButtonStyle.Secondary),
      );
    } else {
      const full = tournamentPlacesLeft(tournament.maxEntrants, entrants.length) === 0;
      buttons.push(button(JOIN_ACTION, full ? m.tourney_button_wait({}, { locale }) : m.tourney_button_join({}, { locale }), ButtonStyle.Success));
    }
    groups.push(menuGroup(m.action_menu_participant({}, { locale }), [{ id: id(LEAVE_ACTION), label: m.tourney_button_leave({}, { locale }) }]));
  }
  if (tournament.status === 'RUNNING') {
    // Sans aucun membre inscrit (films, logos…), personne n'a de match à chercher.
    if (entrants.some((entrant) => entrant.userId || entrant.members?.length)) {
      buttons.push(button(MY_MATCH_ACTION, m.tourney_button_mymatch({}, { locale }), ButtonStyle.Primary));
    }
    groups.push(staffGroup(locale, [
      { id: id(REPORT_ACTION), label: m.tourney_button_report({}, { locale }), description: m.action_access_results({}, { locale }) },
      ...(betsAvailable ? [{ id: id(BETS_ACTION), label: m.tourney_button_bets({}, { locale }), description: m.action_access_manager({}, { locale }) }] : []),
    ]));
  }
  buttons.push(new ButtonBuilder().setURL(publicUrl).setLabel(m.tourney_button_bracket({}, { locale })).setStyle(ButtonStyle.Link));
  return actionRows(buttons, groups);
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
    drawing = false,
  }: {
    /** Le module Paris tourne : le staff peut ouvrir des pronostics sur les matchs. */
    betsAvailable?: boolean;
    /** Liste d'attente, dans l'ordre. */
    waiters?: Array<{ userId: string; name: string }>;
    /** L'image du tableau est jointe sous `BOARD_IMAGE_NAME`. */
    hasImage?: boolean;
    /** Tirage au sort en direct pas encore fini. */
    drawing?: boolean;
  } = {},
) {
  const teams = tournament.teamSize > 1;
  const color = tournament.status === 'CANCELLED' ? COLORS.dark : tournament.status === 'FINISHED' ? COLORS.success : COLORS.primary;
  const count = tournament.maxEntrants > 0 ? `${entrants.length} / ${tournament.maxEntrants}` : String(entrants.length);
  const embed = new EmbedBuilder()
    .setTitle(tournament.title)
    .setColor(color)
    .addFields(
      { name: m.tourney_embed_status({}, { locale }), value: statusLine(tournament, phases, board, drawing, locale) },
      { name: m.tourney_embed_format({}, { locale }), value: phases.map((_, i) => phaseLabel(phases, i, entrants.length, locale)).join('\n') },
      { name: teams ? m.tourney_embed_teams({ count, size: tournament.teamSize }, { locale }) : m.tourney_embed_entrants({ count }, { locale }), value: entrantList(entrants, tournament.teamSize, locale) },
    );
  if (tournament.description) embed.setDescription(tournament.description);
  if (tournament.voteMinutes > 0) {
    embed.addFields({ name: m.tourney_embed_votes({}, { locale }), value: m.tourney_embed_votes_value({ duration: voteDuration(tournament.voteMinutes, locale) }, { locale }) });
  }
  if (tournament.status === 'REGISTRATION' && waiters.length) {
    embed.addFields({ name: m.tourney_embed_waiters({ count: waiters.length }, { locale }), value: cappedList(waiters.map((waiter) => (teams ? waiter.name : `<@${waiter.userId}>`)), LISTED_WAITERS, ', ', locale) });
  }
  if (hasImage) embed.setImage(`attachment://${BOARD_IMAGE_NAME}`);
  if (tournament.requiredRoleIds.length && tournament.status === 'REGISTRATION') {
    embed.addFields({ name: m.tourney_embed_roles({}, { locale }), value: tournament.requiredRoleIds.map((id) => `<@&${id}>`).join(' '), inline: true });
  }
  const labelOf = boardLabeler(entrants);
  const toPlay = tournament.status === 'RUNNING' ? tournamentAgenda(board) : [];
  if (toPlay.length) {
    const lines = toPlay.map((match) => matchLine(match, labelOf, locale));
    embed.addFields({ name: m.tourney_embed_to_play({}, { locale }), value: cappedList(lines, LISTED_MATCHES, '\n', locale) });
  }
  const top = tournament.status === 'FINISHED' ? podium(board, labelOf) : '';
  if (top) embed.addFields({ name: m.tourney_embed_podium({}, { locale }), value: top });

  return actionMessage(embed, tournamentActionRows(tournament, entrants, locale, publicUrl, betsAvailable));
}
