/**
 * Qui est en absence en ce moment. Une absence compte quand elle est acceptée
 * (validée, ou simplement prise en compte quand le serveur n'exige pas de
 * validation), non annulée, et que sa période couvre l'instant : les demandes en
 * attente ou refusées ne retirent personne du service.
 */
import prisma from '../../utils/db.js';

export async function absentUserIds(guildId: string, userIds: string[], now = new Date()): Promise<Set<string>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return new Set();
  const rows = await prisma.staffAbsence.findMany({
    where: {
      guildId,
      isVoid: false,
      status: { in: ['APPROVED', 'ACKNOWLEDGED'] },
      startDate: { lte: now },
      OR: [{ isIndefinite: true }, { endDate: { gte: now } }],
      staffMember: { userId: { in: ids } },
    },
    select: { staffMember: { select: { userId: true } } },
  });
  return new Set(rows.map((row) => row.staffMember.userId));
}
