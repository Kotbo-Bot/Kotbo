import type { WrappedAnnounceOutcome, WrappedAnnounceRunSummary } from '../api/wrapped';

type Tone = 'success' | 'warning' | 'danger' | 'neutral';

/** Libellé et ton d'un statut de journal ou de résultat d'envoi (console admin, en français). */
export function announceStatus(status: string): { label: string; tone: Tone } {
  switch (status) {
    case 'SENT': return { label: 'Envoyée', tone: 'success' };
    case 'ALREADY': return { label: 'Déjà annoncée', tone: 'neutral' };
    case 'PENDING': case 'BUSY': return { label: 'En cours', tone: 'warning' };
    case 'SKIPPED': return { label: 'Écartée', tone: 'neutral' };
    case 'FAILED': return { label: 'Échec', tone: 'danger' };
    default: return { label: status, tone: 'neutral' };
  }
}

export const describeOutcome = (outcome: WrappedAnnounceOutcome): string =>
  `${announceStatus(outcome.status).label}${outcome.reason ? ` : ${outcome.reason}` : ''}`;

export function describeRun(summary: WrappedAnnounceRunSummary): string {
  if (!summary.due) return `Hors fenêtre d’envoi : rien n’a été traité (${summary.remaining} serveur(s) en attente).`;
  return `${summary.processed} traité(s) : ${summary.sent} envoyé(s), ${summary.failed} en échec, ${summary.skipped} écarté(s). Reste ${summary.remaining}.`;
}
