/**
 * Historique des grades (collecte du Wrapped) : promotions, rétrogradations,
 * entrées (`from` null) et départs (`to` null). Le sens d'un changement se
 * déduit à la lecture de l'ordre des grades.
 *
 * Ne doit jamais faire échouer l'écriture staff qu'il accompagne.
 */
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { isAnalyticsCollectionEnabled } from '../analytics/analyticsConsent.js';

export async function recordStaffGradeChange(
  guildId: string,
  userId: string,
  fromGrade: string | null,
  toGrade: string | null,
  hierarchyId: string | null = null,
): Promise<void> {
  if (fromGrade === toGrade) return;
  try {
    if (!(await isAnalyticsCollectionEnabled(guildId))) return;
    await prisma.staffGradeChange.create({
      data: { guildId, userId, hierarchyId, fromGrade, toGrade, dateKey: new Date().toISOString().slice(0, 10) },
    });
  } catch (err) {
    logger.warn('StaffGradeHistory', `Changement de grade non journalisé pour ${userId} sur ${guildId}`, err);
  }
}
