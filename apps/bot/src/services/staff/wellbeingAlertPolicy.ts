/** Alertes de la cellule de suivi : événements, textes et consultation inhabituelle, sans accès à la base ni à Discord. */
import * as m from '../../lib/paraglide/messages.js';
import type { BotLocale } from '../../utils/i18n.js';
import { PURGE_NOTICE_DAYS } from './wellbeingRetentionPolicy.js';

/**
 * Événements qui préviennent les destinataires des alertes :
 * - BREAK_GLASS : activation d'un accès d'urgence ;
 * - EMERGENCY_READ : consultation des dossiers sous accès d'urgence ;
 * - TEAM_READ : consultation des dossiers par la cellule ;
 * - CASE_CHANGE : dossier créé, modifié, annoté ou supprimé ;
 * - CONFIG_CHANGE : composition ou réglages de la cellule modifiés ;
 * - REPORT : signalement reçu depuis Discord ;
 * - REMINDER : dossier arrivé à échéance de suivi, ou critique et inactif ;
 * - MEMBERSHIP_CHANGE : rôle de la cellule ou de la direction donné ou retiré ;
 * - PURGE_SOON : des dossiers fermés seront effacés dans une semaine ;
 * - UNUSUAL_ACCESS : une personne ouvre beaucoup de dossiers en peu de temps ;
 * - DISSOLUTION : désactivation de la cellule demandée, annulée ou appliquée ;
 * - DISTRESS : un message aux mots de détresse attend d'être examiné ;
 * - SANCTION_SIGNAL : une personne suivie par la cellule vient d'être sanctionnée.
 */
export const WELLBEING_ALERT_EVENTS = [
  'BREAK_GLASS', 'EMERGENCY_READ', 'TEAM_READ', 'CASE_CHANGE', 'CONFIG_CHANGE', 'REPORT', 'REMINDER', 'MEMBERSHIP_CHANGE', 'PURGE_SOON', 'UNUSUAL_ACCESS', 'DISSOLUTION', 'DISTRESS', 'SANCTION_SIGNAL',
] as const;
export type WellbeingAlertEvent = (typeof WELLBEING_ALERT_EVENTS)[number];
export const DEFAULT_ALERT_EVENTS: WellbeingAlertEvent[] = ['BREAK_GLASS', 'EMERGENCY_READ', 'CONFIG_CHANGE', 'REPORT', 'REMINDER', 'MEMBERSHIP_CHANGE', 'PURGE_SOON', 'UNUSUAL_ACCESS', 'DISSOLUTION', 'DISTRESS'];
/** Destinataires prévenus en message privé, au plus. */
export const MAX_ALERT_USERS = 10;
/** Une même personne qui recharge la page ne déclenche qu'une alerte de consultation par période. */
export const READ_ALERT_COOLDOWN_MS = 15 * 60 * 1000;

export function cleanAlertEvents(input: unknown): WellbeingAlertEvent[] {
  if (!Array.isArray(input)) return [];
  return WELLBEING_ALERT_EVENTS.filter((event) => input.includes(event));
}

export function shouldSendReadAlert(lastSentAt: number | undefined, now: number): boolean {
  return lastSentAt === undefined || now - lastSentAt >= READ_ALERT_COOLDOWN_MS;
}

export interface AlertContext {
  /** Auteur du geste ; vide pour une tâche planifiée. */
  actorId: string;
  caseCount?: number;
  /** Notes de fiche bientôt effacées (PURGE_SOON). */
  noteCount?: number;
  reason?: string;
  expiresAt?: Date;
  /** Geste sur un dossier : « créé », « modifié », « annoté », « supprimé ». */
  action?: string;
  /** Étape d'un accès d'urgence soumis à validation. */
  stage?: 'requested' | 'approved' | 'rejected' | 'ended' | 'dissolution_requested' | 'dissolution_cancelled' | 'dissolution_applied';
  /** Signalement anonyme : l'alerte ne nomme personne. */
  anonymous?: boolean;
  reminder?: 'review' | 'stale' | 'follow_up';
  days?: number;
  /** Nouveau message d'un signaleur, reçu avec son code de suivi. */
  followUp?: boolean;
  /** Changement d'appartenance : membre visé, sens, portée, et ajout annulé. */
  targetId?: string;
  change?: 'added' | 'removed';
  scope?: 'team' | 'direction';
  reverted?: boolean;
}

