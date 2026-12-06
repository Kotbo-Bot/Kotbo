/**
 * Journal des raids (collecte du Wrapped) : un épisode s'ouvre quand le mode
 * raid s'active ou que Shield atteint le niveau 2, et se ferme quand les deux
 * sont retombés. Aucun identifiant de membre n'y figure.
 *
 * Rien ici ne doit gêner la protection : les erreurs sont journalisées, pas relancées.
 */
import type { RaidProtectionConfig } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { isAnalyticsCollectionEnabled } from '../analytics/analyticsConsent.js';

/** Aligne l'épisode ouvert du serveur sur sa configuration anti-raid. */
export async function syncRaidLog(config: RaidProtectionConfig): Promise<void> {
  const { guildId, shieldLevel, raidModeActive } = config;
  try {
    const open = await prisma.shieldRaidLog.findFirst({ where: { guildId, endedAt: null } });

    if (!raidModeActive && !(shieldLevel <= 2)) {
      if (open) await prisma.shieldRaidLog.update({ where: { id: open.id }, data: { endedAt: new Date() } });
      return;
    }

    if (open) {
      if (shieldLevel < open.shieldLevel) {
        await prisma.shieldRaidLog.update({ where: { id: open.id }, data: { shieldLevel } });
      }
      return;
    }

    if (!(await isAnalyticsCollectionEnabled(guildId))) return;
    await prisma.shieldRaidLog.create({
      data: {
        guildId,
        reason: raidModeActive ? (config.raidModeManual ? 'MANUAL' : 'AUTO') : 'SHIELD',
        action: config.antiRaidAction,
        shieldLevel,
      },
    });
  } catch (err) {
    logger.error('RaidLog', `Journal de raid non tenu pour ${guildId}`, err);
  }
}

/** Une arrivée expulsée ou bannie pendant l'épisode en cours, s'il y en a un. */
export async function recordRaidRefusal(guildId: string): Promise<void> {
  try {
    await prisma.shieldRaidLog.updateMany({ where: { guildId, endedAt: null }, data: { refusedCount: { increment: 1 } } });
  } catch (err) {
    logger.error('RaidLog', `Refus non compté pour ${guildId}`, err);
  }
}
