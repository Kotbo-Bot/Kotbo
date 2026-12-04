/**
 * Règles des événements saisonniers (calendrier de l'avent, chasse aux œufs),
 * partagées entre le bot et le dashboard : un réglage refusé par l'API l'est
 * aussi dans le formulaire, et le calcul du « jour » ou de l'œuf suivant reste
 * vérifiable sans base ni Discord.
 *
 * Les réglages vivent dans `Event.config` : ce sont deux types d'événement de
 * plus, avec le même cycle brouillon → en cours → terminé que les autres.
 */

export type SeasonalEventType = 'ADVENT' | 'EGG_HUNT';
export const SEASONAL_EVENT_TYPES: readonly SeasonalEventType[] = ['ADVENT', 'EGG_HUNT'];

export function isSeasonalEventType(type: unknown): type is SeasonalEventType {
  return type === 'ADVENT' || type === 'EGG_HUNT';
}

/** Ce que rapporte une case ou un œuf. Pièces = solde RPG, XP = XP de niveau. */
export type SeasonalRewardType = 'COINS' | 'XP';

export const SEASONAL_AMOUNT_MAX = 100_000;
export const ADVENT_DAYS_RANGE = { min: 1, max: 31 } as const;
export const ADVENT_MESSAGE_MAX = 500;
export const EGGS_PER_DAY_RANGE = { min: 1, max: 96 } as const;
export const EGG_LIFETIME_RANGE = { min: 5, max: 1440 } as const;
export const EGG_CHANNELS_MAX = 10;
export const EGG_HUNT_MAX_DAYS = 31;

export interface AdventConfig {
  /** Jour de la case 1, au format AAAA-MM-JJ, lu dans le fuseau du serveur. */
  startDate: string;
  days: number;
  rewardType: SeasonalRewardType;
  dailyAmount: number;
  /** Dernière case : la grosse surprise. */
  finalAmount: number;
  /** Rôle donné à qui ouvre toutes les cases. */
  completionRoleId: string | null;
  /** Mot affiché à l'ouverture de chaque case, dans l'ordre. Vide = rien. */
  messages: string[];
}

export interface EggHuntConfig {
  startAt: string;
  endAt: string;
  channelIds: string[];
  eggsPerDay: number;
  /** Un œuf non trouvé passé ce délai s'envole : son message est retiré. */
  eggLifetimeMinutes: number;
  rewardType: SeasonalRewardType;
  amount: number;
  /** Chance en % qu'un œuf soit doré. */
  goldenChance: number;
  goldenMultiplier: number;
  /** Œufs à trouver pour le rôle de fin. 0 = pas d'objectif. */
  goalEggs: number;
  goalRoleId: string | null;
}

const SNOWFLAKE = /^\d{17,20}$/;
const DAY = 86_400_000;

