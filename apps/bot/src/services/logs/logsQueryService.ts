/**
 * Lecture agrégée du journal d'audit (`DashboardAuditLog`) pour la page
 * Journaux : activité par créneau, liste à curseur. Les agrégats se font en SQL
 * (jamais de chargement des lignes en mémoire).
 *
 * Source `staff` = actions du dashboard (`eventType <> 'Discord'`), source
 * `discord` = évènements Discord (`eventType = 'Discord'`).
 */
import { Prisma } from '@prisma/client';
import {
  buildLogBuckets,
  decodeTimeCursor,
  encodeTimeCursor,
  isSensitiveLogAction,
  resolveLogPeriod,
  type LogActivityResponse,
  type LogAuditEntry,
  type LogEntriesResponse,
  type LogFilters,
  type LogPeriod,
  type LogSource,
} from '@kotbo/shared';
import { prismaRead } from '../../utils/db.js';

const DAY_MS = 86_400_000;
const SNOWFLAKE = /^\d{5,25}$/;
const MAX_ITEMS = 50;
const MAX_TEXT = 100;

/** Conservation maximale interrogeable (le journal n'est pas purgé : plafond de sûreté). */
export const LOG_MAX_RETENTION_DAYS = 365;

const escapeLike = (value: string) => value.replace(/[%_\\]/g, (ch) => `\\${ch}`);

/** Liste de valeurs de requête : répétées ou séparées par des virgules, dédoublonnées et bornées. */
export function parseList(raw: string[] | undefined, validate?: (v: string) => boolean): string[] {
  const out = new Set<string>();
  for (const part of raw ?? []) {
    for (const item of part.split(',')) {
      const value = item.trim().slice(0, MAX_TEXT);
      if (value && (!validate || validate(value))) out.add(value);
      if (out.size >= MAX_ITEMS) return [...out];
    }
  }
  return [...out];
}

export function parseLogFilters(get: (key: string) => string[] | undefined, q: string | undefined): LogFilters {
  return {
    who: parseList(get('who')),
    module: parseList(get('module')),
    channel: parseList(get('channel'), (v) => SNOWFLAKE.test(v)),
    q: (q ?? '').trim().slice(0, MAX_TEXT),
  };
}

/** `preset=7|30|90|custom&from&to` -> période (préréglage inconnu = 30). */
export function parseLogPeriod(preset: string | undefined, from: string | undefined, to: string | undefined): LogPeriod {
  if (preset === 'custom') return { preset: 'custom', from, to };
  if (preset === '7' || preset === '30' || preset === '90') return { preset };
  return { preset: '30' };
}

export function parseLogSource(raw: string | undefined): LogSource | null {
  return raw === 'staff' || raw === 'discord' ? raw : null;
}

/** Le même filtre, en clause Prisma (liste) ... */
export function auditWhere(guildId: string, source: LogSource, filters: LogFilters, from: Date, to: Date): Prisma.DashboardAuditLogWhereInput {
  const and: Prisma.DashboardAuditLogWhereInput[] = [];
  if (filters.who.length) {
    and.push({
      OR: filters.who.map((w) => SNOWFLAKE.test(w)
        ? { user: { contains: `(${w})` } }
        : { user: { contains: w, mode: 'insensitive' as const } }),
    });
  }
  if (filters.module.length) and.push({ module: { in: filters.module } });
  if (filters.channel.length) and.push({ channelId: { in: filters.channel } });
  if (filters.q) {
    const contains = { contains: filters.q, mode: 'insensitive' as const };
    and.push({ OR: [{ action: contains }, { details: contains }, { user: contains }, { module: contains }, { context: contains }] });
  }
  return {
    guildId,
    eventType: source === 'discord' ? 'Discord' : { not: 'Discord' },
    dateIso: { gte: from, lt: to },
    AND: and,
  };
}

