/**
 * Plafonds du plan Gratuit (`FREE_QUOTAS`), vérifiés à la création. Les offres
 * payantes passent sans compter.
 */
import { FREE_QUOTAS, type FreeQuotaKey } from '@kotbo/contracts';
import { UserFacingError } from '../../utils/userFacingError.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import { getGuildPlan } from './planService.js';

export class FreeQuotaError extends UserFacingError {}

function quotaLabel(key: FreeQuotaKey, locale: BotLocale): string {
  const opt = { locale };
  switch (key) {
    case 'customForms': return m.x10_freequota_label_custom_forms({}, opt);
    case 'recruitmentForms': return m.x10_freequota_label_recruitment_forms({}, opt);
    case 'backups': return m.x10_freequota_label_backups({}, opt);
    case 'scheduledTasks': return m.x10_freequota_label_scheduled_tasks({}, opt);
  }
}

/** Le serveur est-il au plafond gratuit ? `count` n'est appelé que sur `FREE`. */
export async function isAtFreeQuota(guildId: string, key: FreeQuotaKey, count: () => Promise<number>): Promise<boolean> {
  if ((await getGuildPlan(guildId)) !== 'FREE') return false;
  return (await count()) >= FREE_QUOTAS[key];
}

export async function assertFreeQuota(guildId: string, key: FreeQuotaKey, count: () => Promise<number>, locale?: BotLocale): Promise<void> {
  if (!(await isAtFreeQuota(guildId, key, count))) return;
  const resolved = locale ?? (await resolveGuildLocale(guildId));
  throw new FreeQuotaError(
    m.x10_freequota_limit({ limit: FREE_QUOTAS[key], label: quotaLabel(key, resolved) }, { locale: resolved }),
  );
}
