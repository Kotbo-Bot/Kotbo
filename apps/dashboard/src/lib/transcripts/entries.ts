/**
 * Aides pures des transcriptions : lecture des entrées, champs masquables,
 * pseudonymes et conversion des dates pour les champs « date + heure ».
 */
import type { EntryParty, LogTranscriptEntry, TranscriptMask, TranscriptMeta } from '../api/transcripts';
import { conversationOf, type DiscordApiMessage } from '../discordConversation';

export const MASK_TEXT = '███';

export function partyName(party: EntryParty | undefined): string {
  if (!party) return '';
  if (typeof party === 'string') return party;
  return party.name || party.tag || party.id || '';
}

export function partyId(party: EntryParty | undefined): string | null {
  return party && typeof party === 'object' && party.id ? party.id : null;
}

/** « Membre A », « Membre B »… puis « Membre AA » au-delà de 26. */
export function pseudonymLabel(index: number, prefix: string): string {
  let n = index;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return `${prefix} ${letters}`;
}

/** Champs qu'on peut masquer sur une entrée, dans l'ordre d'affichage. */
export function maskableFields(entry: Pick<LogTranscriptEntry, 'summary' | 'content' | 'fields'>): string[] {
  return [
    'summary',
    ...(entry.content ? ['content'] : []),
    ...Object.keys(entry.fields ?? {}).map((key) => `fields.${key}`),
  ];
}

export function fieldLabelOf(field: string): string {
  return field.startsWith('fields.') ? field.slice('fields.'.length) : field;
}

export function isMasked(masks: readonly TranscriptMask[], entryId: string, field: string): boolean {
  return masks.some((mask) => mask.entryId === entryId && mask.field === field);
}

export function toggleMask(masks: readonly TranscriptMask[], entryId: string, field: string): TranscriptMask[] {
  return isMasked(masks, entryId, field)
    ? masks.filter((mask) => !(mask.entryId === entryId && mask.field === field))
    : [...masks, { entryId, field }];
}

/** Pose ou lève le masque d'un champ sur plusieurs entrées d'un coup (les autres masques restent). */
export function setMasks(masks: readonly TranscriptMask[], entryIds: readonly string[], field: string, on: boolean): TranscriptMask[] {
  const ids = new Set(entryIds);
  const rest = masks.filter((mask) => !(ids.has(mask.entryId) && mask.field === field));
  return on ? [...rest, ...entryIds.map((entryId) => ({ entryId, field }))] : rest;
}

/** Une transcription n'est modifiable que si c'est une copie. */
export function isEditableCopy(meta: Pick<TranscriptMeta, 'isCopy' | 'copyOfId'>): boolean {
  return meta.isCopy ?? Boolean(meta.copyOfId);
}

/** Messages d'une conversation vus comme des entrées, pour les éditer comme des logs. */
export function conversationEntries(data: unknown): LogTranscriptEntry[] {
  const source = (data as { conversation?: unknown } | null)?.conversation ?? data;
  return conversationOf(source as Parameters<typeof conversationOf>[0]).messages.map((message: DiscordApiMessage) => ({
    id: message.id,
    at: String(message.timestamp ?? ''),
    type: 'message',
    source: 'messages',
    actor: { id: message.author.id, name: message.author.global_name || message.author.username },
    target: null,
    channelId: null,
    summary: message.content ?? '',
    content: null,
    fields: null,
  }));
}

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO → valeur d'un `datetime-local` (heure locale du navigateur). */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Valeur d'un `datetime-local` → ISO UTC, ou chaîne vide. */
export function fromLocalInput(value: string): string {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

/** Fenêtre centrée sur un instant : `hours` heures avant et après. */
export function windowAround(iso: string, hours: number): { from: string; to: string } {
  const center = new Date(iso).getTime();
  const span = hours * 3_600_000;
  return { from: new Date(center - span).toISOString(), to: new Date(center + span).toISOString() };
}

/** Valeurs proposées à l'ouverture de la création (fenêtre autour d'un événement, membre, salon). */
export interface TranscriptCreateInitial {
  title?: string;
  from?: string;
  to?: string;
  memberId?: string;
  memberName?: string;
  channelId?: string;
}
