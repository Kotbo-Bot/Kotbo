/** Compteurs, calendrier et sanctions en cours, calculés à partir de la liste déjà chargée. */

export type SanctionKind = 'warn' | 'mute' | 'kick' | 'ban';

export const SANCTION_KINDS: Record<SanctionKind, readonly string[]> = {
  warn: ['WARN'],
  mute: ['TIMEOUT'],
  kick: ['KICK'],
  ban: ['BAN', 'TEMP_BAN'],
};

type Dated = { createdAt: string; type: string };

export function sanctionKind(type: string): SanctionKind | null {
  return (Object.keys(SANCTION_KINDS) as SanctionKind[]).find((kind) => SANCTION_KINDS[kind].includes(type)) ?? null;
}

/** Jour local au format `AAAA-MM-JJ` : la clé du calendrier. */
export function dayKey(value: string | number | Date): string {
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function shiftDay(key: string, delta: number): string {
  const [year, month, day] = key.split('-').map(Number);
  return dayKey(new Date(year, month - 1, day + delta));
}

function countByDay(list: Dated[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of list) {
    const key = dayKey(entry.createdAt);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Nombre de sanctions par jour, du plus ancien au plus récent, et écart entre les deux moitiés. */
export function dailySeries(list: Dated[], days = 30, now = new Date()): { values: number[]; trend: number } {
  const counts = countByDay(list);
  const today = dayKey(now);
  const values = Array.from({ length: days }, (_, i) => counts.get(shiftDay(today, i - days + 1)) ?? 0);
  const half = Math.floor(days / 2);
  const sum = (part: number[]) => part.reduce((total, n) => total + n, 0);
  return { values, trend: sum(values.slice(-half)) - sum(values.slice(0, half)) };
}

/** Cases d'un mois, lundi en premier ; `null` pour les cases avant le 1er. */
export function monthCells(list: Dated[], month: Date): ({ key: string; day: number; count: number } | null)[] {
  const counts = countByDay(list);
  const year = month.getFullYear();
  const index = month.getMonth();
  const blanks = (new Date(year, index, 1).getDay() + 6) % 7;
  const length = new Date(year, index + 1, 0).getDate();
  const cells = Array.from({ length }, (_, i) => {
    const key = dayKey(new Date(year, index, i + 1));
    return { key, day: i + 1, count: counts.get(key) ?? 0 };
  });
  return [...Array<null>(blanks).fill(null), ...cells];
}

type Temporary = Dated & { status: string; archivedAt?: string | null; durationSeconds: number | null; expiresAt?: string | null };

/** Mutes et bans temporaires encore en cours, le plus proche de sa fin en premier. */
export function activeTemporary<T extends Temporary>(list: T[], now = Date.now()) {
  return list
    .flatMap((entry) => {
      if (entry.status !== 'ACTIVE' || entry.archivedAt || !['TIMEOUT', 'TEMP_BAN'].includes(entry.type)) return [];
      const start = new Date(entry.createdAt).getTime();
      const end = entry.expiresAt ? new Date(entry.expiresAt).getTime() : start + (entry.durationSeconds ?? 0) * 1000;
      if (end <= now) return [];
      return [{ entry, end, left: end - now, share: Math.min(1, (end - now) / (end - start)) }];
    })
    .sort((a, b) => a.end - b.end);
}
