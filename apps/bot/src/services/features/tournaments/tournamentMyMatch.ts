/** Réponse privée au bouton « Mon match » : son match à jouer, son adversaire, puis la suite. */
import { memberMatchState, type MemberNextMatch, type TournamentOpponent } from '@kotbo/shared';
import type { BotLocale } from '../../../utils/i18n.js';
import * as m from '../../../lib/paraglide/messages.js';
import { boardLabeler, matchSchedule } from './tournamentMessage.js';
import { entrantOfMember, type LoadedTournament } from './tournamentLoad.js';

/** Une poule donne tous ses matchs d'un coup : au-delà, un compte. */
const LISTED_MATCHES = 5;

export function myMatchText({ tournament, entrants, board, draw }: LoadedTournament, userId: string, locale: BotLocale): string {
  if (tournament.status !== 'RUNNING') return m.tourney_report_not_running({}, { locale });
  const entrant = entrantOfMember(entrants, userId);
  if (!entrant) return m.tourney_mymatch_not_in({}, { locale });
  if (draw) return m.tourney_report_drawing({}, { locale });

  const labelOf = boardLabeler(entrants);
  const opponentLabel = (opponent: TournamentOpponent): string => {
    switch (opponent.kind) {
      case 'known': return labelOf(opponent.entrant.id, opponent.entrant.name);
      case 'winner': return m.tourney_mymatch_winner_of({ number: opponent.matchNumber }, { locale });
      case 'loser': return m.tourney_mymatch_loser_of({ number: opponent.matchNumber }, { locale });
      case 'unknown': return m.tourney_mymatch_opponent_unknown({}, { locale });
    }
  };
  const nextParams = (next: MemberNextMatch) => ({ number: next.match.number, opponent: opponentLabel(next.opponent) });

  const state = memberMatchState(board, entrant.id);
  switch (state.status) {
    case 'ready': {
      const lines = state.matches.slice(0, LISTED_MATCHES).map((match) => {
        const opponents = match.slots.flatMap((slot) => (slot && slot.id !== entrant.id ? [labelOf(slot.id, slot.name)] : []));
        return m.tourney_mymatch_play({ number: match.number, opponents: opponents.join(', ') }, { locale }) + matchSchedule(match);
      });
      const rest = state.matches.length - LISTED_MATCHES;
      if (rest > 0) lines.push(m.tourney_embed_more({ count: rest }, { locale }));
      if (state.next) lines.push(m.tourney_mymatch_next(nextParams(state.next), { locale }) + matchSchedule(state.next.match));
      return lines.join('\n');
    }
    case 'waiting': return m.tourney_mymatch_waiting(nextParams(state.next), { locale }) + matchSchedule(state.next.match);
    case 'out': return m.tourney_mymatch_out({ place: state.placement }, { locale });
    case 'withdrawn': return m.tourney_mymatch_withdrawn({}, { locale });
    case 'idle': return m.tourney_mymatch_idle({}, { locale });
  }
}
