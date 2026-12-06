/**
 * Calcul du Wrapped staff d'un serveur : bilan d'équipe et une fiche par membre du staff actuel. Les anciens
 * membres du staff ne sont pas couverts (comportement des cascades, décision produit non tranchée).
 * Le filtrage par demandeur (sa fiche seulement, ou tout pour un admin) se fait à la lecture.
 */
import type { Client } from 'discord.js';
import {
  WRAPPED_SLIDE_PRIORITY,
  type WrappedPerson,
  type WrappedSlideOf,
  type WrappedStaffSheet,
  type WrappedStaffSnapshot,
  type WrappedStaffTeamSlides,
} from '@kotbo/contracts';
import { prismaRead } from '../../utils/db.js';
import { buildMeta, loadGuildContext, resolvePeople, windowFor, type WrappedWindow } from './wrappedContext.js';
import { median, percentOf, selectSlides } from './wrappedRules.js';
import { staffOnly } from '../staff/staffScope.js';

type TeamSlide = WrappedSlideOf<WrappedStaffTeamSlides>;

const slide = <K extends keyof WrappedStaffTeamSlides & string>(id: K, data: WrappedStaffTeamSlides[K]): TeamSlide =>
  ({ id, priority: WRAPPED_SLIDE_PRIORITY.staff[id], data }) as TeamSlide;

const DAY_MS = 86_400_000;
const absenceDays = (row: { startDate: Date; endDate: Date | null }) =>
  Math.max(1, Math.ceil(((row.endDate ?? row.startDate).getTime() - row.startDate.getTime()) / DAY_MS));
const minutesOf = (row: { createdAt: Date; firstResponseAt: Date | null }) =>
  row.firstResponseAt ? (row.firstResponseAt.getTime() - row.createdAt.getTime()) / 60_000 : null;

