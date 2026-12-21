/**
 * Transcriptions de logs et édition des transcriptions : types partagés entre
 * le bot (API) et le dashboard (éditeur, page publique).
 *
 * Une transcription est un instantané figé (`Transcript.data`). Les originaux
 * sont immuables : on édite des COPIES (`sourceId` renseigné). Les retraits,
 * masques et pseudonymes sont appliqués côté serveur à la dérivation : la
 * valeur masquée n'apparaît jamais dans le JSON servi, exporté ou public. Le
 * démasquage consiste à re-dériver la copie depuis sa source.
 */

/** Familles de logs qu'une transcription peut contenir. */
export const LOG_TRANSCRIPT_SOURCES = ['moderation', 'server', 'staff', 'custom'] as const;
export type LogTranscriptSource = (typeof LOG_TRANSCRIPT_SOURCES)[number];

export const TRANSCRIPT_KINDS = ['messages', 'ticket', 'logs'] as const;
export type TranscriptKind = (typeof TRANSCRIPT_KINDS)[number];

export const LOG_TRANSCRIPT_VERSION = 1;

export type LogEntryParty = {
  /** Identifiant Discord, ou `pseudo:<lettre>` une fois pseudonymisé. */
  id: string | null;
  name: string;
};

export type LogEntryField = { name: string; value: string };

/**
 * Une entrée de log. `id` est stable (`<source>:<ligne>`) : c'est la clef des
 * retraits, des masques et des notes.
 */
export type LogEntry = {
  id: string;
  /** ISO 8601. */
  at: string;
  /** Type de l'événement : `sanction_ban`, `MESSAGE_UPDATE`, `dashboard_action`, `workflow_execution`... */
  type: string;
  source: LogTranscriptSource;
  actor: LogEntryParty | null;
  target: LogEntryParty | null;
  channelId: string | null;
  channelName: string | null;
  /** Une ligne lisible, toujours présente sauf si masquée. */
  summary: string;
  /** Texte principal (contenu d'un message, motif, détails), s'il y en a un. */
  content: string | null;
  fields: LogEntryField[];
  /** Posé uniquement par GET /:id d'une copie : entrée retirée, gardée pour pouvoir la rétablir. Jamais dans le public ni l'export. */
  removed?: boolean;
  /** Message supprimé relu dans le journal des messages. */
  deleted?: boolean;
  /** Note du staff sur cette entrée (ajoutée à l'édition). */
  note?: string;
  /** Champs masqués : `summary`, `content`, `actor`, `target`, `fields.<nom>`. Leur valeur est absente. */
  masked?: string[];
};

export type LogTranscriptQuery = {
  sources: LogTranscriptSource[];
  filters: { channelId?: string; memberId?: string; eventTypes?: string[] };
};

export type LogTranscriptDataV1 = {
  version: 1;
  kind: 'logs';
  guildId: string;
  generatedAt: string;
  window: { from: string; to: string };
  includeDeleted: boolean;
  entries: LogEntry[];
  /** `pseudo:A` -> `Membre A`, pour l'affichage. Jamais l'identifiant d'origine. */
  pseudonyms: Record<string, string>;
};

/** Trou de données : rien n'a pu être relu avant cette date. */
export type TranscriptGap = {
  before: string;
  /** `retention` : purgé ; `disabled` : source non capturée ; `truncated` : lecture plafonnée, `before` est alors la borne après laquelle il manque des entrées. */
  reason: 'retention' | 'disabled' | 'truncated';
  source?: LogTranscriptSource;
};

/** Champs masquables d'un message de transcription de messages ou de ticket : `content`, `embeds`, `attachments`. */
export type TranscriptMask = { entryId: string; field: string };

/** État d'édition d'une copie, rejoué depuis la source à chaque modification. */
export type TranscriptEdits = {
  removedEntryIds: string[];
  masks: TranscriptMask[];
  /** Identifiants de membres à remplacer par « Membre A », « Membre B »... */
  pseudonymize: string[];
};

export type TranscriptWindow = {
  from?: string;
  to?: string;
  anchorEntryId?: string;
  contextBefore?: number;
  contextAfter?: number;
};

/** `Transcript.notes` : tout ce qui n'est pas le contenu lui-même. */
export type TranscriptNotes = {
  globalNote?: string;
  entryNotes?: Record<string, string>;
  edits?: TranscriptEdits;
  window?: TranscriptWindow;
  includeDeleted?: boolean;
  /** Trous de données de la dernière lecture des sources. */
  gaps?: TranscriptGap[];
  /** Requête d'origine d'une transcription de logs, relue pour étendre ou resynchroniser. */
  query?: LogTranscriptQuery;
};

export const SHARE_EXPIRATIONS = ['24h', '7d', '30d', 'never'] as const;
export type ShareExpiration = (typeof SHARE_EXPIRATIONS)[number];

export type TranscriptListItem = {
  id: string;
  kind: TranscriptKind;
  title: string | null;
  sourceId: string | null;
  channelName: string;
  messageCount: number | null;
  startTime: string | null;
  endTime: string | null;
  createdAt: string;
  updatedAt: string;
  shared: boolean;
};

export type TranscriptMeta = TranscriptListItem & {
  /** Note globale du staff (une seule, pas de note par entrée). */
  notes: string;
  revision: number;
  isCopy: boolean;
  copyOfId: string | null;
  removedEntryIds: string[];
  /** `field` : `summary`, `content`, `actor`, `target`, `fields` ou `fields.<clé>` ; pour les messages `content`, `embeds`, `attachments`. */
  masks: TranscriptMask[];
  pseudonymize: string[];
  gaps: TranscriptGap[];
  includeDeleted: boolean;
  window: TranscriptWindow | null;
  share: { token: string; url: string; expiresAt: string | null; requireLogin: boolean } | null;
};
