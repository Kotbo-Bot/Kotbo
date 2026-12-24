/**
 * Règles du centre de support : priorités, étiquettes, objectifs de service
 * (SLA), tour de parole et vues de la boîte de réception.
 *
 * Le vocabulaire suit celui des outils de support du marché (Zendesk, Front,
 * Intercom) : une vue est une file de travail filtrée, un SLA a une échéance
 * de première réponse et une de résolution, et chaque ticket est « en attente
 * du staff » ou « en attente du membre » selon qui a parlé en dernier.
 *
 * Fichier pur : aucun accès à la base, pour que les mêmes règles servent au
 * filtrage SQL, à l'affichage et aux tests.
 */
import type { Prisma } from '@prisma/client';

export const TICKET_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export function normalizePriority(value: unknown): TicketPriority | null {
  return typeof value === 'string' && (TICKET_PRIORITIES as readonly string[]).includes(value) ? value as TicketPriority : null;
}

export const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 30;

/** Étiquettes en minuscules, sans doublon, bornées en nombre et en longueur. */
export function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim().toLowerCase().replace(/\s+/g, '-').slice(0, MAX_TAG_LENGTH);
    if (tag && !tags.includes(tag)) tags.push(tag);
    if (tags.length >= MAX_TAGS) break;
  }
  return tags;
}

// ── Tour de parole ──────────────────────────────────────

export const ACTIVE_STATUSES = ['OPEN', 'CLAIMED'] as const;

export interface TurnFields {
  status: string;
  lastMemberMessageAt: Date | null;
  lastStaffMessageAt: Date | null;
}

/** À qui revient la parole sur un ticket en cours. */
export function waitingOn(ticket: TurnFields): 'staff' | 'member' | null {
  if (!(ACTIVE_STATUSES as readonly string[]).includes(ticket.status)) return null;
  if (!ticket.lastStaffMessageAt) return 'staff';
  if (ticket.lastMemberMessageAt && ticket.lastMemberMessageAt > ticket.lastStaffMessageAt) return 'staff';
  return 'member';
}

/**
 * Le staff doit-il être relancé ? Le membre attend depuis sa dernière prise de
 * parole (depuis l'ouverture si personne du staff n'a encore répondu), et une
 * seule relance part par attente : un message du membre après la relance en
 * ouvre une nouvelle.
 */
export function staffReminderDue(
  ticket: TurnFields & { createdAt: Date; staffReminderSentAt: Date | null },
  minutes: number,
  now: Date,
): boolean {
  if (waitingOn(ticket) !== 'staff') return false;
  const since = ticket.lastStaffMessageAt ? ticket.lastMemberMessageAt! : ticket.createdAt;
  if (ticket.staffReminderSentAt && ticket.staffReminderSentAt >= since) return false;
  return now.getTime() - since.getTime() >= minutes * 60_000;
}

// ── Objectifs de service ────────────────────────────────

export interface SlaConfig {
  firstResponseMinutes: number | null;
  resolutionHours: number | null;
}

export type SlaStatus = 'met' | 'breached' | 'running' | 'at_risk';

export interface SlaClock {
  status: SlaStatus;
  dueAt: string;
  completedAt: string | null;
}

export interface SlaFields extends TurnFields {
  createdAt: Date;
  firstResponseAt: Date | null;
  closedAt: Date | null;
}

/** Part du délai restante sous laquelle un ticket passe « à risque ». */
export const AT_RISK_SHARE = 0.25;

function clock(start: Date, budgetMs: number, completedAt: Date | null, active: boolean, now: Date): SlaClock | null {
  const due = new Date(start.getTime() + budgetMs);
  if (completedAt) {
    return { status: completedAt <= due ? 'met' : 'breached', dueAt: due.toISOString(), completedAt: completedAt.toISOString() };
  }
  // Fermé sans que l'échéance soit atteinte : rien à mesurer.
  if (!active) return null;
  const remaining = due.getTime() - now.getTime();
  const status: SlaStatus = remaining < 0 ? 'breached' : remaining < budgetMs * AT_RISK_SHARE ? 'at_risk' : 'running';
  return { status, dueAt: due.toISOString(), completedAt: null };
}

export interface TicketSla {
  firstResponse: SlaClock | null;
  resolution: SlaClock | null;
  /** L'état le plus grave des deux, pour la pastille de la liste. */
  worst: 'breached' | 'at_risk' | 'ok' | null;
}

export function computeSla(ticket: SlaFields, config: SlaConfig, now = new Date()): TicketSla {
  // Une demande en attente de validation, ou d'une place sur le serveur, n'a
  // pas encore commencé à compter : le staff n'a nulle part où répondre.
  if (ticket.status === 'PENDING' || ticket.status === 'QUEUED' || ticket.status === 'REJECTED') return { firstResponse: null, resolution: null, worst: null };
  const active = (ACTIVE_STATUSES as readonly string[]).includes(ticket.status);

  const firstResponse = config.firstResponseMinutes
    ? clock(ticket.createdAt, config.firstResponseMinutes * 60_000, ticket.firstResponseAt, active, now)
    : null;
  const resolution = config.resolutionHours
    ? clock(ticket.createdAt, config.resolutionHours * 3_600_000, ticket.closedAt, active, now)
    : null;

  const statuses = [firstResponse?.status, resolution?.status];
  const worst = statuses.includes('breached') ? 'breached'
    : statuses.includes('at_risk') ? 'at_risk'
      : statuses.some(Boolean) ? 'ok'
        : null;
  return { firstResponse, resolution, worst };
}

