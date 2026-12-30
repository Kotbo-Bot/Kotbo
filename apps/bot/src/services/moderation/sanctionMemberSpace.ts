/**
 * Sanctions du membre connecté, serveur par serveur (espace `/me`), sur les
 * serveurs que `resolveMemberSpaceGuild` lui propose.
 *
 * Rien du côté staff n'en sort : ni modérateur, ni notes, ni preuves, ni rapports.
 * Les sanctions archivées (retirées du casier), supprimées (hors de la table) et
 * en échec (jamais appliquées) n'y figurent pas.
 */
import type { Client } from 'discord.js';
import { SanctionStatus, type SanctionType } from '@prisma/client';
import prisma from '../../utils/db.js';
import { resolveMemberSpaceGuild, type MemberSpaceGuild } from '../core/memberSpaceGuild.js';

export interface MemberSanction {
  id: string;
  type: SanctionType;
  weight: number;
  /** `null` : la raison enregistrée n'est pas montrable au membre. */
  reason: string | null;
  durationSeconds: number | null;
  expiresAt: string | null;
  createdAt: string;
  active: boolean;
}

export interface MemberSanctionGuild extends MemberSpaceGuild {
  sanctions: MemberSanction[];
}

export async function listMemberSanctions(client: Client, userId: string): Promise<MemberSanctionGuild[]> {
  const rows = await prisma.sanction.findMany({
    where: { targetUserId: userId, archivedAt: null, status: { not: SanctionStatus.FAILED } },
    select: {
      id: true,
      guildId: true,
      originGuildId: true,
      type: true,
      status: true,
      weight: true,
      reason: true,
      durationSeconds: true,
      expiresAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  if (!rows.length) return [];

  // La raison d'un timeout préventif nomme le membre qui a signalé.
  const preventive = new Set((await prisma.reportIncident.findMany({
    where: { preventiveSanctionId: { in: rows.map((row) => row.id) } },
    select: { preventiveSanctionId: true },
  })).map((incident) => incident.preventiveSanctionId));

  // En réseau, la ligne est rangée sur le serveur principal : on montre celui où elle a été posée.
  const byGuild = new Map<string, MemberSanction[]>();
  const now = Date.now();
  for (const row of rows) {
    const guildId = row.originGuildId ?? row.guildId;
    const list = byGuild.get(guildId) ?? [];
    list.push({
      id: row.id,
      type: row.type,
      weight: row.weight,
      reason: preventive.has(row.id) ? null : row.reason,
      durationSeconds: row.durationSeconds,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      active: row.status === SanctionStatus.ACTIVE && (!row.expiresAt || row.expiresAt.getTime() > now),
    });
    byGuild.set(guildId, list);
  }

  const guilds = await Promise.all([...byGuild].map(async ([guildId, sanctions]) => {
    const guild = await resolveMemberSpaceGuild(client, userId, guildId, 'sanctions');
    return guild ? { ...guild, sanctions } : null;
  }));
  return guilds
    .filter((guild): guild is MemberSanctionGuild => guild !== null)
    .sort((a, b) => a.guildName.localeCompare(b.guildName, 'fr'));
}
