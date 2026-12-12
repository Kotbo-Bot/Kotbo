/**
 * Où mène un match dans un arbre, et ce qu'un membre a devant lui : son match à jouer,
 * puis son adversaire suivant, même quand il n'est encore que « le gagnant du match 4 ».
 */
import { tournamentMatchesToPlay } from './build.js';
import type { TournamentBoard, TournamentEntrant, TournamentMatch, TournamentPhaseView } from './types.js';

/** Une place précise d'un match : celle que prendra le gagnant ou le perdant d'un autre. */
export type TournamentSeat = { match: TournamentMatch; slot: number };

const stageOf = (view: TournamentPhaseView, id: string) => view.stages.find((stage) => stage.id === id);

function seat(view: TournamentPhaseView, stage: string, round: number, position: number, slot: number): TournamentSeat | null {
  const match = stageOf(view, stage)?.rounds[round - 1]?.find((m) => m.position === position);
  return match ? { match, slot } : null;
}

/** Place du gagnant au tour suivant ; null après une finale ou hors d'un arbre. */
export function tournamentWinnerSlot(view: TournamentPhaseView, match: TournamentMatch): TournamentSeat | null {
  const stage = stageOf(view, match.stage);
  if (stage?.kind !== 'bracket') return null;
  const { round, position } = match;
  const last = round === stage.rounds.length;
  const halved = () => seat(view, match.stage, round + 1, Math.floor(position / 2), position % 2);
  if (match.stage === 'W') return last ? seat(view, 'GF', 1, 0, 0) : halved();
  if (match.stage === 'L') {
    if (last) return seat(view, 'GF', 1, 0, 1);
    // Tour impair : entre rescapés, le suivant les oppose aux perdants du haut. Tour pair : l'arbre se resserre.
    return round % 2 === 1 ? seat(view, 'L', round + 1, position, 0) : halved();
  }
  // Grande finale rejouée : elle n'existe que si le joueur venu du bas a gagné la première.
  if (match.stage === 'GF') return seat(view, 'GF', round + 1, 0, 1);
  return null;
}

/** Place du perdant quand il joue encore : arbre des perdants ou petite finale. */
export function tournamentLoserSlot(view: TournamentPhaseView, match: TournamentMatch): TournamentSeat | null {
  const stage = stageOf(view, match.stage);
  if (match.stage !== 'W' || !stage) return null;
  const { round, position } = match;
  if (stageOf(view, 'P3')) return round === stage.rounds.length - 1 ? seat(view, 'P3', 1, 0, position) : null;
  if (!stageOf(view, 'L')) return null;
  if (!stageOf(view, 'L')!.rounds.length) return seat(view, 'GF', 1, 0, 1);
  if (round === 1) return seat(view, 'L', 1, Math.floor(position / 2), position % 2);
  // Les perdants des tours suivants arrivent dans l'ordre inverse, pour éviter les revanches.
  return seat(view, 'L', 2 * (round - 1), stage.rounds[round - 1].length - 1 - position, 1);
}

export type TournamentOpponent =
  | { kind: 'known'; entrant: TournamentEntrant }
  | { kind: 'winner' | 'loser'; matchNumber: number }
  | { kind: 'unknown' };

export type MemberNextMatch = { match: TournamentMatch; opponent: TournamentOpponent };

export type MemberMatchState =
  /** next : son match d'après s'il gagne, seulement quand un seul match l'attend. */
  | { status: 'ready'; matches: TournamentMatch[]; next: MemberNextMatch | null }
  | { status: 'waiting'; next: MemberNextMatch }
  | { status: 'out'; placement: number }
  | { status: 'withdrawn' }
  /** Encore en lice, mais la suite n'est pas connue (fin de poule, ronde suivante…). */
  | { status: 'idle' };

/** Qui tient l'autre place du duel, ou de quel match il viendra. */
function opponentAt(view: TournamentPhaseView, match: TournamentMatch, slot: number): TournamentOpponent {
  if (match.kind !== 'duel') return { kind: 'unknown' };
  const entrant = match.slots[slot];
  if (entrant && !entrant.placeholder) return { kind: 'known', entrant };
  const leadsHere = (target: TournamentSeat | null) => target?.match === match && target.slot === slot;
  for (const feeder of view.stages.flatMap((stage) => stage.rounds.flat())) {
    if (feeder.status !== 'waiting' && feeder.status !== 'ready') continue;
    if (leadsHere(tournamentWinnerSlot(view, feeder))) return { kind: 'winner', matchNumber: feeder.number };
    if (leadsHere(tournamentLoserSlot(view, feeder))) return { kind: 'loser', matchNumber: feeder.number };
  }
  return { kind: 'unknown' };
}

export function memberMatchState(board: TournamentBoard, entrantId: string): MemberMatchState {
  const standing = board.standings.find((row) => row.entrant.id === entrantId);
  if (standing?.entrant.withdrawn) return { status: 'withdrawn' };
  const seatOf = (match: TournamentMatch) => match.slots.findIndex((slot) => slot?.id === entrantId);
  const ready = tournamentMatchesToPlay(board).filter((match) => seatOf(match) >= 0);
  if (ready.length) {
    const view = board.phases[ready[0].phase];
    const up = ready.length === 1 ? tournamentWinnerSlot(view, ready[0]) : null;
    return { status: 'ready', matches: ready, next: up && { match: up.match, opponent: opponentAt(view, up.match, 1 - up.slot) } };
  }
  for (const view of board.phases) {
    for (const match of view.stages.flatMap((stage) => stage.rounds.flat())) {
      const slot = match.status === 'waiting' ? seatOf(match) : -1;
      if (slot >= 0) return { status: 'waiting', next: { match, opponent: opponentAt(view, match, 1 - slot) } };
    }
  }
  const placement = standing?.placement ?? null;
  return placement === null ? { status: 'idle' } : { status: 'out', placement };
}
