/**
 * Formes de données du module Tournois : les phases réglées par le staff,
 * les résultats qu'il saisit et le tableau que le moteur en déduit.
 */

import type { TournamentFlowNode } from './flow.js';

export const TOURNAMENT_PHASE_KINDS = ['SINGLE', 'DOUBLE', 'GROUPS', 'SWISS', 'POINTS', 'HEATS'] as const;
export type TournamentPhaseKind = (typeof TOURNAMENT_PHASE_KINDS)[number];

/**
 * Affiches choisies à la main pour le premier tour d'une phase : des paires
 * (null = exemption) en élimination et en ronde suisse, des poules ou des
 * salons pour les autres formats. Chaque entrée est l'id d'un participant.
 */
export type TournamentLayout = (string | null)[][];

/**
 * D'où viennent les joueurs d'une phase : les places first à last du classement
 * d'une phase plus haute, ou des inscrits (phase null), rangés par tête de série.
 * Les phases forment ainsi un schéma : plusieurs phases peuvent puiser dans la
 * même, chacune sa tranche (tableau Or, tableau Argent, consolante).
 */
export type TournamentSource = { phase: number | null; first: number; last: number };

type PhaseCommon = {
  /** Vide = « Phase n » à l'affichage. */
  name: string;
  /** BO des duels ; sans effet sur les matchs aux points. */
  bestOf: number;
  source: TournamentSource;
  layout: TournamentLayout | null;
};

export type TournamentPhase =
  | (PhaseCommon & { kind: 'SINGLE'; finalBestOf: number | null; thirdPlace: boolean })
  /** grandFinalReset : si le joueur venu du bas gagne la finale, on la rejoue (l'autre n'avait jamais perdu). */
  | (PhaseCommon & { kind: 'DOUBLE'; finalBestOf: number | null; grandFinalReset: boolean })
  /** legs = 2 : aller-retour, chaque paire se rencontre deux fois. */
  | (PhaseCommon & { kind: 'GROUPS'; groupCount: number; legs: number })
  /** rounds = 0 : autant de rondes qu'il en faut pour départager (log2 des joueurs). */
  | (PhaseCommon & { kind: 'SWISS'; rounds: number })
  /** Salons de lobbySize joueurs au plus, games manches chacun, points par place. */
  | (PhaseCommon & { kind: 'POINTS'; lobbySize: number; games: number; points: number[] })
  /** Tours de salons d'au plus lobbySize joueurs : les keep premiers de chaque salon passent, jusqu'au salon final. */
  | (PhaseCommon & { kind: 'HEATS'; lobbySize: number; keep: number });

export type TournamentEntrant = {
  id: string;
  name: string;
  /** Tête de série dans la phase (1 = la meilleure). */
  seed: number;
  /** Place réservée à un futur qualifié de la phase précédente, ou nom pas encore tiré au sort. */
  placeholder?: boolean;
  /** Forfait : ses matchs pas encore joués reviennent à ses adversaires. */
  withdrawn?: boolean;
};

/**
 * Résultat saisi par le staff. Il n'est retenu que si les participants
 * enregistrés avec lui sont toujours ceux du match : corriger un résultat en
 * amont rend les matchs suivants caducs sans rien avoir à effacer.
 */
export type StoredTournamentResult = {
  phase: number;
  stage: string;
  round: number;
  position: number;
  entrantIds: string[];
  /** Duel : manches gagnées par chacun. Manche à points : place de chacun (1 = premier). */
  scores: number[];
};

/** Heure (ISO) et lieu choisis par le staff. */
export type TournamentMatchSchedule = { startsAt: string | null; place: string };

export type TournamentMatchStatus = 'waiting' | 'ready' | 'done' | 'bye';

export type TournamentMatch = {
  phase: number;
  stage: string;
  round: number;
  position: number;
  /** Numéro d'affichage, continu sur tout le tournoi. */
  number: number;
  kind: 'duel' | 'heat';
  bestOf: number;
  /** Duel : deux places, null = exemption ou vainqueur pas encore connu (voir status). */
  slots: (TournamentEntrant | null)[];
  scores: number[] | null;
  /** Index dans slots du vainqueur du duel ou du premier de la manche. */
  winner: number | null;
  status: TournamentMatchStatus;
  /** Réglé par forfait, sans être joué : un duel n'a alors pas de score. */
  forfeit?: boolean;
  schedule?: TournamentMatchSchedule;
};

export type TournamentTableRow = {
  entrant: TournamentEntrant;
  rank: number;
  played: number;
  /** Victoires, ou premières places pour les matchs aux points. */
  wins: number;
  losses: number;
  setsWon: number;
  setsLost: number;
  points: number;
  /** Ronde suisse : total des victoires des adversaires rencontrés. */
  buchholz: number;
};

export type TournamentStage = {
  /** W, L, GF, P3 (élimination), G0..Gn (poules), S (suisse), P (points), H (salons éliminatoires). */
  id: string;
  kind: 'bracket' | 'group' | 'swiss' | 'points' | 'heats';
  rounds: TournamentMatch[][];
  table?: TournamentTableRow[];
};

export type TournamentPhaseView = {
  index: number;
  kind: TournamentPhaseKind;
  name: string;
  /** Participants de la phase, ou places réservées tant que la précédente tourne. */
  entrants: TournamentEntrant[];
  known: boolean;
  complete: boolean;
  /** manual : affiches du staff appliquées ; ignored : elles ne couvrent pas les participants. */
  layout: 'auto' | 'manual' | 'ignored';
  stages: TournamentStage[];
  /** Combien jouent, où partent les places du classement, lesquelles s'arrêtent ici. */
  flow: TournamentFlowNode;
};

export type TournamentStandingRow = {
  entrant: TournamentEntrant;
  /** null = encore en lice. */
  placement: number | null;
  wins: number;
  losses: number;
  setsWon: number;
  setsLost: number;
  points: number;
};

export type TournamentBoard = {
  phases: TournamentPhaseView[];
  standings: TournamentStandingRow[];
  champion: TournamentEntrant | null;
  complete: boolean;
};
