import type { Guild, Client } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { publishDueEvent } from '../features/eventService.js';

/** Publications en échec à reprendre, par serveur : identifiant de l'événement et première tentative. */
// shortcut: en mémoire ; après un redémarrage, la reprise attend la prochaine arrivée d'un membre.
const toRetry = new Map<string, Map<string, Date>>();

/** Publie les événements qui attendaient ce nombre de membres. */
export async function checkMemberCountTriggers(guild: Guild, client: Client, now = new Date()) {
  try {
    const events = await prisma.event.findMany({
      where: { guildId: guild.id, status: 'DRAFT', triggerType: 'MEMBER_COUNT', triggerStatus: 'PENDING' },
      select: { id: true, triggerValue: true },
    });
    const failed = toRetry.get(guild.id);
    const retry = new Map<string, Date>();

    for (const { id, triggerValue } of events) {
      const target = parseInt(triggerValue ?? '', 10);
      if (Number.isNaN(target) || guild.memberCount < target) continue;
      const dueAt = failed?.get(id) ?? now;
      const status = await publishDueEvent(client, id, dueAt, now);
      if (status === 'sent') logger.info('ctfTriggerService', `Événement ${id} publié : ${guild.memberCount} membres (objectif ${target}).`);
      // `skipped` : un autre passage s'en occupe, et peut encore échouer.
      if (status === 'retry' || status === 'skipped') retry.set(id, dueAt);
    }

    if (retry.size) toRetry.set(guild.id, retry);
    else toRetry.delete(guild.id);
  } catch (err) {
    logger.error('ctfTriggerService', 'Error in checkMemberCountTriggers:', err);
  }
}

/** Reprend chaque minute les publications en échec, sans attendre une nouvelle arrivée. */
export async function retryMemberCountTriggers(client: Client, now = new Date()) {
  for (const guildId of [...toRetry.keys()]) {
    const guild = client.guilds.cache.get(guildId);
    if (guild) await checkMemberCountTriggers(guild, client, now);
    else toRetry.delete(guildId);
  }
}