/** ... et en fragment SQL (agrégats). Garder les deux synchronisés. */
export function auditWhereSql(guildId: string, source: LogSource, filters: LogFilters, from: Date, to: Date): Prisma.Sql {
  const parts: Prisma.Sql[] = [
    Prisma.sql`"guildId" = ${guildId}`,
    source === 'discord' ? Prisma.sql`"eventType" = 'Discord'` : Prisma.sql`"eventType" <> 'Discord'`,
    Prisma.sql`"dateIso" >= ${from} AND "dateIso" < ${to}`,
  ];
  if (filters.who.length) {
    parts.push(Prisma.sql`(${Prisma.join(filters.who.map((w) => SNOWFLAKE.test(w)
      ? Prisma.sql`"user" LIKE ${`%(${escapeLike(w)})%`}`
      : Prisma.sql`"user" ILIKE ${`%${escapeLike(w)}%`}`), ' OR ')})`);
  }
  if (filters.module.length) parts.push(Prisma.sql`"module" IN (${Prisma.join(filters.module)})`);
  if (filters.channel.length) parts.push(Prisma.sql`"channelId" IN (${Prisma.join(filters.channel)})`);
  if (filters.q) {
    const like = `%${escapeLike(filters.q)}%`;
    parts.push(Prisma.sql`("action" ILIKE ${like} OR "details" ILIKE ${like} OR "user" ILIKE ${like} OR "module" ILIKE ${like} OR "context" ILIKE ${like})`);
  }
  return Prisma.join(parts, ' AND ');
}

type BucketRow = { key: string; module: string; n: number };

export async function computeLogActivity(input: {
  guildId: string;
  source: LogSource;
  filters: LogFilters;
  period: LogPeriod;
  timeZone: string;
  now?: Date;
}): Promise<LogActivityResponse> {
  const { guildId, source, filters, timeZone } = input;
  const range = resolveLogPeriod(input.period, input.now ?? new Date(), LOG_MAX_RETENTION_DAYS);
  const { from, to, previousFrom, granularity } = range;
  const where = auditWhereSql(guildId, source, filters, from, to);
  // dateIso est stocké en UTC sans fuseau : on le lit en heure locale du demandeur.
  const local = Prisma.sql`(("dateIso" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone})`;
  const keyFormat = granularity === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD';

  const [rows, hours, people, previousTotal] = await Promise.all([
    prismaRead.$queryRaw<BucketRow[]>`
      SELECT to_char(date_trunc(${granularity}, ${local}), ${keyFormat}) AS key, "module" AS module, COUNT(*)::int AS n
        FROM "dashboard_audit_logs" WHERE ${where} GROUP BY 1, 2`,
    prismaRead.$queryRaw<Array<{ h: number; n: number }>>`
      SELECT EXTRACT(HOUR FROM ${local})::int AS h, COUNT(*)::int AS n
        FROM "dashboard_audit_logs" WHERE ${where} GROUP BY 1`,
    prismaRead.$queryRaw<Array<{ n: number }>>`
      SELECT COUNT(DISTINCT "user")::int AS n FROM "dashboard_audit_logs" WHERE ${where}`,
    prismaRead.dashboardAuditLog.count({ where: auditWhere(guildId, source, filters, previousFrom, from) }),
  ]);

  const slots = buildLogBuckets(from, to, granularity, timeZone);
  const byKey = new Map(slots.map((s) => [s.key, { count: 0, top: null as string | null, topCount: 0 }]));
  for (const row of rows) {
    const bucket = byKey.get(row.key);
    if (!bucket) continue; // créneau hors bornes (arrondi de fuseau en bord de période)
    bucket.count += row.n;
    if (row.n > bucket.topCount) { bucket.top = row.module; bucket.topCount = row.n; }
  }
  const buckets = slots.map((s) => {
    const b = byKey.get(s.key)!;
    return { key: s.key, label: s.label, from: s.from.toISOString(), to: s.to.toISOString(), count: b.count, topModule: b.top };
  });
  const total = buckets.reduce((sum, b) => sum + b.count, 0);
  const peak = buckets.reduce<typeof buckets[number] | null>((best, b) => (b.count > (best?.count ?? 0) ? b : best), null);
  const peakHour = hours.reduce<{ h: number; n: number } | null>((best, r) => (r.n > (best?.n ?? 0) ? r : best), null);
  const spanDays = Math.max(1, (to.getTime() - from.getTime()) / DAY_MS);

  return {
    buckets,
    granularity,
    total,
    previousTotal,
    people: people[0]?.n ?? 0,
    peakBucketKey: peak?.key ?? null,
    peakHour: peakHour?.h ?? null,
    averagePerDay: Math.round((total / spanDays) * 10) / 10,
  };
}

