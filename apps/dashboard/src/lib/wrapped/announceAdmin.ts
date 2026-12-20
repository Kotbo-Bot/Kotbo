import { m } from '../i18n';
import type { WrappedAnnounceOutcome, WrappedAnnounceRunSummary } from '../api/wrapped';

type Tone = 'success' | 'warning' | 'danger' | 'neutral';

/** Libellé et ton d'un statut de journal ou de résultat d'envoi (console admin, en français). */
export function announceStatus(status: string): { label: string; tone: Tone } {
  switch (status) {
    case 'SENT': return { label: m.adm_announce_sent(), tone: 'success' };
    case 'ALREADY': return { label: m.adm_announce_already(), tone: 'neutral' };
    case 'PENDING': case 'BUSY': return { label: m.adm_announce_pending(), tone: 'warning' };
    case 'SKIPPED': return { label: m.adm_announce_skipped(), tone: 'neutral' };
    case 'FAILED': return { label: m.adm_announce_failed(), tone: 'danger' };
    default: return { label: status, tone: 'neutral' };
  }
}

export const describeOutcome = (outcome: WrappedAnnounceOutcome): string =>
  `${announceStatus(outcome.status).label}${outcome.reason ? ` : ${outcome.reason}` : ''}`;

export function describeRun(summary: WrappedAnnounceRunSummary): string {
  if (!summary.due) return m.adm_announce_outside_window({ remaining: summary.remaining });
  return m.adm_announce_summary({ processed: summary.processed, sent: summary.sent, failed: summary.failed, skipped: summary.skipped, remaining: summary.remaining });
}
