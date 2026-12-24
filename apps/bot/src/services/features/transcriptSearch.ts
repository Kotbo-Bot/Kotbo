/**
 * Recherche dans le contenu des transcriptions JSON (onglet Transcriptions du
 * dashboard). La base ne fait que présélectionner les candidates (`ILIKE` sur
 * le JSON) ; ce module confirme qu'un message contient réellement le mot, car
 * le JSON brut contient aussi des clés et des identifiants.
 */
import type { APIMessage } from 'discord-api-types/v10';
import type { TranscriptAuthor, TranscriptDataV1 } from './transcriptData.js';

/** Sous ce nombre de caractères, la recherche porte sur le nom du salon seulement. */
export const CONTENT_SEARCH_MIN = 3;
/** Nombre de transcriptions JSON les plus récentes parcourues : borne le coût d'une frappe. */
export const CONTENT_SEARCH_SCAN_LIMIT = 300;
/** Messages renvoyés par transcription trouvée. */
export const CONTENT_SEARCH_MAX_MESSAGES = 2;

export type TranscriptHits = {
  /** Nombre total de messages qui contiennent le mot. */
  total: number;
  /** Les premiers, au format de l'API Discord, avec l'identité figée de leurs auteurs. */
  messages: APIMessage[];
  authors: Record<string, TranscriptAuthor>;
};

/** Motif `ILIKE` : les jokers saisis par l'utilisateur sont échappés. */
export function likePattern(query: string): string {
  return `%${query.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
}

/** Texte lisible d'un message : contenu, titre et description de ses embeds. */
export function messageText(message: APIMessage): string {
  return [message.content, ...(message.embeds ?? []).flatMap((e) => [e.title, e.description])]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join('\n');
}

/** Messages de la transcription qui contiennent `query` (insensible à la casse), `null` s'il n'y en a aucun. */
export function findHits(data: Pick<TranscriptDataV1, 'messages' | 'authors'>, query: string): TranscriptHits | null {
  const needle = query.trim().toLowerCase();
  if (!needle || !Array.isArray(data.messages)) return null;
  const found = data.messages.filter((message) => messageText(message).toLowerCase().includes(needle));
  if (found.length === 0) return null;
  const messages = found.slice(0, CONTENT_SEARCH_MAX_MESSAGES);
  const authors: Record<string, TranscriptAuthor> = {};
  for (const message of messages) {
    const authorId = message.author?.id;
    const author = authorId ? data.authors?.[authorId] : undefined;
    if (authorId && author) authors[authorId] = author;
  }
  return { total: found.length, messages, authors };
}
