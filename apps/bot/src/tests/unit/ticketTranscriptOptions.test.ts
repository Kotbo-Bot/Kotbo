import { describe, expect, it } from 'bun:test';
import type { Message } from 'discord.js';
import { ticketTranscriptFilter, transcriptDmRecipients, withClosedSpan } from '../../services/features/ticketTranscriptOptions.js';

const at = (iso: string) => ({ createdTimestamp: Date.parse(iso) }) as Message;
const ticket = {
  closedAt: new Date('2027-01-10T12:00:00Z'),
  closedSpans: [{ from: '2027-01-03T00:00:00Z', to: '2027-01-04T00:00:00Z' }],
};

describe('ticketTranscriptFilter', () => {
  it('ne filtre rien par défaut', () => {
    expect(ticketTranscriptFilter(ticket, { ticketTranscriptEnd: 'DELETION', ticketTranscriptSkipClosed: false })).toBeUndefined();
  });

  it("s'arrête à la fermeture", () => {
    const keep = ticketTranscriptFilter(ticket, { ticketTranscriptEnd: 'CLOSE', ticketTranscriptSkipClosed: false })!;
    expect(keep(at('2027-01-10T11:59:00Z'))).toBe(true);
    expect(keep(at('2027-01-10T12:01:00Z'))).toBe(false);
  });

  it('ne borne pas un ticket jamais fermé', () => {
    expect(ticketTranscriptFilter({ ...ticket, closedAt: null }, { ticketTranscriptEnd: 'CLOSE', ticketTranscriptSkipClosed: false })).toBeUndefined();
  });

  it('écarte les messages d\'une période close puis rouverte', () => {
    const keep = ticketTranscriptFilter(ticket, { ticketTranscriptEnd: 'DELETION', ticketTranscriptSkipClosed: true })!;
    expect(keep(at('2027-01-02T00:00:00Z'))).toBe(true);
    expect(keep(at('2027-01-03T12:00:00Z'))).toBe(false);
    expect(keep(at('2027-01-05T00:00:00Z'))).toBe(true);
  });
});

describe('withClosedSpan', () => {
  it('ajoute la période qui s\'achève', () => {
    const spans = withClosedSpan(ticket) as { from: string; to: string }[];
    expect(spans).toHaveLength(2);
    expect(spans[1].from).toBe('2027-01-10T12:00:00.000Z');
  });

  it('ne change rien sans fermeture', () => {
    expect(withClosedSpan({ closedAt: null, closedSpans: ticket.closedSpans })).toEqual(ticket.closedSpans);
  });
});

describe('transcriptDmRecipients', () => {
  const t = { userId: 'u', claimedById: 'c', closedById: 'c' };
  it('respecte chaque interrupteur, sans doublon', () => {
    expect([...transcriptDmRecipients(t, { ticketTranscriptDmOpener: true, ticketTranscriptDmStaff: true }, 'a')].sort()).toEqual(['a', 'c', 'u']);
    expect([...transcriptDmRecipients(t, { ticketTranscriptDmOpener: true, ticketTranscriptDmStaff: false }, 'a')]).toEqual(['u']);
    expect([...transcriptDmRecipients(t, { ticketTranscriptDmOpener: false, ticketTranscriptDmStaff: true }, 'a')].sort()).toEqual(['a', 'c']);
    expect(transcriptDmRecipients(t, { ticketTranscriptDmOpener: false, ticketTranscriptDmStaff: false }, 'a').size).toBe(0);
  });
});