type AuditRow = {
  id: string; user: string; action: string; context: string; module: string;
  eventType: string; details: string; dateIso: Date; channelId: string | null;
};

/** Grade cité par une entrée « staff » : le journal n'écrit que son nom. */
export function gradeNameOf(details: string): string | null {
  return (/^Grade changé pour [^:]+: (.+)$/.exec(details) ?? /^Nouveau membre staff: .*\(([^()]+)\) \(Tutorat: /.exec(details))?.[1]?.trim() ?? null;
}

/** Ajoute à chaque entrée de grade le rôle Discord lié, pour ouvrir sa fiche. */
export async function withGradeRoles<T extends object>(guildId: string, entries: T[], textOf: (entry: T) => string | null): Promise<Array<T & { roleIds?: string[] }>> {
  const gradeOf = (entry: T) => gradeNameOf(textOf(entry) ?? '');
  const names = [...new Set(entries.map(gradeOf).filter((n): n is string => !!n))];
  if (!names.length) return entries;
  const grades = await prismaRead.staffRole.findMany({
    where: { guildId, name: { in: names }, discordRoleId: { not: null } },
    select: { name: true, discordRoleId: true },
  });
  const roleOf = new Map(grades.map((g) => [g.name, g.discordRoleId!]));
  return entries.map((e) => {
    const roleId = roleOf.get(gradeOf(e) ?? '');
    return roleId ? { ...e, roleIds: [roleId] } : e;
  });
}

/**
 * Une action constatée sur Discord ne nomme son auteur que par son pseudo : sans
 * identifiant, la page n'a ni photo ni fiche. On le rajoute sous la forme `pseudo (id)`.
 */
export async function withActorIds<T extends { user: string }>(guildId: string, entries: T[]): Promise<T[]> {
  const names = [...new Set(entries.map((e) => e.user).filter((u) => !/\d{15,25}/.test(u)))];
  if (!names.length) return entries;
  const profiles = await prismaRead.memberProfile.findMany({
    where: { guildId, username: { in: names } },
    select: { userId: true, username: true },
  });
  const idOf = new Map<string | null, string>(profiles.map((p) => [p.username, p.userId]));
  return entries.map((e) => {
    const id = idOf.get(e.user);
    return id ? { ...e, user: `${e.user} (${id})` } : e;
  });
}

export function toLogEntry(row: AuditRow): LogAuditEntry {
  return {
    id: row.id,
    user: row.user,
    action: row.action,
    context: row.context,
    module: row.module,
    eventType: row.eventType,
    source: row.eventType === 'Discord' ? 'discord' : 'dashboard',
    details: row.details,
    dateIso: row.dateIso.toISOString(),
    channelId: row.channelId,
    sensitive: isSensitiveLogAction(row),
  };
}

/** Page de journal, du plus récent au plus ancien, reprise par curseur (date + id). */
export async function listLogEntries(input: {
  guildId: string;
  source: LogSource;
  filters: LogFilters;
  period: LogPeriod;
  cursor?: string;
  limit: number;
  now?: Date;
}): Promise<LogEntriesResponse> {
  const { from, to } = resolveLogPeriod(input.period, input.now ?? new Date(), LOG_MAX_RETENTION_DAYS);
  const base = auditWhere(input.guildId, input.source, input.filters, from, to);
  const decoded = input.cursor ? decodeTimeCursor(input.cursor) : null;
  if (input.cursor && !decoded) return { entries: [], nextCursor: null };
  const where: Prisma.DashboardAuditLogWhereInput = decoded
    ? { ...base, AND: [...(base.AND as Prisma.DashboardAuditLogWhereInput[]), {
        OR: [{ dateIso: { lt: decoded.createdAt } }, { dateIso: decoded.createdAt, id: { lt: decoded.id } }],
      }] }
    : base;
  const rows = await prismaRead.dashboardAuditLog.findMany({
    where,
    orderBy: [{ dateIso: 'desc' }, { id: 'desc' }],
    take: input.limit + 1,
  });
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    entries: await withActorIds(input.guildId, await withGradeRoles(input.guildId, page.map(toLogEntry), (e) => e.details)),
    nextCursor: rows.length > input.limit && last ? encodeTimeCursor(last.dateIso, last.id) : null,
  };
}
