import type { Message } from 'discord.js';
import type { Prisma, Ticket } from '@prisma/client';

/**
 * Réglages de transcription d'un ticket : jusqu'où elle remonte, quelles
 * périodes elle écarte et qui la reçoit en MP. Partagé par les quatre surfaces
 * (bouton, commande, dashboard, archivage) pour qu'elles ne divergent pas.
 */

export type TranscriptConfig = {
  ticketTranscriptEnd: string;
  ticketTranscriptSkipClosed: boolean;
  ticketTranscriptDmOpener: boolean;
  ticketTranscriptDmStaff: boolean;
};

type ClosedSpan = { from: string; to: string };

function readSpans(value: unknown): ClosedSpan[] {
  if (!Array.isArray(value)) return [];
  return value.filter((s): s is ClosedSpan => !!s && typeof s.from === 'string' && typeof s.to === 'string');
}

/**
 * Valeur de `closedSpans` à écrire à la réouverture : la période qui s'achève
 * (de la fermeture à maintenant) rejoint les précédentes.
 */
export function withClosedSpan(ticket: Pick<Ticket, 'closedAt' | 'closedSpans'>): Prisma.InputJsonValue {
  const spans = readSpans(ticket.closedSpans);
  if (!ticket.closedAt) return spans;
  return [...spans, { from: ticket.closedAt.toISOString(), to: new Date().toISOString() }];
}

/** `undefined` quand rien n'est à écarter : le salon est transcrit en entier. */
export function ticketTranscriptFilter(
  ticket: Pick<Ticket, 'closedAt' | 'closedSpans'>,
  config: Pick<TranscriptConfig, 'ticketTranscriptEnd' | 'ticketTranscriptSkipClosed'>,
): ((message: Message) => boolean) | undefined {
  const until = config.ticketTranscriptEnd === 'CLOSE' && ticket.closedAt ? ticket.closedAt.getTime() : null;
  const spans = config.ticketTranscriptSkipClosed
    ? readSpans(ticket.closedSpans).map((s) => [Date.parse(s.from), Date.parse(s.to)] as const)
    : [];
  if (until === null && spans.length === 0) return undefined;

  return (message) => {
    const at = message.createdTimestamp;
    if (until !== null && at > until) return false;
    return !spans.some(([from, to]) => at > from && at < to);
  };
}

/** Destinataires du MP : l'auteur et/ou le staff concerné, sans doublon. */
export function transcriptDmRecipients(
  ticket: Pick<Ticket, 'userId' | 'claimedById' | 'closedById'>,
  config: Pick<TranscriptConfig, 'ticketTranscriptDmOpener' | 'ticketTranscriptDmStaff'>,
  actorId: string,
): Set<string> {
  const ids = new Set<string>();
  if (config.ticketTranscriptDmOpener && ticket.userId) ids.add(ticket.userId);
  if (config.ticketTranscriptDmStaff) {
    for (const id of [ticket.claimedById, ticket.closedById, actorId]) if (id) ids.add(id);
  }
  return ids;
}
