/**
 * Types de tâches planifiées et ce que chacun doit désigner pour s'exécuter.
 *
 * Source unique pour l'API, le MCP et le dashboard : chacun tenait sa propre
 * liste, et une tâche acceptée par l'un échouait des heures plus tard, à
 * l'heure dite, faute de salon ou de modèle.
 */
export const SCHEDULED_TASK_TYPES = [
  'CHANNEL_RESET',
  'SERVER_BACKUP',
  'DATA_EXPORT',
  'SEND_MESSAGE',
  'LAUNCH_GIVEAWAY',
  'CHANNEL_LOCK',
  'CHANNEL_UNLOCK',
] as const;

export type ScheduledTaskType = (typeof SCHEDULED_TASK_TYPES)[number];

export function isScheduledTaskType(value: unknown): value is ScheduledTaskType {
  return typeof value === 'string' && (SCHEDULED_TASK_TYPES as readonly string[]).includes(value);
}

export interface ScheduledTaskTargets {
  /** `optional` : le giveaway reprend à défaut le salon de son modèle. */
  channel: 'required' | 'optional' | 'none';
  giveawayTemplate: boolean;
}

const TARGETS: Record<ScheduledTaskType, ScheduledTaskTargets> = {
  CHANNEL_RESET: { channel: 'required', giveawayTemplate: false },
  SERVER_BACKUP: { channel: 'none', giveawayTemplate: false },
  DATA_EXPORT: { channel: 'required', giveawayTemplate: false },
  SEND_MESSAGE: { channel: 'required', giveawayTemplate: false },
  LAUNCH_GIVEAWAY: { channel: 'optional', giveawayTemplate: true },
  CHANNEL_LOCK: { channel: 'required', giveawayTemplate: false },
  CHANNEL_UNLOCK: { channel: 'required', giveawayTemplate: false },
};

export function scheduledTaskTargets(type: ScheduledTaskType): ScheduledTaskTargets {
  return TARGETS[type];
}

/** Ce qui manque à la tâche pour pouvoir s'exécuter, ou `null` si rien. */
export function missingScheduledTaskTarget(task: {
  type: ScheduledTaskType;
  targetId: string | null;
  giveawayTemplateId: string | null;
}): 'channel' | 'giveawayTemplate' | null {
  const targets = TARGETS[task.type];
  if (targets.channel === 'required' && !task.targetId) return 'channel';
  if (targets.giveawayTemplate && !task.giveawayTemplateId) return 'giveawayTemplate';
  return null;
}
