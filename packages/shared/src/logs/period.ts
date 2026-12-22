import type { LogGranularity, LogPeriod } from './contract.js';

const DAY_MS = 86_400_000;

export type ResolvedLogPeriod = {
  from: Date;
  to: Date;
  /** Période de même durée juste avant `from`. */
  previousFrom: Date;
  granularity: LogGranularity;
  days: number;
};

/** Jour, semaine ou mois selon la durée : ≤ 14 j, ≤ 90 j, au-delà. */
export function pickGranularity(days: number): LogGranularity {
  if (days <= 14) return 'day';
  if (days <= 90) return 'week';
  return 'month';
}

/**
 * Bornes réelles d'une période. `custom` sans bornes valides retombe sur 30 j ;
 * la durée est plafonnée à `maxDays` (conservation du serveur) en reculant `from`.
 */
export function resolveLogPeriod(period: LogPeriod, now: Date, maxDays: number): ResolvedLogPeriod {
  let to = now;
  let days = period.preset === 'custom' ? 0 : Number(period.preset);
  let from: Date;
  if (period.preset === 'custom') {
    const f = period.from ? new Date(period.from) : null;
    const t = period.to ? new Date(period.to) : null;
    if (f && t && !Number.isNaN(f.getTime()) && !Number.isNaN(t.getTime()) && f < t) {
      from = f;
      to = t > now ? now : t;
      days = Math.max(1, Math.ceil((to.getTime() - from.getTime()) / DAY_MS));
    } else {
      days = 30;
      from = new Date(now.getTime() - days * DAY_MS);
    }
  } else {
    from = new Date(now.getTime() - days * DAY_MS);
  }
  if (days > maxDays) {
    days = maxDays;
    from = new Date(to.getTime() - days * DAY_MS);
  }
  const span = to.getTime() - from.getTime();
  return { from, to, previousFrom: new Date(from.getTime() - span), granularity: pickGranularity(days), days };
}

/** Décalage (ms) de `timeZone` par rapport à l'UTC à l'instant `at`. */
function zoneOffsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - Math.floor(at.getTime() / 1000) * 1000;
}

/** Instant UTC du minuit local de la date (y, m, d) dans `timeZone`. */
function localMidnight(y: number, m: number, d: number, timeZone: string): Date {
  const guess = new Date(Date.UTC(y, m, d));
  return new Date(guess.getTime() - zoneOffsetMs(guess, timeZone));
}

/** Date locale (y, m0, d) de l'instant dans le fuseau. */
function localYmd(at: Date, timeZone: string): [number, number, number] {
  const local = new Date(at.getTime() + zoneOffsetMs(at, timeZone));
  return [local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()];
}

export type LogBucketSlot = { key: string; label: string; from: Date; to: Date };

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Découpe [from, to] en créneaux contigus alignés sur le minuit local
 * (lundi pour la semaine, le 1er pour le mois). Le premier et le dernier
 * créneau sont tronqués aux bornes demandées.
 */
export function buildLogBuckets(from: Date, to: Date, granularity: LogGranularity, timeZone = 'UTC'): LogBucketSlot[] {
  const [y, m, d] = localYmd(from, timeZone);
  let cy = y, cm = m, cd = d;
  if (granularity === 'week') {
    const dow = (new Date(Date.UTC(y, m, d)).getUTCDay() + 6) % 7; // lundi = 0
    cd = d - dow;
  } else if (granularity === 'month') {
    cd = 1;
  }
  const slots: LogBucketSlot[] = [];
  for (let guard = 0; guard < 400; guard++) {
    const start = localMidnight(cy, cm, cd, timeZone);
    if (start >= to) break;
    const next = new Date(Date.UTC(cy, cm, cd));
    if (granularity === 'day') next.setUTCDate(next.getUTCDate() + 1);
    else if (granularity === 'week') next.setUTCDate(next.getUTCDate() + 7);
    else next.setUTCMonth(next.getUTCMonth() + 1);
    const end = localMidnight(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate(), timeZone);
    const keyDate = new Date(Date.UTC(cy, cm, cd));
    const key = granularity === 'month'
      ? `${keyDate.getUTCFullYear()}-${pad(keyDate.getUTCMonth() + 1)}`
      : `${keyDate.getUTCFullYear()}-${pad(keyDate.getUTCMonth() + 1)}-${pad(keyDate.getUTCDate())}`;
    slots.push({ key, label: key, from: start < from ? from : start, to: end > to ? to : end });
    cy = next.getUTCFullYear(); cm = next.getUTCMonth(); cd = next.getUTCDate();
  }
  return slots;
}

/** Index du créneau contenant `at`, ou -1 (recherche linéaire : ≤ 400 créneaux). */
export function bucketIndexOf(slots: readonly LogBucketSlot[], at: Date): number {
  const t = at.getTime();
  return slots.findIndex((s) => t >= s.from.getTime() && t < s.to.getTime());
}

/** Valide un nom de fuseau IANA, sinon `UTC`. */
export function safeTimeZone(raw: string | null | undefined): string {
  if (!raw) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: raw });
    return raw;
  } catch {
    return 'UTC';
  }
}
