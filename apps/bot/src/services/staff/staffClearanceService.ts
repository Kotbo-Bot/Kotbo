/**
 * Catalogue des niveaux d'habilitation d'un serveur, et habilitations des
 * membres du staff qui y renvoient. Purement informatif : aucun accès du bot
 * ni du dashboard n'en dépend.
 */
import type { StaffClearanceLevel } from '@prisma/client';
import prisma from '../../utils/db.js';
import { LocalizedError } from '../../utils/userFacingError.js';
import * as m from '../../lib/paraglide/messages.js';

const MAX_NAME_LENGTH = 50;
const MAX_COLOR_LENGTH = 32;
const MAX_RANK = 1000;

export type ClearanceLevelInput = { name?: unknown; color?: unknown; rank?: unknown };
export type ClearanceLevelData = { name?: string; color?: string | null; rank?: number };

/**
 * Valide un niveau reçu du dashboard. À la création le nom est obligatoire ;
 * en modification (`partial`) seuls les champs fournis sont rendus.
 */
export function normalizeClearanceLevelInput(input: ClearanceLevelInput, { partial = false } = {}): ClearanceLevelData {
  const data: ClearanceLevelData = {};

  if (input.name !== undefined || !partial) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) throw new LocalizedError((locale) => m.x9_clearance_err_name_required({}, { locale }));
    if (name.length > MAX_NAME_LENGTH) throw new LocalizedError((locale) => m.x9_clearance_err_name_long({ max: MAX_NAME_LENGTH }, { locale }));
    data.name = name;
  }

  if (input.color !== undefined) {
    const color = typeof input.color === 'string' ? input.color.trim().slice(0, MAX_COLOR_LENGTH) : '';
    data.color = color || null;
  }

  if (input.rank !== undefined) {
    const rank = Math.trunc(Number(input.rank));
    data.rank = Number.isFinite(rank) ? Math.max(0, Math.min(MAX_RANK, rank)) : 0;
  }

  return data;
}

/**
 * Habilitations d'un membre ramenées à ce qui existe : un niveau du catalogue,
 * des pôles connus. Un pôle sans niveau n'est pas gardé.
 */
export function sanitizeMemberClearances(
  input: { general: unknown; poles: unknown },
  levelIds: ReadonlySet<string>,
  hierarchyIds: ReadonlySet<string>,
): { general: string | null; poles: Record<string, string> } {
  const general = typeof input.general === 'string' && levelIds.has(input.general) ? input.general : null;
  const poles: Record<string, string> = {};
  if (input.poles && typeof input.poles === 'object' && !Array.isArray(input.poles)) {
    for (const [hierarchyId, levelId] of Object.entries(input.poles)) {
      if (hierarchyIds.has(hierarchyId) && typeof levelId === 'string' && levelIds.has(levelId)) {
        poles[hierarchyId] = levelId;
      }
    }
  }
  return { general, poles };
}

/**
 * Niveau à poser sur un grade : null pour le retirer, sinon un niveau de ce
 * serveur. Un identifiant inconnu est refusé plutôt que perdu en silence.
 */
export async function resolveClearanceLevelId(guildId: string, value: unknown): Promise<string | null> {
  if (value === null || value === '') return null;
  const level = typeof value === 'string' ? await prisma.staffClearanceLevel.findFirst({ where: { id: value, guildId } }) : null;
  if (!level) throw new LocalizedError((locale) => m.x9_clearance_err_not_found({}, { locale }));
  return level.id;
}

/** Niveaux du serveur, du plus bas au plus élevé. */
export function listClearanceLevels(guildId: string): Promise<StaffClearanceLevel[]> {
  return prisma.staffClearanceLevel.findMany({ where: { guildId }, orderBy: [{ rank: 'asc' }, { name: 'asc' }] });
}

/** Sans rang fourni, le niveau se place au-dessus de tous les autres. */
export async function createClearanceLevel(guildId: string, input: ClearanceLevelInput): Promise<StaffClearanceLevel> {
  const data = normalizeClearanceLevelInput(input);
  let rank = data.rank;
  if (rank === undefined) {
    const { _max } = await prisma.staffClearanceLevel.aggregate({ where: { guildId }, _max: { rank: true } });
    rank = Math.min(MAX_RANK, (_max.rank ?? 0) + 1);
  }
  return prisma.staffClearanceLevel.create({ data: { guildId, name: data.name!, color: data.color ?? null, rank } });
}

/** Rend null si le niveau n'existe pas sur ce serveur. */
export async function updateClearanceLevel(guildId: string, id: string, input: ClearanceLevelInput): Promise<StaffClearanceLevel | null> {
  const data = normalizeClearanceLevelInput(input, { partial: true });
  const level = await prisma.staffClearanceLevel.findFirst({ where: { id, guildId } });
  if (!level) return null;
  return prisma.staffClearanceLevel.update({ where: { id }, data });
}

/**
 * Supprime un niveau. Le niveau général des membres repasse à vide par la clé
 * étrangère ; les pôles, rangés en JSON, sont nettoyés ici.
 */
export async function deleteClearanceLevel(guildId: string, id: string): Promise<StaffClearanceLevel | null> {
  const level = await prisma.staffClearanceLevel.findFirst({ where: { id, guildId } });
  if (!level) return null;

  const members = await prisma.staffMember.findMany({ where: { guildId }, select: { id: true, poleClearances: true } });
  const updates = members.flatMap((member) => {
    const poles = (member.poleClearances ?? {}) as Record<string, string>;
    if (!Object.values(poles).includes(id)) return [];
    const kept: Record<string, string> = Object.fromEntries(Object.entries(poles).filter(([, levelId]) => levelId !== id));
    return [prisma.staffMember.update({ where: { id: member.id }, data: { poleClearances: kept } })];
  });

  await prisma.$transaction([...updates, prisma.staffClearanceLevel.delete({ where: { id } })]);
  return level;
}
