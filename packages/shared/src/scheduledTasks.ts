/**
 * Types de tâches planifiées et ce que chacun doit désigner pour s'exécuter.
 *
 * Source unique pour l'API, le MCP et le dashboard : chacun tenait sa propre
 * liste, et une tâche acceptée par l'un échouait des heures plus tard, à
 * l'heure dite, faute de salon ou de modèle.
 */
import { XP_BOOST_MAX_DAYS, XP_BOOST_MAX_MULTIPLIER, XP_BOOST_MIN_MULTIPLIER } from './leveling/xpBoost.js';

export const SCHEDULED_TASK_TYPES = [
  'CHANNEL_RESET',
  'SERVER_BACKUP',
  'DATA_EXPORT',
  'SEND_MESSAGE',
  'LAUNCH_GIVEAWAY',
  'CHANNEL_LOCK',
  'CHANNEL_UNLOCK',
  'LAUNCH_XP_BOOST',
] as const;

export type ScheduledTaskType = (typeof SCHEDULED_TASK_TYPES)[number];

export function isScheduledTaskType(value: unknown): value is ScheduledTaskType {
  return typeof value === 'string' && (SCHEDULED_TASK_TYPES as readonly string[]).includes(value);
}

export interface ScheduledTaskTargets {
  /**
   * `optional` : le giveaway reprend à défaut le salon de son modèle, le boost
   * d'XP n'est simplement pas annoncé.
   */
  channel: 'required' | 'optional' | 'none';
  giveawayTemplate: boolean;
  /** Multiplicateur et durée du boost d'XP lancé à chaque exécution. */
  xpBoost: boolean;
}

/** Durée maximale d'un boost lancé par une tâche, celle d'un boost programmé à la main. */
export const XP_BOOST_TASK_MAX_HOURS = XP_BOOST_MAX_DAYS * 24;

const TARGETS: Record<ScheduledTaskType, ScheduledTaskTargets> = {
  CHANNEL_RESET: { channel: 'required', giveawayTemplate: false, xpBoost: false },
  SERVER_BACKUP: { channel: 'none', giveawayTemplate: false, xpBoost: false },
  DATA_EXPORT: { channel: 'required', giveawayTemplate: false, xpBoost: false },
  SEND_MESSAGE: { channel: 'required', giveawayTemplate: false, xpBoost: false },
  LAUNCH_GIVEAWAY: { channel: 'optional', giveawayTemplate: true, xpBoost: false },
  CHANNEL_LOCK: { channel: 'required', giveawayTemplate: false, xpBoost: false },
  CHANNEL_UNLOCK: { channel: 'required', giveawayTemplate: false, xpBoost: false },
  LAUNCH_XP_BOOST: { channel: 'optional', giveawayTemplate: false, xpBoost: true },
};

export function scheduledTaskTargets(type: ScheduledTaskType): ScheduledTaskTargets {
  return TARGETS[type];
}

/** Ce qui manque à la tâche pour pouvoir s'exécuter, ou `null` si rien. */
export function missingScheduledTaskTarget(task: {
  type: ScheduledTaskType;
  targetId: string | null;
  giveawayTemplateId: string | null;
  xpBoostMultiplier?: number | null;
  xpBoostHours?: number | null;
}): 'channel' | 'giveawayTemplate' | 'xpBoost' | null {
  const targets = TARGETS[task.type];
  if (targets.channel === 'required' && !task.targetId) return 'channel';
  if (targets.giveawayTemplate && !task.giveawayTemplateId) return 'giveawayTemplate';
  if (targets.xpBoost && !isValidXpBoostTask(task.xpBoostMultiplier, task.xpBoostHours)) return 'xpBoost';
  return null;
}

function isValidXpBoostTask(multiplier: number | null | undefined, hours: number | null | undefined): boolean {
  return typeof multiplier === 'number' && multiplier >= XP_BOOST_MIN_MULTIPLIER && multiplier <= XP_BOOST_MAX_MULTIPLIER
    && typeof hours === 'number' && Number.isInteger(hours) && hours >= 1 && hours <= XP_BOOST_TASK_MAX_HOURS;
}

function finiteOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Réglages du boost d'XP tels qu'enregistrés : nombres (multiplicateur au
 * centième, durée en heures entières), et vides pour tout autre type de tâche.
 */
export function scheduledXpBoostFields(type: ScheduledTaskType, multiplier: unknown, hours: unknown): {
  xpBoostMultiplier: number | null;
  xpBoostHours: number | null;
} {
  if (!TARGETS[type].xpBoost) return { xpBoostMultiplier: null, xpBoostHours: null };
  const m = finiteOrNull(multiplier);
  const h = finiteOrNull(hours);
  return { xpBoostMultiplier: m === null ? null : Math.round(m * 100) / 100, xpBoostHours: h === null ? null : Math.round(h) };
}