export async function computeStaffSnapshot(client: Client, guildId: string, asOf: Date): Promise<WrappedStaffSnapshot> {
  const window = windowFor(asOf);
  const ctx = await loadGuildContext(client, guildId);
  const range = { gte: new Date(`${window.from}T00:00:00Z`), lte: new Date(`${window.to}T23:59:59Z`) };
  const dateKey = { gte: window.from, lte: window.to };

  const staff = await prismaRead.staffMember.findMany({
    where: { guildId, ...(await staffOnly(guildId)) },
    select: { id: true, userId: true },
  });
  const staffIds = new Map(staff.map((member) => [member.id, member.userId]));
  const people = await resolvePeople(client, guildId, staff.map((member) => member.userId));
  const personOf = (userId: string): WrappedPerson => people.get(userId) ?? { userId, displayName: null, avatarUrl: null };

  const [tickets, sanctions, changes, absences, tasks, meetings, presences, periods, poles] = await Promise.all([
    ctx.modules.tickets
      ? prismaRead.ticket.findMany({
        where: { guildId, createdAt: range },
        select: { createdAt: true, firstResponseAt: true, firstResponderId: true, claimedById: true, closedById: true, status: true, closedAt: true },
      })
      : [],
    prismaRead.sanction.findMany({
      where: { guildId, createdAt: range },
      select: { moderatorUserId: true, archivedAt: true },
    }),
    prismaRead.staffGradeChange.findMany({ where: { guildId, dateKey }, orderBy: { dateKey: 'asc' } }),
    ctx.modules.absences
      ? prismaRead.staffAbsence.findMany({
        where: { guildId, isVoid: false, status: { in: ['APPROVED', 'ENDED'] }, startDate: range },
        select: { staffUserId: true, startDate: true, endDate: true, type: true, createdAt: true },
      })
      : [],
    prismaRead.staffTask.findMany({ where: { guildId, createdAt: range }, select: { status: true } }),
    prismaRead.staffMeeting.findMany({ where: { guildId, scheduledAt: range, status: { not: 'CANCELED' } }, select: { id: true } }).catch(() => []),
    prismaRead.staffMeetingPresence.findMany({ where: { meeting: { guildId, scheduledAt: range } }, select: { status: true } }).catch(() => []),
    ctx.modules.tutoring
      ? prismaRead.testingPeriod.count({ where: { guildId, status: 'PASSED', endDate: range } })
      : 0,
    prismaRead.staffHierarchy.count({ where: { guildId, isStaff: true } }),
  ]);

  // --- fiches individuelles
  const sheets: Record<string, WrappedStaffSheet> = {};
  const ticketCount = new Map<string, number>();
  const delays = new Map<string, number[]>();
  const allDelays: number[] = [];
  const monthDelays: number[][] = Array.from({ length: 12 }, () => []);
  for (const ticket of tickets) {
    const handlers = new Set([ticket.claimedById, ticket.closedById, ticket.firstResponderId].filter((id): id is string => !!id));
    for (const id of handlers) ticketCount.set(id, (ticketCount.get(id) ?? 0) + 1);
    const minutes = minutesOf(ticket);
    if (minutes !== null) {
      allDelays.push(minutes);
      monthDelays[ticket.createdAt.getUTCMonth()]!.push(minutes);
      if (ticket.firstResponderId) delays.set(ticket.firstResponderId, [...(delays.get(ticket.firstResponderId) ?? []), minutes]);
    }
  }
  const sanctionBy = new Map<string, { total: number; overturned: number }>();
  for (const sanction of sanctions) {
    const entry = sanctionBy.get(sanction.moderatorUserId) ?? { total: 0, overturned: 0 };
    entry.total += 1;
    // Approximation : une sanction archivée (annulée) compte comme annulée en appel.
    if (sanction.archivedAt) entry.overturned += 1;
    sanctionBy.set(sanction.moderatorUserId, entry);
  }
  const lastChange = new Map<string, { toGrade: string; date: string }>();
  for (const change of changes) {
    if (change.fromGrade && change.toGrade) lastChange.set(change.userId, { toGrade: change.toGrade, date: change.dateKey });
  }
  const absenceBy = new Map<string, typeof absences>();
  for (const absence of absences) {
    const userId = staffIds.get(absence.staffUserId);
    if (userId) absenceBy.set(userId, [...(absenceBy.get(userId) ?? []), absence]);
  }

  for (const member of staff) {
    const userId = member.userId;
    const own = absenceBy.get(userId) ?? [];
    const med = median(delays.get(userId) ?? []);
    sheets[userId] = {
      person: personOf(userId),
      ticketsHandled: ticketCount.get(userId) ?? 0,
      firstResponseMedianMinutes: med === null ? null : Math.max(1, Math.round(med)),
      sanctions: sanctionBy.get(userId)?.total ?? 0,
      sanctionsOverturned: sanctionBy.get(userId)?.overturned ?? 0,
      promotion: lastChange.get(userId) ?? null,
      absences: { count: own.length, days: own.reduce((total, row) => total + absenceDays(row), 0) },
      absencesDetail: own.map((row) => ({ from: row.startDate.toISOString().slice(0, 10), to: row.endDate?.toISOString().slice(0, 10) ?? null, type: row.type })),
    };
  }

  // --- bilan d'équipe
  const candidates: TeamSlide[] = [];
  const resolved = tickets.filter((ticket) => ticket.closedAt && (ticket.status === 'CLOSED' || String(ticket.status) === 'ARCHIVED')).length;
  candidates.push(slide('teamReport', {
    ticketsResolved: resolved, sanctions: sanctions.length, staffCount: staff.length, poles,
  }));
  const overall = median(allDelays);
  if (ctx.modules.tickets && overall !== null) {
    candidates.push(slide('firstResponse', {
      medianMinutes: Math.max(1, Math.round(overall)),
      previousYearMedianMinutes: null,
      months: monthDelays.map((values) => { const m = median(values); return m === null ? null : Math.max(1, Math.round(m)); }),
    }));
  }
  const promoted = [...lastChange.entries()];
  if (promoted.length > 0) {
    candidates.push(slide('promotions', {
      items: promoted.map(([userId, value]) => ({ ...personOf(userId), grade: value.toGrade, date: value.date }))
        .filter((item) => item.displayName !== null),
    }));
  }
  if (ctx.modules.absences && absences.length > 0) {
    const planned = absences.filter((row) => row.startDate.getTime() >= row.createdAt.getTime()).length;
    candidates.push(slide('absences', {
      count: absences.length, days: absences.reduce((total, row) => total + absenceDays(row), 0), plannedPercent: percentOf(planned, absences.length),
    }));
  }
  const arrivals = changes.filter((change) => !change.fromGrade && change.toGrade && staffIds.has(change.userId));
  if (arrivals.length > 0 || periods > 0) {
    candidates.push(slide('arrivals', {
      people: arrivals.map((change) => personOf(change.userId)).filter((p) => p.displayName !== null),
      tutoringsDone: periods,
      missionsDone: 0,
    }));
  }
  const present = presences.filter((row) => row.status === 'PRESENT').length;
  if (tasks.length + meetings.length > 0) {
    candidates.push(slide('meetingsTasks', {
      tasksDone: tasks.filter((task) => task.status === 'COMPLETED').length,
      tasksOpen: tasks.filter((task) => task.status !== 'COMPLETED').length,
      meetings: meetings.length,
      attendancePercent: presences.length ? percentOf(present, presences.length) : null,
    }));
  }
  // MVP : le membre avec le plus de tickets traités ; seulement si l'équipe compte au moins 3 personnes.
  const mvp = Object.values(sheets).sort((a, b) => b.ticketsHandled - a.ticketsHandled)[0];
  if (staff.length >= 3 && mvp && mvp.ticketsHandled > 0 && mvp.person.displayName) {
    candidates.push(slide('mvp', { person: mvp.person, tickets: mvp.ticketsHandled, firstResponseMedianMinutes: mvp.firstResponseMedianMinutes }));
  }

  const { kept, dropped } = selectSlides(candidates);
  return {
    meta: buildMeta({ kind: 'staff', guildId, userId: null, window: window as WrappedWindow, timezone: ctx.timezone }),
    guild: ctx.info,
    slides: kept,
    dropped: dropped.map((entry) => entry.id),
    sheets,
  };
}
