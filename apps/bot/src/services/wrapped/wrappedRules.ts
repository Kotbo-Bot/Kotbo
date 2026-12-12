/**
 * Règles pures du Wrapped : archétypes, slides adaptatives, seuils, séries, médiane.
 * Aucune dépendance base ou Discord : tout est testable sur des chiffres.
 */
import {
  WRAPPED_THRESHOLDS,
  type WrappedArchetype,
  type WrappedArchetypeId,
} from '@kotbo/contracts';

// ---------------------------------------------------------------------------
// Seuil plancher : « petit serveur »
// ---------------------------------------------------------------------------

export function isSmallServer(activeMembers: number, messages: number): boolean {
  return activeMembers < WRAPPED_THRESHOLDS.minActiveMembers || messages < WRAPPED_THRESHOLDS.minMessages;
}

// ---------------------------------------------------------------------------
// Slides adaptatives
// ---------------------------------------------------------------------------

/**
 * Plafonne à `max` slides : on retire d'abord la priorité la plus faible (le plus grand nombre), la dernière du
 * récit en cas d'égalité ; l'ordre du récit est conservé ; la priorité 0 reste toujours.
 */
export function selectSlides<T extends { id: string; priority: number }>(
  candidates: T[],
  max: number = WRAPPED_THRESHOLDS.maxSlides,
): { kept: T[]; dropped: T[] } {
  const kept = candidates.slice();
  const dropped: T[] = [];
  while (kept.length > max) {
    let worst = -1;
    kept.forEach((slide, index) => {
      if (slide.priority > 0 && (worst < 0 || slide.priority >= kept[worst]!.priority)) worst = index;
    });
    if (worst < 0) break;
    dropped.push(...kept.splice(worst, 1));
  }
  return { kept, dropped };
}