/**
 * Texte d'une alerte. Il nomme l'auteur et le geste, jamais le contenu d'un
 * dossier ni la personne concernée : l'alerte peut partir dans un salon.
 */
export function alertText(event: WellbeingAlertEvent, ctx: AlertContext, locale: BotLocale = 'fr'): string {
  const actor = `<@${ctx.actorId}>`;
  const opt = { locale };
  switch (event) {
    case 'BREAK_GLASS': {
      const until = ctx.expiresAt ? ` ${m.x10_wb_alert_until({ ts: Math.floor(ctx.expiresAt.getTime() / 1000) }, opt)}` : '';
      const reason = ctx.reason ?? m.x10_wb_alert_reason_unspecified({}, opt);
      if (ctx.stage === 'requested') {
        return m.x10_wb_alert_break_glass_requested({ actor, reason }, opt);
      }
      if (ctx.stage === 'rejected') return m.x10_wb_alert_break_glass_rejected({ actor }, opt);
      if (ctx.stage === 'ended') return m.x10_wb_alert_break_glass_ended({ actor }, opt);
      if (ctx.stage === 'approved') return m.x10_wb_alert_break_glass_approved({ actor, until }, opt);
      return m.x10_wb_alert_break_glass_activated({ actor, until, reason }, opt);
    }
    case 'EMERGENCY_READ':
      return m.x10_wb_alert_emergency_read({ actor, count: ctx.caseCount ?? 0 }, opt);
    case 'TEAM_READ':
      return m.x10_wb_alert_team_read({ actor, count: ctx.caseCount ?? 0 }, opt);
    case 'CASE_CHANGE':
      return m.x10_wb_alert_case_change({ action: ctx.action ?? m.x10_wb_alert_action_default({}, opt), actor }, opt);
    case 'CONFIG_CHANGE':
      return m.x10_wb_alert_config_change({ actor }, opt);
    case 'REPORT':
      if (ctx.followUp) return m.x10_wb_alert_report_follow_up({}, opt);
      return ctx.anonymous
        ? m.x10_wb_alert_report_anonymous({}, opt)
        : m.x10_wb_alert_report_named({ actor }, opt);
    case 'MEMBERSHIP_CHANGE': {
      const target = `<@${ctx.targetId ?? ''}>`;
      // L'audit Discord ne nomme pas toujours l'auteur.
      const author = ctx.actorId ? actor : m.x10_wb_alert_unknown_author({}, opt);
      const group = ctx.scope === 'direction' ? m.x10_wb_alert_group_direction({}, opt) : m.x10_wb_alert_group_team({}, opt);
      if (ctx.change === 'removed') return m.x10_wb_alert_membership_removed({ author, target, group }, opt);
      return ctx.reverted
        ? m.x10_wb_alert_membership_reverted({ author, target, group }, opt)
        : m.x10_wb_alert_membership_added({ author, target, group }, opt);
    }
    case 'DISSOLUTION': {
      if (ctx.stage === 'dissolution_cancelled') return m.x10_wb_alert_dissolution_cancelled({ actor }, opt);
      if (ctx.stage === 'dissolution_applied') return m.x10_wb_alert_dissolution_applied({}, opt);
      const until = ctx.expiresAt ? ` <t:${Math.floor(ctx.expiresAt.getTime() / 1000)}:R>` : '';
      return m.x10_wb_alert_dissolution_requested({ actor, until }, opt);
    }
    case 'UNUSUAL_ACCESS':
      return m.x10_wb_alert_unusual_access({ actor, count: ctx.caseCount ?? 0, minutes: UNUSUAL_ACCESS_WINDOW_MS / 60_000 }, opt);
    case 'PURGE_SOON':
      if (ctx.noteCount !== undefined) {
        return m.x10_wb_alert_purge_notes({ count: ctx.noteCount, days: PURGE_NOTICE_DAYS }, opt);
      }
      return m.x10_wb_alert_purge_cases({ count: ctx.caseCount ?? 0, days: PURGE_NOTICE_DAYS }, opt);
    case 'REMINDER':
      if (ctx.reminder === 'follow_up') {
        return m.x10_wb_alert_reminder_follow_up({ days: ctx.days ?? 0 }, opt);
      }
      return ctx.reminder === 'stale'
        ? m.x10_wb_alert_reminder_stale({ days: ctx.days ?? 0 }, opt)
        : m.x10_wb_alert_reminder_review({}, opt);
    case 'DISTRESS':
      return m.x10_wb_alert_distress({}, opt);
    case 'SANCTION_SIGNAL':
      return m.x10_wb_alert_sanction_signal({ actor }, opt);
  }
}

