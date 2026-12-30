/**
 * Réglages des six fonctionnalités HelloAsso, et calculs purs qui en découlent.
 *
 * Tout vit dans une colonne JSON : elle est relue par `parseFeatures`, qui écarte
 * ce qui n'a pas la forme attendue, pour ce qui vient de la base comme du dashboard.
 */
import { addMonths } from '../../utils/calendar.js';

export type PaymentKind = 'membership' | 'donation' | 'ticket' | 'other';

export interface HelloAssoFeatures {
  member: { on: boolean; rules: Array<{ formSlug: string; roleId: string; months: number | null }> };
  donor: { on: boolean; tiers: Array<{ min: number; roleId: string }> };
  announce: { on: boolean; rules: Array<{ what: 'all' | 'membership' | 'donation'; channelId: string; message: string }> };
  goals: { on: boolean; rules: Array<{ formSlug: string; target: number; channelId: string; message: string; messageId: string | null }> };
  tickets: { on: boolean; rules: Array<{ formSlug: string; roleId: string }> };
  reminders: { on: boolean; rules: Array<{ days: number; message: string }> };
}

export const MAX_RULES = 10;
export const MAX_MESSAGE = 1500;
/** Durée d'une adhésion quand aucune règle ne la précise. */
const DEFAULT_MONTHS = 12;

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const text = (value: unknown, max = 100): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const positive = (value: unknown, max: number): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= max ? n : 0;
};

function section<T>(value: unknown, key: 'rules' | 'tiers', read: (rule: Record<string, unknown>) => T | null): { on: boolean; items: T[] } {
  const raw = record(value)[key];
  const items = (Array.isArray(raw) ? raw : [])
    .slice(0, MAX_RULES)
    .map((rule) => read(record(rule)))
    .filter((rule): rule is T => rule !== null);
  return { on: record(value).on === true, items };
}

export function parseFeatures(value: unknown): HelloAssoFeatures {
  const all = record(value);
  const member = section(all.member, 'rules', (rule) => {
    const roleId = text(rule.roleId);
    const months = rule.months === null ? null : Math.round(positive(rule.months, 120)) || DEFAULT_MONTHS;
    return roleId ? { formSlug: text(rule.formSlug), roleId, months } : null;
  });
  const donor = section(all.donor, 'tiers', (tier) => {
    const min = positive(tier.min, 100_000);
    const roleId = text(tier.roleId);
    return min && roleId ? { min, roleId } : null;
  });
  const announce = section(all.announce, 'rules', (rule) => {
    const what = rule.what === 'membership' || rule.what === 'donation' ? rule.what : 'all';
    const channelId = text(rule.channelId);
    const message = text(rule.message, MAX_MESSAGE);
    return channelId && message ? { what, channelId, message } as const : null;
  });
  const goals = section(all.goals, 'rules', (rule) => {
    const formSlug = text(rule.formSlug);
    const target = positive(rule.target, 10_000_000);
    const channelId = text(rule.channelId);
    const message = text(rule.message, MAX_MESSAGE);
    return formSlug && target && channelId && message ? { formSlug, target, channelId, message, messageId: text(rule.messageId) || null } : null;
  });
  const tickets = section(all.tickets, 'rules', (rule) => {
    const formSlug = text(rule.formSlug);
    const roleId = text(rule.roleId);
    return formSlug && roleId ? { formSlug, roleId } : null;
  });
  const reminders = section(all.reminders, 'rules', (rule) => {
    const days = Math.round(positive(rule.days, 365));
    const message = text(rule.message, MAX_MESSAGE);
    return days && message ? { days, message } : null;
  });
  return {
    member: { on: member.on, rules: member.items },
    donor: { on: donor.on, tiers: donor.items },
    announce: { on: announce.on, rules: announce.items },
    goals: { on: goals.on, rules: goals.items },
    tickets: { on: tickets.on, rules: tickets.items },
    reminders: { on: reminders.on, rules: reminders.items },
  };
}

export function paymentKind(payment: { isMembership: boolean; formType: string | null }): PaymentKind {
  if (payment.isMembership) return 'membership';
  if (payment.formType === 'Donation' || payment.formType === 'CrowdFunding') return 'donation';
  return payment.formType === 'Event' ? 'ticket' : 'other';
}

type Paid = { isMembership: boolean; formType: string | null; formSlug: string; amountCents: number };

const appliesTo = (rule: { formSlug: string }, payment: { formSlug: string }) => !rule.formSlug || rule.formSlug === payment.formSlug;

/** Rôles dus pour un paiement, toutes fonctionnalités actives confondues. */
export function rolesForPayment(payment: Paid, features: HelloAssoFeatures): string[] {
  const kind = paymentKind(payment);
  const roles: string[] = [];
  if (kind === 'membership' && features.member.on) {
    roles.push(...features.member.rules.filter((rule) => appliesTo(rule, payment)).map((rule) => rule.roleId));
  }
  if (kind === 'donation' && features.donor.on) {
    roles.push(...features.donor.tiers.filter((tier) => payment.amountCents >= Math.round(tier.min * 100)).map((tier) => tier.roleId));
  }
  if (features.tickets.on) {
    roles.push(...features.tickets.rules.filter((rule) => rule.formSlug === payment.formSlug).map((rule) => rule.roleId));
  }
  return [...new Set(roles)];
}

/** Fin d'une adhésion ; `null` pour le reste et pour une adhésion à vie. */
export function membershipEnd(payment: Paid, features: HelloAssoFeatures, from: Date): Date | null {
  if (!payment.isMembership) return null;
  const rules = features.member.rules.filter((rule) => appliesTo(rule, payment));
  if (rules.some((rule) => rule.months === null)) return null;
  const months = rules.length ? Math.max(...rules.map((rule) => rule.months ?? 0)) : DEFAULT_MONTHS;
  return addMonths(from, months);
}

/** Remplace `{membre}`, `{montant}`… ; une variable inconnue reste telle quelle. */
export function fillMessage(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all).slice(0, 2000);
}

export function progressBar(collected: number, target: number): string {
  const filled = Math.max(0, Math.min(10, Math.floor((collected / target) * 10)));
  return `${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)} ${Math.floor((collected / target) * 100)} %`;
}
