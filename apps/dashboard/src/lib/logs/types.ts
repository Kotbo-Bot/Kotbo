/**
 * Modèle de la page Journaux, côté dashboard.
 *
 * Ces types sont ceux que la page consomme. `logsData.ts` les remplit depuis
 * l'API des journaux quand elle répond, sinon depuis le journal d'actions déjà
 * chargé dans le store : un seul point à ajuster si le contrat évolue.
 */

/** Ce que la page affiche, dans l'ordre du sélecteur. */
export type LogSourceKey = 'staff' | 'discord' | 'audit' | 'automod' | 'transcripts';
/** Les sources qui ont une chronologie (les transcriptions ont leur propre liste). */
export type LogFeedSource = Exclude<LogSourceKey, 'transcripts'>;

export type LogPeriodKey = '7' | '30' | '90' | 'custom';
export type LogGranularity = 'day' | 'week' | 'month';

export interface LogPeriod {
  key: LogPeriodKey;
  /** Jours `AAAA-MM-JJ`, bornes comprises, pour une période personnalisée. */
  from?: string;
  to?: string;
}

export interface LogTarget {
  kind: 'member' | 'role' | 'channel' | 'other';
  id: string | null;
  label: string;
}

export interface LogChange {
  key: string;
  before: string;
  after: string;
  /** Renseignés quand la valeur est un rôle : elle ouvre alors sa fiche. */
  beforeRoleId?: string | null;
  afterRoleId?: string | null;
  /** Texte comparé ligne à ligne, à la place d'avant → après. */
  lines?: Array<{ type: string; content: string }>;
}

export interface LogEntry {
  id: string;
  source: LogFeedSource;
  /** Instant ISO. */
  at: string;
  actor: { userId: string | null; name: string };
  verb: string;
  target: LogTarget | null;
  detail: string;
  /** Détails tels que posés par le bot (mentions comprises), pour le rendu du volet. */
  rawDetails: string;
  module: string;
  channelId: string | null;
  sensitive: boolean;
  undone: boolean;
  undoable: boolean;
  changes: LogChange[];
  /** Rôles Discord cités, dont la fiche s'ouvre depuis le détail. */
  roleIds?: string[];
  eventType: string;
}

export interface LogBucket {
  /** Clé stable : le premier jour de la case, `AAAA-MM-JJ`. */
  key: string;
  from: Date;
  /** Borne haute exclusive. */
  to: Date;
  count: number;
  /** Module le plus actif de la case, quand on le connaît. */
  topModule?: string | null;
}

export interface LogFilters {
  who: string[];
  mod: string[];
  chan: string[];
  q: string;
  preset: string;
  /** Clé de la case sélectionnée dans la bande d'activité. */
  bucket: string | null;
}

export const EMPTY_FILTERS: LogFilters = { who: [], mod: [], chan: [], q: '', preset: 'all', bucket: null };

export type LogViewVisibility = 'me' | 'team' | 'link';

export interface LogSavedView {
  id: string;
  name: string;
  visibility: LogViewVisibility;
  /** Auteur de la vue ; `mine` quand c'est l'utilisateur courant. */
  owner: string;
  mine: boolean;
  source: LogFeedSource;
  filters: LogFilters;
  period: LogPeriod;
  /** Jeton du lien de partage, pour une vue de visibilité « Lien ». */
  shareToken: string | null;
}

/** Réponse de la couche d'accès : tout ce qu'il faut pour peindre la page. */
export interface LogActivity {
  entries: LogEntry[];
  /** Nombre d'entrées de la période précédente, pour la variation. */
  previousTotal: number;
  /** Faux quand le serveur n'a pas pu renvoyer toute la période. */
  complete: boolean;
}
