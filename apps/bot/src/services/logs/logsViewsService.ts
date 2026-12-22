/**
 * Vues enregistrées de la page Journaux : validation stricte des entrées (trust
 * boundary), règles de droits et accès base.
 */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { LogSavedView, LogSavedViewInput } from '@kotbo/shared';
import prisma from '../../utils/db.js';

const SNOWFLAKE = /^\d{5,25}$/;
const shortList = (item: z.ZodString) => z.array(item.max(100)).max(50);
const isoDate = z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v)), 'date invalide');

export const logSavedViewInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  visibility: z.enum(['private', 'team', 'link']),
  source: z.enum(['staff', 'discord']),
  preset: z.string().trim().max(40),
  filters: z.object({
    who: shortList(z.string()),
    module: shortList(z.string()),
    channel: shortList(z.string().regex(SNOWFLAKE)),
    q: z.string().max(100),
  }).strict(),
  period: z.object({
    preset: z.enum(['7', '30', '90', 'custom']),
    from: isoDate.optional(),
    to: isoDate.optional(),
  }).strict(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
}).strict();

/** Mise à jour partielle : au moins un champ. */
export const logSavedViewPatchSchema = logSavedViewInputSchema.partial()
  .refine((v) => Object.keys(v).length > 0, 'aucun champ');

export type ViewActor = { userId: string; isAdmin: boolean };
type ViewRow = {
  id: string; guildId: string; ownerId: string; ownerName: string; name: string; visibility: string;
  shareToken: string | null; source: string; preset: string; filters: unknown; period: unknown;
  day: string | null; createdAt: Date; updatedAt: Date;
};

/** Privée : son auteur seul ; équipe et lien : tout le staff du serveur (déjà filtré par la garde de route). */
export function canReadView(view: Pick<ViewRow, 'ownerId' | 'visibility'>, actor: ViewActor): boolean {
  return view.visibility !== 'private' || view.ownerId === actor.userId;
}

/** Modifier ou supprimer : le propriétaire ou un administrateur. */
export function canEditView(view: Pick<ViewRow, 'ownerId'>, actor: ViewActor): boolean {
  return view.ownerId === actor.userId || actor.isAdmin;
}

export const newShareToken = () => randomBytes(18).toString('base64url');

export function toSavedView(row: ViewRow): LogSavedView {
  return {
    id: row.id,
    name: row.name,
    visibility: row.visibility as LogSavedView['visibility'],
    ownerId: row.ownerId,
    ownerName: row.ownerName,
    shareToken: row.shareToken,
    source: row.source as LogSavedView['source'],
    preset: row.preset,
    filters: row.filters as LogSavedView['filters'],
    period: row.period as LogSavedView['period'],
    day: row.day,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const MAX_VIEWS_PER_USER = 50;

export async function listViews(guildId: string, actor: ViewActor): Promise<LogSavedView[]> {
  const rows = await prisma.logSavedView.findMany({
    where: { guildId, OR: [{ ownerId: actor.userId }, { visibility: { in: ['team', 'link'] } }] },
    orderBy: { updatedAt: 'desc' },
    take: 200,
  });
  return rows.map(toSavedView);
}

/** `null` si le plafond par personne est atteint. */
export async function createView(guildId: string, actor: { userId: string; name: string }, input: LogSavedViewInput): Promise<LogSavedView | null> {
  const count = await prisma.logSavedView.count({ where: { guildId, ownerId: actor.userId } });
  if (count >= MAX_VIEWS_PER_USER) return null;
  const row = await prisma.logSavedView.create({
    data: {
      guildId,
      ownerId: actor.userId,
      ownerName: actor.name.slice(0, 80),
      name: input.name,
      visibility: input.visibility,
      shareToken: input.visibility === 'link' ? newShareToken() : null,
      source: input.source,
      preset: input.preset,
      filters: input.filters,
      period: input.period,
      day: input.day,
    },
  });
  return toSavedView(row);
}

export type UpdateViewResult = { view: LogSavedView } | { error: 'not_found' | 'forbidden' };

export async function updateView(guildId: string, id: string, actor: ViewActor, patch: Partial<LogSavedViewInput>): Promise<UpdateViewResult> {
  const row = await prisma.logSavedView.findFirst({ where: { id, guildId } });
  if (!row || !canReadView(row, actor)) return { error: 'not_found' };
  if (!canEditView(row, actor)) return { error: 'forbidden' };
  const visibility = patch.visibility ?? row.visibility;
  const updated = await prisma.logSavedView.update({
    where: { id },
    data: {
      ...patch,
      // Le jeton naît au passage en « lien » et disparaît quand on en sort.
      shareToken: visibility === 'link' ? (row.shareToken ?? newShareToken()) : null,
    },
  });
  return { view: toSavedView(updated) };
}

export async function deleteView(guildId: string, id: string, actor: ViewActor): Promise<'ok' | 'not_found' | 'forbidden'> {
  const row = await prisma.logSavedView.findFirst({ where: { id, guildId } });
  if (!row || !canReadView(row, actor)) return 'not_found';
  if (!canEditView(row, actor)) return 'forbidden';
  await prisma.logSavedView.delete({ where: { id } });
  return 'ok';
}

/**
 * Lecture par jeton. Le serveur vient de l'URL gardée (staff du serveur) : un
 * jeton d'un autre serveur ne répond pas, il ne donne donc jamais accès à un
 * serveur dont on n'est pas membre du staff.
 */
export async function readSharedView(guildId: string, token: string): Promise<LogSavedView | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const row = await prisma.logSavedView.findFirst({ where: { guildId, shareToken: token, visibility: 'link' } });
  return row ? toSavedView(row) : null;
}