export interface SlaAlert {
  stage: 'warn' | 'breach';
  kind: 'first_response' | 'resolution';
}

/** Un dépassement plus ancien n'est plus signalé : activer les alertes ne doit pas réveiller tout l'arriéré. */
export const SLA_BREACH_ALERT_WINDOW_MS = 24 * 3_600_000;

/**
 * Alerte à envoyer maintenant, ou `null`. Un palier ne part qu'une fois par ticket ;
 * un dépassement déjà constaté (réponse tardive) ne compte pas, seul celui qui court.
 */
export function slaAlertDue(
  sla: TicketSla,
  ticket: { slaWarnedAt: Date | null; slaBreachedAt: Date | null },
  now = new Date(),
): SlaAlert | null {
  if (ticket.slaBreachedAt) return null;
  const clocks = [['first_response', sla.firstResponse], ['resolution', sla.resolution]] as const;
  for (const [kind, c] of clocks) {
    if (c?.status === 'breached' && !c.completedAt && now.getTime() - new Date(c.dueAt).getTime() <= SLA_BREACH_ALERT_WINDOW_MS) {
      return { stage: 'breach', kind };
    }
  }
  if (ticket.slaWarnedAt) return null;
  for (const [kind, c] of clocks) if (c?.status === 'at_risk') return { stage: 'warn', kind };
  return null;
}

/** Priorité au cran supérieur, plafonnée à URGENT. */
export function raisePriority(priority: string): TicketPriority {
  const index = TICKET_PRIORITIES.indexOf(normalizePriority(priority) ?? 'NORMAL');
  return TICKET_PRIORITIES[Math.min(index + 1, TICKET_PRIORITIES.length - 1)]!;
}

/**
 * Celui qui a le moins de tickets en cours ; à charge égale, le tirage départage
 * pour ne pas toujours charger le même. `null` sans candidat.
 */
export function pickAssignee(candidates: string[], load: Map<string, number>, random: () => number = Math.random): string | null {
  if (candidates.length === 0) return null;
  const least = Math.min(...candidates.map((id) => load.get(id) ?? 0));
  const tied = candidates.filter((id) => (load.get(id) ?? 0) === least);
  return tied[Math.floor(random() * tied.length)] ?? null;
}

export const APPROVALS_MAX = 3;

/** Nombre d'accords exigés, ramené à 1..3 : une valeur absurde ne doit jamais bloquer toutes les demandes. */
export function normalizeApprovalsRequired(value: unknown): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(APPROVALS_MAX, Math.max(1, n)) : 1;
}

/** La demande a ses accords : des personnes distinctes, au moins autant que le serveur en exige. */
export function approvalsComplete(approvedBy: string[], required: number): boolean {
  return new Set(approvedBy).size >= normalizeApprovalsRequired(required);
}

// ── Vues de la boîte de réception ───────────────────────

export const INBOX_VIEWS = ['open', 'unassigned', 'mine', 'waiting_staff', 'breached', 'pending', 'closed', 'all'] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

export function normalizeView(value: unknown): InboxView {
  return typeof value === 'string' && (INBOX_VIEWS as readonly string[]).includes(value) ? value as InboxView : 'open';
}

/**
 * Filtre SQL d'une vue. `staffTurnField` est la référence de colonne Prisma
 * vers `lastStaffMessageAt`, nécessaire pour comparer deux colonnes entre
 * elles ; le service la fournit, les tests passent une valeur factice.
 */
export function viewWhere(
  view: InboxView,
  ctx: { guildId: string; userId: string; now: Date; sla: SlaConfig; staffTurnField: unknown },
): Prisma.TicketWhereInput | null {
  const base: Prisma.TicketWhereInput = { guildId: ctx.guildId };
  const active: Prisma.TicketWhereInput = { status: { in: [...ACTIVE_STATUSES] } };
  switch (view) {
    case 'open':
      return { ...base, ...active };
    case 'unassigned':
      return { ...base, status: 'OPEN', claimedById: null };
    case 'mine':
      return { ...base, ...active, claimedById: ctx.userId };
    case 'waiting_staff':
      return {
        ...base,
        ...active,
        OR: [
          { lastStaffMessageAt: null },
          { lastMemberMessageAt: { gt: ctx.staffTurnField as Date } },
        ],
      };
    case 'breached': {
      const clauses: Prisma.TicketWhereInput[] = [];
      if (ctx.sla.firstResponseMinutes) {
        clauses.push({ firstResponseAt: null, createdAt: { lt: new Date(ctx.now.getTime() - ctx.sla.firstResponseMinutes * 60_000) } });
      }
      if (ctx.sla.resolutionHours) {
        clauses.push({ createdAt: { lt: new Date(ctx.now.getTime() - ctx.sla.resolutionHours * 3_600_000) } });
      }
      // Sans objectif configuré, la vue n'a pas de sens : elle reste vide.
      if (clauses.length === 0) return null;
      return { ...base, ...active, OR: clauses };
    }
    case 'pending':
      return { ...base, status: 'PENDING' };
    case 'closed':
      return { ...base, status: { in: ['CLOSED', 'ARCHIVED'] } };
    case 'all':
      return base;
  }
}
