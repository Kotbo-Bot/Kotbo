/**
 * Qui, dans l'annuaire, fait partie du staff. Les membres d'un pôle hors staff
 * (bénévoles, adhérents) ont une fiche mais aucun droit qui en découle.
 */
import type { Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';

/**
 * À étaler dans le `where` de toute lecture de `staffMember` qui accorde un droit.
 * Staff : grade principal hors des pôles non staff, ou au moins un grade dans un pôle staff.
 */
export async function staffOnly(guildId: string): Promise<Pick<Prisma.StaffMemberWhereInput, 'AND'>> {
  const roles = await prisma.staffRole.findMany({
    where: { guildId, hierarchy: { isStaff: false } },
    select: { name: true },
  });
  if (!roles.length) return {};
  return {
    AND: [{
      OR: [
        { grade: { notIn: roles.map((role) => role.name) } },
        { hierarchyGrades: { some: { hierarchy: { isStaff: true } } } },
      ],
    }],
  };
}
