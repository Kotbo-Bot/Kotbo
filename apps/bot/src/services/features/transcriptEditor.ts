/**
 * Edition des transcriptions : fenêtre de temps, retrait d'entrées, masquage
 * réel et pseudonymisation. Logique pure, sans base ni Discord.
 *
 * Le masquage est un vrai retrait : la valeur masquée est absente du résultat.
 * On ne cache jamais une donnée « à l'affichage ». Pour démasquer, on dérive de
 * nouveau la copie depuis sa source (voir `transcriptStudioService`).
 */
import type { APIMessage } from 'discord-api-types/v10';
import type {
  LogEntry,
  TranscriptEdits,
  TranscriptGap,
  TranscriptMask,
  TranscriptWindow,
} from '@kotbo/shared';
import { UserFacingError } from '../../utils/userFacingError.js';
import type { DiscordConversation, TranscriptAuthor } from './transcriptData.js';

/** Champs masquables d'un message (transcription de messages ou de ticket). */
export const MESSAGE_MASK_FIELDS = ['content', 'embeds', 'attachments'] as const;

export const EMPTY_EDITS: TranscriptEdits = { removedEntryIds: [], masks: [], pseudonymize: [] };

/** Erreur de saisie : le message est destiné à l'utilisateur (400). */
export class TranscriptEditError extends UserFacingError {}

type Timed = { id: string; at: number; deleted: boolean };

/**
 * Entrées d'une fenêtre. `from`/`to` bornent le temps (inclusifs) ; avec une
 * ancre, on garde `contextBefore` entrées avant et `contextAfter` après, puis
 * on applique les bornes de temps. Les entrées supprimées sont écartées sauf
 * `includeDeleted`, avant de compter le contexte.
 */
export function selectWindow<T>(
  items: T[],
  timed: (item: T) => Timed,
  window: TranscriptWindow,
  includeDeleted: boolean,
): T[] {
  const sorted = items
    .map((item) => ({ item, ...timed(item) }))
    .filter((entry) => includeDeleted || !entry.deleted)
    .sort((a, b) => a.at - b.at);

  let picked = sorted;
  if (window.anchorEntryId) {
    const index = sorted.findIndex((entry) => entry.id === window.anchorEntryId);
    if (index === -1) throw new TranscriptEditError('Entrée d’ancrage introuvable dans cette transcription.');
    const before = Math.max(0, Math.trunc(window.contextBefore ?? 0));
    const after = Math.max(0, Math.trunc(window.contextAfter ?? 0));
    picked = sorted.slice(Math.max(0, index - before), index + after + 1);
  }
  const from = window.from ? Date.parse(window.from) : Number.NEGATIVE_INFINITY;
  const to = window.to ? Date.parse(window.to) : Number.POSITIVE_INFINITY;
  if (Number.isNaN(from) || Number.isNaN(to)) throw new TranscriptEditError('Date de fenêtre invalide.');
  if (from > to) throw new TranscriptEditError('Le début de la fenêtre doit précéder sa fin.');
  return picked.filter((entry) => entry.at >= from && entry.at <= to).map((entry) => entry.item);
}

export const logTimed = (entry: LogEntry): Timed => ({ id: entry.id, at: Date.parse(entry.at), deleted: entry.deleted === true });

export const messageTimed = (deletedIds: ReadonlySet<string>) => (message: APIMessage): Timed => ({
  id: message.id,
  at: Date.parse(message.timestamp),
  deleted: deletedIds.has(message.id),
});

/** « Membre A », « Membre B »... « Membre AA » après Z. */
export function pseudonymLabel(index: number): string {
  let n = index;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return `Membre ${letters}`;
}

const escapeJson = (text: string): string => JSON.stringify(text).slice(1, -1);

/** Remplace des chaînes dans toutes les valeurs (et clefs) d'un objet JSON, sans casser le JSON. */
export function replaceInJson<T>(value: T, pairs: Array<[string, string]>): T {
  if (pairs.length === 0) return value;
  let text = JSON.stringify(value);
  for (const [from, to] of pairs) {
    if (!from) continue;
    text = text.split(escapeJson(from)).join(escapeJson(to));
  }
  return JSON.parse(text) as T;
}

const NAME_MIN_LENGTH = 3;

/** Paires de remplacement d'un membre : mentions, identifiant, puis noms assez longs pour ne pas abîmer le texte. */
function pseudonymPairs(id: string, names: Set<string>, label: string, replacementId: string, mentionAsLabel: boolean): Array<[string, string]> {
  const pairs: Array<[string, string]> = mentionAsLabel
    ? [[`<@!${id}>`, label], [`<@${id}>`, label]]
    : [];
  pairs.push([id, replacementId]);
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    if (name.length >= NAME_MIN_LENGTH) pairs.push([name, label]);
  }
  return pairs;
}

