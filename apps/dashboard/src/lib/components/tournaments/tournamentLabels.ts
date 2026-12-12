/** Libellés communs du module Tournois : formats, phases, tableaux et tours. */
import type { TournamentGroupId, TournamentMatch, TournamentMatchSchedule, TournamentOpponent, TournamentPhase, TournamentPhaseKind, TournamentPresetId, TournamentStage, TournamentStatus } from '@kotbo/shared';
import { dateLocale, m } from '../../i18n';

export const PHASE_KINDS: Array<{ id: TournamentPhaseKind; label: () => string; hint: () => string; icon: string }> = [
  { id: 'SINGLE', label: () => m.trn_kind_single(), hint: () => m.trn_kind_single_hint(), icon: 'GitBranch' },
  { id: 'DOUBLE', label: () => m.trn_kind_double(), hint: () => m.trn_kind_double_hint(), icon: 'GitBranch' },
  { id: 'GROUPS', label: () => m.trn_kind_groups(), hint: () => m.trn_kind_groups_hint(), icon: 'Users' },
  { id: 'SWISS', label: () => m.trn_kind_swiss(), hint: () => m.trn_kind_swiss_hint(), icon: 'Swords' },
  { id: 'POINTS', label: () => m.trn_kind_points(), hint: () => m.trn_kind_points_hint(), icon: 'Medal' },
  { id: 'HEATS', label: () => m.trn_kind_heats(), hint: () => m.trn_kind_heats_hint(), icon: 'Filter' },
];

export const kindLabel = (kind: TournamentPhaseKind) => PHASE_KINDS.find((k) => k.id === kind)?.label() ?? kind;

export const phaseName = (phase: Pick<TournamentPhase, 'name'>, index: number) => phase.name || m.trn_phase_default_name({ number: index + 1 });

/** Une ligne qui résume la phase : format, puis ce qui la règle. */
export function phaseSummary(phase: TournamentPhase): string {
  const parts = [kindLabel(phase.kind)];
  if (phase.kind === 'GROUPS') parts.push(m.trn_summary_groups({ count: phase.groupCount }));
  if (phase.kind === 'GROUPS' && phase.legs === 2) parts.push(m.trn_summary_legs());
  if (phase.kind === 'DOUBLE' && phase.grandFinalReset) parts.push(m.trn_summary_reset());
  if (phase.kind === 'HEATS') parts.push(m.trn_summary_heats({ size: phase.lobbySize, keep: phase.keep }));
  if (phase.kind === 'SWISS') parts.push(phase.rounds > 0 ? m.trn_summary_rounds({ count: phase.rounds }) : m.trn_summary_rounds_auto());
  if (phase.kind === 'POINTS') parts.push(m.trn_summary_points({ size: phase.lobbySize, games: phase.games }));
  if (phase.kind !== 'POINTS' && phase.kind !== 'HEATS' && phase.bestOf > 1) parts.push(`BO${phase.bestOf}`);
  return parts.join(' · ');
}

/** Durée d'un vote, dans l'unité la plus lisible. */
export const voteDuration = (minutes: number): string =>
  minutes >= 60 ? m.trn_vote_hours({ count: minutes / 60 }) : m.trn_vote_minutes({ count: minutes });

export const STATUS: Record<TournamentStatus, { label: () => string; cls: string }> = {
  DRAFT: { label: () => m.trn_status_draft(), cls: 'bg-surface-container-high border-outline-variant text-on-surface' },
  REGISTRATION: { label: () => m.trn_status_registration(), cls: 'bg-success/10 text-on-success-container border-success/20' },
  RUNNING: { label: () => m.trn_status_running(), cls: 'bg-primary/10 text-primary border-primary/20' },
  FINISHED: { label: () => m.trn_status_finished(), cls: 'bg-warning/10 text-on-warning-container border-warning/30' },
  CANCELLED: { label: () => m.trn_status_cancelled(), cls: 'bg-error/10 text-error border-error/20' },
};

