/**
 * Accord humain pour un grade du staff : le bot donne ensuite les rôles Discord
 * du grade, ce qui reviendrait à attribuer un rôle puissant sans `add_role`.
 */
import type { Client } from 'discord.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import prisma from '../../utils/db.js';
import { isStaffGradeGrantable } from '../../utils/adminLockPermissions.js';
import { reachableStaffRoleIds } from '../../services/staff/staffGradeRoles.js';
import { elevationRefusal, gainedElevatedPermissions } from './elevatedPermissions.js';

export async function staffGradeRefusal(
  { client, guildId }: { client: Client; guildId: string },
  request: {
    toolName: string;
    /** Absent pour un import, qui vise plusieurs membres. */
    userId?: string;
    grade?: string | null;
    hierarchyId?: string | null;
    approvalId: string | undefined;
  },
): Promise<CallToolResult | null> {
  const { toolName, userId, approvalId } = request;
  const grade = request.grade?.trim() || null;
  const hierarchyId = request.hierarchyId?.trim() || null;

  const [config, staffRoles, hierarchies, held] = await Promise.all([
    prisma.guild.findUnique({
      where: { id: guildId },
      select: { baseStaffRoleId: true, testStaffRoleId: true, autoModConfig: { select: { adminLockStaffGrantAdmin: true } } },
    }),
    prisma.staffRole.findMany({ where: { guildId, enabled: true }, select: { name: true, hierarchyId: true, discordRoleId: true } }),
    prisma.staffHierarchy.findMany({ where: { guildId }, select: { id: true, enabled: true, poleRoleId: true, isStaff: true } }),
    userId
      ? prisma.staffMember.findUnique({
          where: { guildId_userId: { guildId, userId } },
          select: { grade: true, hierarchyGrades: { select: { hierarchyId: true, grade: true } } },
        })
      : null,
  ]);

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return null;
  const member = userId ? await guild.members.fetch(userId).catch(() => null) : null;
  const before = member?.permissions.bitfield ?? 0n;
  const grantAdmin = config?.autoModConfig?.adminLockStaffGrantAdmin === true;

  const elevated = reachableStaffRoleIds({
    // Ni grade ni hiérarchie : le service reprend ce que le membre porte déjà.
    grades: [
      ...(grade || hierarchyId ? [{ grade, hierarchyId }] : []),
      ...(held ? [{ grade: held.grade, hierarchyId: null }, ...held.hierarchyGrades] : []),
    ],
    staffRoles,
    hierarchies,
    baseStaffRoleId: config?.baseStaffRoleId,
    testStaffRoleId: config?.testStaffRoleId,
  })
    .filter((id) => isStaffGradeGrantable(guild, id, grantAdmin))
    .flatMap((id) => guild.roles.cache.get(id) ?? [])
    .filter((role) => gainedElevatedPermissions(before, role.permissions.bitfield).length > 0);

  const gained = gainedElevatedPermissions(before, elevated.reduce((bits, role) => bits | role.permissions.bitfield, 0n));
  const target = userId ?? hierarchyId ?? '';
  return elevationRefusal(guildId, approvalId, `${toolName}:${target}:${elevated.map((role) => role.id).sort().join(',')}`, gained);
}
