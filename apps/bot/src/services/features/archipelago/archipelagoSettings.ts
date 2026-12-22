/** Réglages de L'Archipel. Absents, les valeurs par défaut s'appliquent. */

import { DEFAULT_ARCHIPELAGO_SETTINGS, isArchipelagoSeaSize, type ArchipelagoSettings } from '@kotbo/shared';
import prisma from '../../../utils/db.js';

const select = { seaSize: true, announceChannelId: true } as const;

function toSettings(row: { seaSize: string; announceChannelId: string | null } | null): ArchipelagoSettings {
  if (!row) return { ...DEFAULT_ARCHIPELAGO_SETTINGS };
  return { ...row, seaSize: isArchipelagoSeaSize(row.seaSize) ? row.seaSize : DEFAULT_ARCHIPELAGO_SETTINGS.seaSize };
}

export async function getArchipelagoSettings(guildId: string): Promise<ArchipelagoSettings> {
  return toSettings(await prisma.archipelagoConfig.findUnique({ where: { guildId }, select }));
}

export async function updateArchipelagoSettings(guildId: string, patch: Partial<ArchipelagoSettings>): Promise<ArchipelagoSettings> {
  return toSettings(await prisma.archipelagoConfig.upsert({ where: { guildId }, create: { guildId, ...patch }, update: patch, select }));
}
