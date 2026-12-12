/** Reprise des tickets laissés par un autre bot (réservée aux administrateurs). */
import { dashboardRequest } from './client';

export type ForeignTicket = {
  channelId: string;
  channelName: string;
  categoryName: string | null;
  status: 'OPEN' | 'CLAIMED' | 'CLOSED';
  openerName: string;
  botName: string | null;
  confident: boolean;
};

/** Chaque lot lit des dizaines de salons : bien plus lent qu'une route ordinaire. */
const TIMEOUT_MS = 120_000;

export function scanForeignTickets(categoryIds: string[], offset: number) {
  return dashboardRequest<{ candidates: ForeignTicket[]; unreadable: number; total: number; nextOffset: number | null }>(
    '/tickets/import/scan',
    { method: 'POST', payload: { categoryIds, offset }, timeoutMs: TIMEOUT_MS, errorContext: 'API Error (Ticket Import Scan):' },
  );
}

export function importForeignTickets(payload: { channelIds: string[]; categoryIds: string[]; postPanel: boolean; transcripts: boolean }) {
  return dashboardRequest<{ imported: number; failed: string[] }>(
    '/tickets/import/apply',
    { method: 'POST', payload, timeoutMs: TIMEOUT_MS, errorContext: 'API Error (Ticket Import):' },
  );
}