const bounded = <T>(list: T[] | undefined, max: number): T[] => (Array.isArray(list) ? list.slice(0, max) : []);

/** Valide une saisie d'édition : tailles bornées, types, champs connus. */
export function normalizeEdits(input: Partial<TranscriptEdits> | undefined, kind: 'logs' | 'messages'): TranscriptEdits {
  const strings = (list: unknown, max: number): string[] => [...new Set(bounded(list as unknown[], max).filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 80))];
  const masks: TranscriptMask[] = bounded(input?.masks as unknown[], 2000)
    .filter((m): m is TranscriptMask => !!m && typeof m === 'object' && typeof (m as TranscriptMask).entryId === 'string' && typeof (m as TranscriptMask).field === 'string')
    .map((m) => ({ entryId: m.entryId.slice(0, 80), field: m.field.slice(0, 80) }))
    .filter((m) => (kind === 'logs' ? isLogMaskField(m.field) : (MESSAGE_MASK_FIELDS as readonly string[]).includes(m.field)));
  return {
    removedEntryIds: strings(input?.removedEntryIds, 5000),
    masks,
    pseudonymize: strings(input?.pseudonymize, 200),
  };
}

const LOG_MASK_FIELDS = new Set(['summary', 'content', 'actor', 'target', 'fields']);
export const isLogMaskField = (field: string): boolean => LOG_MASK_FIELDS.has(field) || /^fields\.[^\r\n]{1,80}$/.test(field);

function maskLogEntry(entry: LogEntry, fields: string[]): LogEntry {
  const next: LogEntry = { ...entry, fields: [...entry.fields] };
  const masked = new Set(next.masked ?? []);
  for (const field of fields) {
    if (field === 'summary') next.summary = '';
    else if (field === 'content') next.content = null;
    else if (field === 'actor') next.actor = null;
    else if (field === 'target') next.target = null;
    else if (field === 'fields') next.fields = [];
    else if (field.startsWith('fields.')) {
      const name = field.slice('fields.'.length);
      next.fields = next.fields.filter((f) => f.name !== name);
    }
    masked.add(field);
  }
  next.masked = [...masked];
  return next;
}

/** Noms sous lesquels un membre apparaît dans des entrées de logs. */
function logNames(entries: LogEntry[], id: string): Set<string> {
  const names = new Set<string>();
  for (const entry of entries) {
    for (const party of [entry.actor, entry.target]) if (party?.id === id && party.name) names.add(party.name);
  }
  return names;
}

export type EditedLogs = { entries: LogEntry[]; pseudonyms: Record<string, string> };

/** Applique retraits, pseudonymes puis masques à des entrées de logs, et y joint les notes. */
export function applyLogEdits(source: LogEntry[], edits: TranscriptEdits, entryNotes: Record<string, string> = {}): EditedLogs {
  const removed = new Set(edits.removedEntryIds);
  let entries = source.filter((entry) => !removed.has(entry.id));

  const pseudonyms: Record<string, string> = {};
  edits.pseudonymize.forEach((memberId, index) => {
    const label = pseudonymLabel(index);
    const pseudoId = `pseudo:${label.slice('Membre '.length)}`;
    pseudonyms[pseudoId] = label;
    const pairs = pseudonymPairs(memberId, logNames(entries, memberId), label, pseudoId, true);
    entries = entries.map((entry) => replaceInJson(entry, pairs));
  });

  const masksByEntry = new Map<string, string[]>();
  for (const mask of edits.masks) masksByEntry.set(mask.entryId, [...(masksByEntry.get(mask.entryId) ?? []), mask.field]);
  entries = entries.map((entry) => {
    const masked = masksByEntry.has(entry.id) ? maskLogEntry(entry, masksByEntry.get(entry.id)!) : entry;
    const note = entryNotes[entry.id];
    return note ? { ...masked, note } : masked;
  });
  return { entries, pseudonyms };
}

/** Un message au format de l'API, marqué des champs masqués (clef propre à Kotbo, ignorée de la lib d'affichage). */
export type EditedMessage = APIMessage & { kotbo_masked?: string[] };

function maskMessage(message: EditedMessage, fields: string[]): EditedMessage {
  const next: EditedMessage = { ...message };
  const masked = new Set(next.kotbo_masked ?? []);
  for (const field of fields) {
    if (field === 'content') next.content = '';
    if (field === 'embeds') {
      next.embeds = [];
      next.components = [];
    }
    if (field === 'attachments') {
      next.attachments = [];
      delete next.sticker_items;
    }
    masked.add(field);
  }
  next.kotbo_masked = [...masked];
  return next;
}