function int(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function snowflake(value: unknown): string | null {
  return typeof value === 'string' && SNOWFLAKE.test(value) ? value : null;
}

function rewardType(value: unknown): SeasonalRewardType {
  return value === 'XP' ? 'XP' : 'COINS';
}

function isoDay(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : null;
}

function isoInstant(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Dimanche de Pâques (calendrier grégorien, algorithme de Meeus/Jones/Butcher). Mois 1-12. */
export function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

function easterUtc(year: number): number {
  const { month, day } = easterSunday(year);
  return Date.UTC(year, month - 1, day);
}

/** Prochain mois de décembre qui n'est pas encore passé (le 25 compris). */
export function defaultAdventConfig(now: Date = new Date()): AdventConfig {
  const year = now.getUTCMonth() === 11 && now.getUTCDate() > 25 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  return {
    startDate: `${year}-12-01`,
    days: 24,
    rewardType: 'COINS',
    dailyAmount: 50,
    finalAmount: 500,
    completionRoleId: null,
    messages: [],
  };
}

/** Du vendredi saint au lundi de Pâques, ceux de cette année s'ils ne sont pas passés. */
export function defaultEggHuntConfig(now: Date = new Date()): EggHuntConfig {
  let year = now.getUTCFullYear();
  if (easterUtc(year) + 2 * DAY <= now.getTime()) year += 1;
  const easter = easterUtc(year);
  return {
    startAt: new Date(easter - 2 * DAY).toISOString(),
    endAt: new Date(easter + 2 * DAY - 60_000).toISOString(),
    channelIds: [],
    eggsPerDay: 12,
    eggLifetimeMinutes: 30,
    rewardType: 'COINS',
    amount: 25,
    goldenChance: 5,
    goldenMultiplier: 5,
    goalEggs: 0,
    goalRoleId: null,
  };
}

export function normalizeAdventConfig(raw: unknown, now: Date = new Date()): AdventConfig {
  const base = defaultAdventConfig(now);
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const days = int(src.days, ADVENT_DAYS_RANGE.min, ADVENT_DAYS_RANGE.max, base.days);
  const messages = Array.isArray(src.messages)
    ? src.messages.slice(0, days).map((msg) => (typeof msg === 'string' ? msg.trim().slice(0, ADVENT_MESSAGE_MAX) : ''))
    : [];
  return {
    startDate: isoDay(src.startDate) ?? base.startDate,
    days,
    rewardType: rewardType(src.rewardType),
    dailyAmount: int(src.dailyAmount, 0, SEASONAL_AMOUNT_MAX, base.dailyAmount),
    finalAmount: int(src.finalAmount, 0, SEASONAL_AMOUNT_MAX, base.finalAmount),
    completionRoleId: snowflake(src.completionRoleId),
    messages,
  };
}

export function normalizeEggHuntConfig(raw: unknown, now: Date = new Date()): EggHuntConfig {
  const base = defaultEggHuntConfig(now);
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const start = isoInstant(src.startAt) ?? new Date(base.startAt);
  let end = isoInstant(src.endAt) ?? new Date(start.getTime() + (Date.parse(base.endAt) - Date.parse(base.startAt)));
  if (end.getTime() <= start.getTime()) end = new Date(start.getTime() + DAY);
  if (end.getTime() - start.getTime() > EGG_HUNT_MAX_DAYS * DAY) end = new Date(start.getTime() + EGG_HUNT_MAX_DAYS * DAY);
  const channelIds = Array.isArray(src.channelIds)
    ? [...new Set(src.channelIds.map(snowflake).filter((id): id is string => !!id))].slice(0, EGG_CHANNELS_MAX)
    : [];
  return {
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    channelIds,
    eggsPerDay: int(src.eggsPerDay, EGGS_PER_DAY_RANGE.min, EGGS_PER_DAY_RANGE.max, base.eggsPerDay),
    eggLifetimeMinutes: int(src.eggLifetimeMinutes, EGG_LIFETIME_RANGE.min, EGG_LIFETIME_RANGE.max, base.eggLifetimeMinutes),
    rewardType: rewardType(src.rewardType),
    amount: int(src.amount, 0, SEASONAL_AMOUNT_MAX, base.amount),
    goldenChance: int(src.goldenChance, 0, 50, base.goldenChance),
    goldenMultiplier: int(src.goldenMultiplier, 2, 20, base.goldenMultiplier),
    goalEggs: int(src.goalEggs, 0, 10_000, 0),
    goalRoleId: snowflake(src.goalRoleId),
  };
}

/** Date du jour AAAA-MM-JJ dans un fuseau ; fuseau inconnu = UTC. */
export function localDateKey(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export type AdventDay =
  | { state: 'before'; daysLeft: number }
  | { state: 'open'; day: number }
  | { state: 'after' };

/** Case ouvrable aujourd'hui, dans le fuseau du serveur. */
export function adventDayFor(config: Pick<AdventConfig, 'startDate' | 'days'>, now: Date, timeZone: string): AdventDay {
  const today = Date.parse(`${localDateKey(now, timeZone)}T00:00:00Z`);
  const start = Date.parse(`${config.startDate}T00:00:00Z`);
  const offset = Math.round((today - start) / DAY);
  if (offset < 0) return { state: 'before', daysLeft: -offset };
  if (offset >= config.days) return { state: 'after' };
  return { state: 'open', day: offset + 1 };
}

export function adventRewardFor(config: Pick<AdventConfig, 'days' | 'dailyAmount' | 'finalAmount'>, day: number): number {
  return day === config.days ? config.finalAmount : config.dailyAmount;
}

export type EggHuntWindow = 'before' | 'open' | 'after';

export function eggHuntWindow(config: Pick<EggHuntConfig, 'startAt' | 'endAt'>, now: Date): EggHuntWindow {
  if (now.getTime() < Date.parse(config.startAt)) return 'before';
  if (now.getTime() >= Date.parse(config.endAt)) return 'after';
  return 'open';
}

/** Tirage stable dans [0, 1) à partir d'un identifiant (FNV-1a). */
function unitHash(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 0x1_0000_0000;
}

/**
 * Heure de l'œuf suivant : l'écart moyen vaut un jour divisé par le nombre
 * d'œufs, tiré entre la moitié et une fois et demie à partir de l'identifiant
 * du dernier œuf. Rien à stocker : le calcul se refait à chaque passage, et un
 * œuf toutes les heures pile se ferait camper.
 */
export function nextEggAt(config: Pick<EggHuntConfig, 'startAt' | 'eggsPerDay'>, lastEgg: { id: string; createdAt: Date } | null): Date {
  if (!lastEgg) return new Date(config.startAt);
  const interval = DAY / config.eggsPerDay;
  return new Date(lastEgg.createdAt.getTime() + interval * (0.5 + unitHash(lastEgg.id)));
}

export function rollGoldenEgg(config: Pick<EggHuntConfig, 'goldenChance'>, random: () => number = Math.random): boolean {
  return config.goldenChance > 0 && random() * 100 < config.goldenChance;
}

export function eggReward(config: Pick<EggHuntConfig, 'amount' | 'goldenMultiplier'>, golden: boolean): number {
  return golden ? config.amount * config.goldenMultiplier : config.amount;
}

/** Habillage saisonnier du dashboard, d'après la date seule. */
export type DashboardSeason = 'winter' | 'easter' | 'halloween';

export function dashboardSeasonFor(now: Date): DashboardSeason | null {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const day = now.getUTCDate();
  if ((month === 12) || (month === 1 && day <= 6)) return 'winter';
  if (month === 10 && day >= 24) return 'halloween';
  const easter = easterUtc(year);
  const today = Date.UTC(year, month - 1, day);
  if (today >= easter - 7 * DAY && today <= easter + DAY) return 'easter';
  return null;
}
