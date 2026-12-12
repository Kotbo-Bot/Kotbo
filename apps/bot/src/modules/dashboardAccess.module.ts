/**
 * Accès au dashboard - un rôle supprimé de Discord emporte ses règles.
 *
 * Sans ce nettoyage, la règle restait en base, invisible dans la matrice et
 * impossible à retirer, et gardait la section fermée.
 */

import { kotboEventBus } from '@kotbo/core';
import prisma from '../utils/db.js';
import { cache } from '../utils/cache.js';
import { logger } from '../utils/logger.js';

const MODULE_NAME = 'dashboard_access';

export function registerDashboardAccessBusSubscribers(): void {
  kotboEventBus.subscribe('role:delete', async ({ guildId, roleId }) => {
    const { count } = await prisma.dashboardFeatureRoleAccess.deleteMany({ where: { guildId, roleId } });
    if (count > 0) await cache.invalidateGuild(guildId);
  }, MODULE_NAME);

  logger.info('Modules', `Module "${MODULE_NAME}" enregistre sur le bus d'events.`);
}