/** Applique un retrait ou un masque à un message et à ses copies citées (`referenced_message`). */
function mapMessageAndReference(message: EditedMessage, fn: (m: EditedMessage) => EditedMessage | null): EditedMessage {
  const ref = message.referenced_message as EditedMessage | null | undefined;
  if (!ref) return message;
  return { ...message, referenced_message: fn(ref) as APIMessage | null };
}

export type EditedConversation = DiscordConversation & { pseudonyms: Record<string, string> };

/** Identifiant numérique de remplacement : la lib d'affichage en tire un avatar par défaut. */
const pseudoMemberId = (index: number): string => `99000000000000${String(index).padStart(5, '0')}`;

/**
 * Retraits, masques et pseudonymes sur une conversation. Un message retiré
 * disparaît aussi des citations des autres (la citation devient « supprimé »).
 */
export function applyConversationEdits(source: DiscordConversation, edits: TranscriptEdits): EditedConversation {
  const removed = new Set(edits.removedEntryIds);
  const masksByMessage = new Map<string, string[]>();
  for (const mask of edits.masks) masksByMessage.set(mask.entryId, [...(masksByMessage.get(mask.entryId) ?? []), mask.field]);

  const transform = (message: EditedMessage): EditedMessage => {
    const fields = masksByMessage.get(message.id);
    return fields ? maskMessage(message, fields) : message;
  };

  let messages = (source.messages as EditedMessage[])
    .filter((message) => !removed.has(message.id))
    .map((message) => {
      const withReference = mapMessageAndReference(message, (ref) => (removed.has(ref.id) ? null : transform(ref)));
      return transform(withReference);
    });
  let authors: Record<string, TranscriptAuthor> = { ...source.authors };
  let entities = source.entities;

  const pseudonyms: Record<string, string> = {};
  edits.pseudonymize.forEach((memberId, index) => {
    const label = pseudonymLabel(index);
    const pseudoId = pseudoMemberId(index);
    pseudonyms[pseudoId] = label;

    const names = new Set<string>();
    const author = authors[memberId];
    if (author?.displayName) names.add(author.displayName);
    const entityName = entities?.users?.[memberId]?.name;
    if (entityName) names.add(entityName);
    const collect = (msg: EditedMessage) => {
      if (msg.author.id !== memberId) return;
      for (const name of [msg.author.username, msg.author.global_name, (msg as { member?: { nick?: string | null } }).member?.nick]) if (name) names.add(name);
    };
    for (const message of messages) {
      collect(message);
      if (message.referenced_message) collect(message.referenced_message as EditedMessage);
    }

    const pairs = pseudonymPairs(memberId, names, label, pseudoId, false);
    const replaced = replaceInJson({ messages, authors, entities }, pairs);
    messages = replaced.messages;
    authors = replaced.authors;
    entities = replaced.entities;

    // L'identité est reconstruite, pas seulement renommée : avatar, pseudo de serveur, badges disparaissent.
    authors[pseudoId] = { displayName: label, avatarUrl: '', bot: false, verified: false };
    const scrub = (msg: EditedMessage): EditedMessage => {
      if (msg.author.id !== pseudoId) return msg;
      const { member: _member, ...rest } = msg as EditedMessage & { member?: unknown };
      return { ...rest, author: { id: pseudoId, username: label, global_name: label, discriminator: '0', avatar: null } } as EditedMessage;
    };
    messages = messages.map((message) => {
      const scrubbed = scrub(message);
      return scrubbed.referenced_message ? { ...scrubbed, referenced_message: scrub(scrubbed.referenced_message as EditedMessage) as APIMessage } : scrubbed;
    });
    if (entities?.users?.[pseudoId]) entities = { ...entities, users: { ...entities.users, [pseudoId]: { name: label } } };
  });

  return { messages, authors, entities, pseudonyms };
}

/**
 * Trous de rétention : pour chaque source dont la rétention est connue, ce qui
 * précède `now - retentionDays` est parti. Une source non capturée n'a rien à
 * relire sur toute la fenêtre.
 */
export type SourceRetention = {
  source: LogEntry['source'];
  /** `null` = jamais purgée. */
  retentionDays: number | null;
  /** La source n'enregistre pas du tout. */
  disabled?: boolean;
};

export function computeRetentionGaps(now: Date, window: { from: string; to: string }, sources: SourceRetention[]): TranscriptGap[] {
  const from = Date.parse(window.from);
  const gaps: TranscriptGap[] = [];
  for (const source of sources) {
    if (source.disabled) {
      gaps.push({ before: window.to, reason: 'disabled', source: source.source });
    } else if (source.retentionDays && source.retentionDays > 0) {
      const cutoff = now.getTime() - source.retentionDays * 86_400_000;
      if (cutoff > from) gaps.push({ before: new Date(cutoff).toISOString(), reason: 'retention', source: source.source });
    }
  }
  return gaps;
}
