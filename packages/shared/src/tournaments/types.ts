/**
 * Formes de données du module Tournois : les phases réglées par le staff,
 * les résultats qu'il saisit et le tableau que le moteur en déduit.
 */

export const TOURNAMENT_PHASE_KINDS = ['SINGLE', 'DOUBLE', 'GROUPS', 'SWISS', 'POINTS'] as const;
export type TournamentPhaseKind = (typeof TOURNAMENT_PHASE_KINDS)[number];

/**
 * Affiches choisies à la main pour le premier tour d'une phase : des paires
 * (null = exemption) en élimination et en ronde suisse, des poules ou des
 * salons pour les autres formats. Chaque entrée est l'id d'un participant.
 */
export type TournamentLayout = (string | null)[][];

type PhaseCommon = {
  /** Vide = « Phase n » à l'affichage. */
  name: string;
  /** BO des duels ; sans effet sur les matchs aux points. */
  bestOf: number;
  /** Les N premiers du classement de la phase passent à la suivante ; 0 pour la dernière. */
  advance: number;
  layout: TournamentLayout | null;
};

export type TournamentPhase =
  | (PhaseCommon & { kind: 'SINGLE'; finalBestOf: number | null; thirdPlace: boolean })
  | (PhaseCommon & { kind: 'DOUBLE'; finalBestOf: number | null })
  | (PhaseCommon & { kind: 'GROUPS'; groupCount: number })
  /** rounds = 0 : autant de rondes qu'il en faut pour départager (log2 des joueurs). */
  | (PhaseCommon & { kind: 'SWISS'; rounds: number })
  /** Salons de lobbySize joueurs au plus, games manches chacun, points par place. */
  | (PhaseCommon & { kind: 'POINTS'; lobbySize: number; games: number; points: number[] });

export type TournamentEntrant = {
  id: string;
  name: string;
  /** Tête de série dans la phase (1 = la meilleure). */
  seed: number;
  /** Place réservée à un futur qualifié de la phase précédente. */
  placeholder?: boolean;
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
  /** W, L, GF, P3 (élimination), G0..Gn (poules), S (suisse), P (points). */
  id: string;
  kind: 'bracket' | 'group' | 'swiss' | 'points';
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
