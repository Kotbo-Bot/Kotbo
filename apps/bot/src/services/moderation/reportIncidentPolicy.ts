/**
 * Règles pures des signalements : regroupement en incidents et détection des
 * mauvais signalants. Sans base ni Discord, pour être testées seules.
 */

export const REPORT_CATEGORIES = ['MESSAGE', 'PROFILE', 'VOICE', 'DM', 'SCAM', 'OTHER'] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const GROUPING_MODES = ['OFF', 'TARGET', 'WINDOW'] as const;
export type GroupingMode = (typeof GROUPING_MODES)[number];

export const NOTIFY_LEVELS = ['OFF', 'HANDLED', 'VERDICT', 'DETAILED'] as const;
export type NotifyLevel = (typeof NOTIFY_LEVELS)[number];

export const ABUSE_ACTIONS = ['OFF', 'FLAG', 'BLOCK', 'WARN', 'TIMEOUT'] as const;
export type AbuseAction = (typeof ABUSE_ACTIONS)[number];

/** Durée du timeout préventif d'un membre de confiance. */
export const PREVENTIVE_TIMEOUT_MS = 24 * 3600 * 1000;
/** Bornes des raisons saisies par les membres (données non fiables). */
export const REPORT_REASON_MAX = 1000;
export const REFUSAL_NOTE_MAX = 500;

export function pickOne<T extends string>(list: readonly T[], value: unknown, fallback: T): T {
  return list.includes(value as T) ? (value as T) : fallback;
}

/** Raison d'un membre : espaces resserrés, longueur bornée. */
export function cleanReason(raw: string, max = REPORT_REASON_MAX): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, max);
}

interface IncidentLike {
  status: string;
  lastReportAt: Date;
}

/**
 * Incident ouvert auquel rattacher un nouveau signalement contre le même membre,
 * ou null pour en ouvrir un. `open` = incidents du membre, tous statuts confondus.
 */
export function pickIncidentToMerge<T extends IncidentLike>(mode: GroupingMode, windowHours: number, open: T[], now: Date): T | null {
  if (mode === 'OFF') return null;
  const latest = open
    .filter((incident) => incident.status === 'OPEN')
    .sort((a, b) => b.lastReportAt.getTime() - a.lastReportAt.getTime())[0];
  if (!latest) return null;
  if (mode === 'WINDOW' && now.getTime() - latest.lastReportAt.getTime() > Math.max(1, windowHours) * 3600 * 1000) return null;
  return latest;
}

export type LegacyDecisionPlan = { kind: 'SKIP' } | { kind: 'REPORT_ONLY' } | { kind: 'INCIDENT'; outcome: 'ACCEPTED' | 'REFUSED' };

/**
 * Que fait l'ancien bouton par signalement : rien si déjà traité, la seule
 * mise à jour du signalement s'il n'a pas d'incident (données d'avant les
 * incidents), sinon la résolution de l'incident entier, comme ses boutons.
 */
export function planLegacyDecision(report: { status: string; incidentId: string | null }, resolved: boolean): LegacyDecisionPlan {
  if (report.status !== 'PENDING') return { kind: 'SKIP' };
  if (!report.incidentId) return { kind: 'REPORT_ONLY' };
  return { kind: 'INCIDENT', outcome: resolved ? 'ACCEPTED' : 'REFUSED' };
}

export interface AbuseVerdict {
  /** Rien à faire, le seuil n'est pas atteint (ou la protection est coupée). */
  act: boolean;
  /** Le signalant ne peut plus signaler. */
  block: boolean;
  sanction: 'WARN' | 'TIMEOUT' | null;
}

/**
 * Décision après un refus : agit chaque fois que le nombre de refus dans la
 * fenêtre atteint un multiple du seuil, pour ne pas sanctionner à chaque refus
 * suivant ni laisser filer un récidiviste.
 */
export function reporterAbuseVerdict(action: AbuseAction, threshold: number, refusedInWindow: number): AbuseVerdict {
  const limit = Math.max(1, Math.floor(threshold));
  if (action === 'OFF' || refusedInWindow < limit || refusedInWindow % limit !== 0) {
    return { act: false, block: false, sanction: null };
  }
  return {
    act: true,
    block: action === 'BLOCK',
    sanction: action === 'WARN' || action === 'TIMEOUT' ? action : null,
  };
}
