/**
 * Anniversaires - oubli de la date au départ du membre.
 *
 * L'abonnement n'est volontairement pas rattaché au module : la date d'un
 * membre qui quitte le serveur est effacée même si le module a été éteint
 * entre-temps.
 */

import { kotboEventBus } from '@kotbo/core';
import { removeBirthday } from '../services/features/birthdayService.js';
import { logger } from '../utils/logger.js';

const MODULE_NAME = 'birthdays';

export function registerBirthdayBusSubscribers(): void {
  kotboEventBus.subscribe('member:leave', async (payload) => {
    await removeBirthday(payload.guildId, payload.userId);
  }, MODULE_NAME);

  logger.info('Modules', `Module "${MODULE_NAME}" enregistre sur le bus d'events.`);
}