export const GROUPS: Record<TournamentGroupId, () => string> = {
  running: () => m.trn_group_running(),
  upcoming: () => m.trn_group_upcoming(),
  over: () => m.trn_group_over(),
};

export const shortDateTime = (iso: string): string =>
  new Date(iso).toLocaleString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Heure et lieu d'un match sur une ligne ; vide sans l'un ni l'autre. */
export const scheduleText = (schedule: TournamentMatchSchedule | undefined): string =>
  schedule ? [schedule.startsAt ? shortDateTime(schedule.startsAt) : '', schedule.place].filter(Boolean).join(' · ') : '';

/** Ce qui s'écrit à côté d'un joueur de duel : ses manches, ou son forfait. */
export const duelMark = (match: TournamentMatch, slot: number): string =>
  match.scores ? String(match.scores[slot]) : match.forfeit && match.winner !== slot ? m.trn_forfeit() : '';

export function opponentName(opponent: TournamentOpponent): string {
  switch (opponent.kind) {
    case 'known': return opponent.entrant.name;
    case 'winner': return m.trn_opponent_winner({ number: opponent.matchNumber });
    case 'loser': return m.trn_opponent_loser({ number: opponent.matchNumber });
    case 'unknown': return m.trn_opponent_unknown();
  }
}

const groupLetter = (stageId: string) => String.fromCharCode(65 + Number(stageId.slice(1)));

export function stageTitle(stage: TournamentStage, kind: TournamentPhaseKind): string {
  switch (stage.id) {
    case 'W': return kind === 'DOUBLE' ? m.trn_stage_winners() : m.trn_stage_bracket();
    case 'L': return m.trn_stage_losers();
    case 'GF': return m.trn_stage_grand_final();
    case 'P3': return m.trn_stage_third_place();
    case 'S': return m.trn_stage_swiss();
    case 'P': return m.trn_stage_points();
    case 'H': return m.trn_stage_heats();
    default: return m.trn_stage_group({ letter: groupLetter(stage.id) });
  }
}

/** Nom d'un tour : finale, demies, quarts en fin d'arbre principal, sinon son numéro. */
export function roundTitle(stage: TournamentStage, index: number): string {
  if (stage.kind === 'points') return m.trn_round_game({ n: index + 1 });
  if (stage.kind === 'heats') return index === stage.rounds.length - 1 ? m.trn_round_final_lobby() : m.trn_round_n({ n: index + 1 });
  if (stage.id !== 'W') return m.trn_round_n({ n: index + 1 });
  const fromEnd = stage.rounds.length - 1 - index;
  if (fromEnd === 0) return m.trn_round_final();
  if (fromEnd === 1) return m.trn_round_semis();
  if (fromEnd === 2) return m.trn_round_quarters();
  return m.trn_round_n({ n: index + 1 });
}

/** Formats prêts à l'emploi : nom, phrase qui dit à qui il convient, noms donnés à ses phases. */
export const PRESETS: Record<TournamentPresetId, { label: () => string; hint: () => string; names?: Array<() => string> }> = {
  single: { label: () => m.trn_preset_single(), hint: () => m.trn_preset_single_hint() },
  double: { label: () => m.trn_preset_double(), hint: () => m.trn_preset_double_hint() },
  groups: { label: () => m.trn_preset_groups(), hint: () => m.trn_preset_groups_hint() },
  swiss: { label: () => m.trn_preset_swiss(), hint: () => m.trn_preset_swiss_hint() },
  points: { label: () => m.trn_preset_points(), hint: () => m.trn_preset_points_hint() },
  heats: { label: () => m.trn_preset_heats(), hint: () => m.trn_preset_heats_hint() },
  gold_silver: {
    label: () => m.trn_preset_gold_silver(),
    hint: () => m.trn_preset_gold_silver_hint(),
    names: [() => '', () => m.trn_preset_gold_name(), () => m.trn_preset_silver_name()],
  },
  consolation: {
    label: () => m.trn_preset_consolation(),
    hint: () => m.trn_preset_consolation_hint(),
    names: [() => '', () => m.trn_preset_consolation_name()],
  },
};