// ---------------------------------------------------------------------------
// Statistiques élémentaires
// ---------------------------------------------------------------------------

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Part de `part` dans `total`, en % entier ; 0 si le total est nul. */
export function percentOf(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

/** « Top X % » : rang 1 sur 1 000 vaut 1 (jamais 0). */
export function topPercent(rank: number, of: number): number {
  return of > 0 ? Math.max(1, Math.ceil((rank / of) * 100)) : 100;
}

const DAY_MS = 86_400_000;
const dayNumber = (dateKey: string) => Math.floor(Date.parse(`${dateKey}T00:00:00Z`) / DAY_MS);
const dateKeyOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

export interface StreakResult {
  longestDays: number;
  from: string;
  to: string;
  activeDays: number;
  /** 0 inactif, 1 actif, 2 dans la plus longue série, un entier par jour de l'année. */
  calendar: number[];
}

/** Plus longue série de jours actifs consécutifs et calendrier annuel (`year`, jours UTC des cumuls). */
export function computeStreak(activeDateKeys: Iterable<string>, year: number): StreakResult {
  const first = dayNumber(`${year}-01-01`);
  const length = dayNumber(`${year + 1}-01-01`) - first;
  const calendar = new Array<number>(length).fill(0);
  for (const key of activeDateKeys) {
    const offset = dayNumber(key) - first;
    if (offset >= 0 && offset < length) calendar[offset] = 1;
  }

  let best = { start: 0, len: 0 };
  let run = { start: 0, len: 0 };
  let activeDays = 0;
  calendar.forEach((value, index) => {
    if (!value) {
      run = { start: index + 1, len: 0 };
      return;
    }
    activeDays += 1;
    run.len += 1;
    if (run.len > best.len) best = { ...run };
  });
  for (let i = best.start; i < best.start + best.len; i += 1) calendar[i] = 2;

  return {
    longestDays: best.len,
    from: best.len ? dateKeyOf(first + best.start) : '',
    to: best.len ? dateKeyOf(first + best.start + best.len - 1) : '',
    activeDays,
    calendar,
  };
}

const share = (hourly: number[], hours: number[]): number => {
  const total = hourly.reduce((sum, value) => sum + value, 0);
  return total > 0 ? hours.reduce((sum, hour) => sum + (hourly[hour] ?? 0), 0) / total : 0;
};

/** Part des messages envoyés entre 23 h et 4 h (heures 23, 0, 1, 2, 3), entre 0 et 1. */
const nightShare = (hourly: number[]) => share(hourly, [23, 0, 1, 2, 3]);
/** Part des messages envoyés entre 6 h et 10 h (heures 6 à 9), entre 0 et 1. */
const morningShare = (hourly: number[]) => share(hourly, [6, 7, 8, 9]);

export const nightPercent = (hourly: number[]): number => Math.round(nightShare(hourly) * 100);

// ---------------------------------------------------------------------------
// Archétypes
// ---------------------------------------------------------------------------

export interface ArchetypeInput {
  messages: number;
  voiceHours: number;
  /** Messages par heure murale du serveur (24 valeurs) ; vide si non collecté. */
  hourly: number[];
  /** Le membre est dans le top X % du vocal du serveur (null si inconnu). */
  voiceTopPercent: number | null;
  longestStreakDays: number;
  activeDays: number;
  /** Membres avec qui il a échangé (réponses, mentions) et part du premier, entre 0 et 1. */
  distinctPartners: number;
  topPartnerShare: number;
  reactionsGiven: number;
  channelsActive: number;
  channelsTotal: number;
  /** Part de ses messages dans son salon principal, entre 0 et 1. */
  topChannelShare: number;
  rpg: { enabled: boolean; battles: number; topPercent: number | null };
  giveaways: { entered: number; ofYear: number };
}

type Rule = { id: WrappedArchetypeId; test: (input: ArchetypeInput) => Record<string, number> | null };

const RULES: Rule[] = [
  {
    id: 'night_owl',
    test: (i) => (nightShare(i.hourly) > 0.4 ? { nightPercent: nightPercent(i.hourly) } : null),
  },
  {
    id: 'early_bird',
    test: (i) => (morningShare(i.hourly) > 0.35 ? { morningPercent: Math.round(morningShare(i.hourly) * 100) } : null),
  },
  {
    id: 'voice_pillar',
    test: (i) => (i.voiceTopPercent !== null && i.voiceTopPercent <= 10 && i.voiceHours >= 150
      ? { voiceHours: Math.round(i.voiceHours), topPercent: i.voiceTopPercent }
      : null),
  },
  {
    id: 'marathoner',
    test: (i) => (i.longestStreakDays >= 60 || i.activeDays >= 300
      ? { longestStreakDays: i.longestStreakDays, activeDays: i.activeDays }
      : null),
  },
  {
    id: 'connector',
    test: (i) => (i.distinctPartners >= 40 && i.topPartnerShare <= 0.15
      ? { partners: i.distinctPartners, topPartnerPercent: Math.round(i.topPartnerShare * 100) }
      : null),
  },
  {
    id: 'vibe_maker',
    test: (i) => (i.messages > 0 && i.reactionsGiven / i.messages >= 1.5
      ? { reactionsPerMessage: Math.round((i.reactionsGiven / i.messages) * 10) / 10 }
      : null),
  },
  {
    id: 'explorer',
    test: (i) => (i.channelsTotal > 0 && i.channelsActive / i.channelsTotal >= 0.6 && i.topChannelShare <= 0.3
      ? { channelsPercent: percentOf(i.channelsActive, i.channelsTotal), topChannelPercent: Math.round(i.topChannelShare * 100) }
      : null),
  },
  {
    id: 'regular',
    test: (i) => (i.topChannelShare > 0.6 ? { topChannelPercent: Math.round(i.topChannelShare * 100) } : null),
  },
  {
    id: 'adventurer',
    test: (i) => (i.rpg.enabled && (i.rpg.battles >= 500 || (i.rpg.topPercent !== null && i.rpg.topPercent <= 10))
      ? { battles: i.rpg.battles }
      : null),
  },
  {
    id: 'giveaway_hunter',
    test: (i) => (i.giveaways.entered >= 20 && i.giveaways.ofYear > 0 && i.giveaways.entered / i.giveaways.ofYear >= 0.6
      ? { giveaways: i.giveaways.entered, percent: percentOf(i.giveaways.entered, i.giveaways.ofYear) }
      : null),
  },
];

/** Le premier archétype dont la règle passe ; « L'habitué » sous le minimum d'activité ou en repli. */
export function pickArchetype(input: ArchetypeInput): WrappedArchetype {
  const active = input.messages >= WRAPPED_THRESHOLDS.archetypeMinMessages
    || input.voiceHours >= WRAPPED_THRESHOLDS.archetypeMinVoiceHours;
  if (active) {
    for (const rule of RULES) {
      const evidence = rule.test(input);
      if (evidence) return { id: rule.id, evidence };
    }
  }
  return { id: 'habitue', evidence: { messages: input.messages } };
}