// ── Consultation inhabituelle ──────────────────────────────────────────────

/** Dossiers et fiches ouverts par une même personne dans la fenêtre au-delà desquels la cellule est prévenue. */
export const UNUSUAL_ACCESS_THRESHOLD = 10;
export const UNUSUAL_ACCESS_WINDOW_MS = 10 * 60 * 1000;
/** Une même personne ne déclenche pas plus d'une alerte par heure. */
export const UNUSUAL_ACCESS_COOLDOWN_MS = 60 * 60 * 1000;

export function isUnusualAccess(openedInWindow: number): boolean {
  return openedInWindow >= UNUSUAL_ACCESS_THRESHOLD;
}

/**
 * Compteur gardé en mémoire (horodatage en ms par clé) : passé `max` entrées,
 * celles plus anciennes que `maxAgeMs` sont oubliées, pour qu'il ne grossisse
 * pas sans fin.
 */
export function forgetStale(map: Map<string, number>, now: number, maxAgeMs: number, max = 500): void {
  if (map.size <= max) return;
  for (const [key, at] of map) if (now - at > maxAgeMs) map.delete(key);
}

/** Ouvertures (horodatages en ms) encore dans la fenêtre de consultation inhabituelle. */
export function openingsInWindow(times: readonly number[], now: number): number[] {
  return times.filter((at) => now - at <= UNUSUAL_ACCESS_WINDOW_MS);
}

// ── Mentions dans une note ─────────────────────────────────────────────────

export const MAX_NOTE_MENTIONS = 5;

export function cleanMentionIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return [...new Set(input.filter((id): id is string => typeof id === 'string' && /^\d{17,20}$/.test(id)))].slice(0, MAX_NOTE_MENTIONS);
}

/** Message privé à un collègue mentionné : qui l'appelle, rien du dossier. */
export function mentionText(actorId: string, locale: BotLocale = 'fr'): string {
  return m.x10_wb_alert_mention({ actorId }, { locale });
}

// ── Aperçu des alertes ─────────────────────────────────────────────────────

/**
 * Texte de chaque alerte tel qu'il partira, sur un exemple : les mentions
 * Discord deviennent des noms lisibles et les dates relatives une durée,
 * pour l'afficher dans le dashboard.
 */
export function alertPreviews(actorLabel: string, now: Date, locale: BotLocale = 'fr'): Record<WellbeingAlertEvent, string> {
  const ctx: AlertContext = {
    actorId: 'ACTOR',
    caseCount: 3,
    reason: m.x10_wb_alert_preview_reason({}, { locale }),
    expiresAt: new Date(now.getTime() + 2 * 60 * 60 * 1000),
    action: m.x10_wb_alert_preview_action({}, { locale }),
    reminder: 'review',
    days: 7,
    targetId: 'TARGET',
    change: 'added',
    scope: 'team',
  };
  const readable = (text: string) => text
    .replace(/<@ACTOR>/g, `@${actorLabel}`)
    .replace(/<@TARGET>/g, `@${m.x10_wb_alert_preview_member({}, { locale })}`)
    .replace(/<t:\d+:R>/g, m.x10_wb_alert_preview_in_two_hours({}, { locale }));
  return Object.fromEntries(WELLBEING_ALERT_EVENTS.map((event) => [event, readable(alertText(event, ctx, locale))])) as Record<WellbeingAlertEvent, string>;
}
