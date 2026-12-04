/**
 * Refus des écritures `/staff/...` qui sortent du périmètre d'un responsable de
 * pôle. Les administrateurs n'y passent pas (voir la garde des routes staff).
 */
import { isInPoleScope, managedPoleIds } from '@kotbo/shared';
import prisma from '../../utils/db.js';

export interface PoleScopeRequest {
  method: string;
  /** Segments du chemin après `/staff/`. */
  path: string[];
  body: Record<string, unknown>;
}

const OUT_MEMBER = 'Ce membre ne fait pas partie de ton pôle.';
const OUT_POLE = 'Ce pôle ou ce grade est hors de ton périmètre.';

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Pôles d'une personne du staff, désignée par son identifiant Discord ou de fiche. */
async function memberPoles(guildId: string, ref: string): Promise<string[] | null> {
  const member = await prisma.staffMember.findFirst({
    where: { guildId, OR: [{ userId: ref }, { id: ref }] },
    select: { grade: true, hierarchyGrades: { select: { hierarchyId: true } } },
  });
  if (!member) return null;
  const gradePole = await gradePoleId(guildId, member.grade);
  return [...member.hierarchyGrades.map((entry) => entry.hierarchyId), ...(gradePole ? [gradePole] : [])];
}

async function gradePoleId(guildId: string, grade: string): Promise<string | null> {
  const role = await prisma.staffRole.findFirst({ where: { guildId, name: grade }, select: { hierarchyId: true } });
  return role?.hierarchyId ?? null;
}

async function rolePoleIds(guildId: string, roleIds: string[]): Promise<Array<string | null>> {
  const roles = await prisma.staffRole.findMany({ where: { guildId, id: { in: roleIds } }, select: { hierarchyId: true } });
  return roles.map((role) => role.hierarchyId);
}

/** Message de refus, ou `null` si l'écriture reste dans le périmètre. */
export async function poleScopeDenial(guildId: string, actorId: string, request: PoleScopeRequest): Promise<string | null> {
  const poles = await prisma.staffHierarchy.findMany({
    where: { guildId },
    select: { id: true, parentHierarchyId: true, responsableUserId: true },
  });
  const scope = managedPoleIds(poles, actorId);
  if (!scope) return null;

  const { method, body } = request;
  const [section, id, sub, subId] = request.path;
  const inScope = (poleId: string | null | undefined) => isInPoleScope(scope, [poleId]);
  const member = async (ref: string) => (isInPoleScope(scope, (await memberPoles(guildId, ref)) ?? []) ? null : OUT_MEMBER);
  const grade = async (name: string) => (inScope(await gradePoleId(guildId, name)) ? null : OUT_POLE);

  if (section === 'members') {
    if (!id) {
      // Ajout : le grade donné doit être du périmètre, et une personne déjà au staff aussi.
      const existing = await memberPoles(guildId, text(body.userId));
      if (existing?.length && !isInPoleScope(scope, existing)) return OUT_MEMBER;
      return grade(text(body.grade));
    }
    if (sub === 'hierarchy-grade') {
      if (method === 'DELETE') return inScope(subId) ? null : OUT_POLE;
      if (!inScope(text(body.hierarchyId))) return OUT_POLE;
      // Rattacher à son pôle quelqu'un d'un autre pôle reviendrait à se l'approprier.
      const current = await memberPoles(guildId, id);
      return current?.length && !isInPoleScope(scope, current) ? OUT_MEMBER : null;
    }
    return (await member(id)) ?? (text(body.grade) ? grade(text(body.grade)) : null);
  }

  if (section === 'warnings') {
    if (!id) return member(text(body.staffUserId));
    const warning = await prisma.staffWarning.findFirst({ where: { id, guildId }, select: { staffUserId: true } });
    return warning ? member(warning.staffUserId) : null;
  }

  if (section === 'blacklist') return member(id ?? text(body.staffUserId));

  if (section && /^\d+$/.test(section)) return member(section);

  if (section === 'roles') {
    if (!id) return inScope(text(body.hierarchyId)) ? null : OUT_POLE;
    const ids = id === 'order' ? (Array.isArray(body.orderedRoleIds) ? body.orderedRoleIds.map(String) : []) : [id];
    if (!(await rolePoleIds(guildId, ids)).every(inScope)) return OUT_POLE;
    return 'hierarchyId' in body && !inScope(text(body.hierarchyId)) ? OUT_POLE : null;
  }

  if (section === 'hierarchies') {
    if (id === 'separators') return null;
    if (!id) return inScope(text(body.parentHierarchyId)) ? null : OUT_POLE;
    // L'import rattache en bloc les porteurs d'un rôle Discord, d'où qu'ils viennent.
    if (sub === 'import-roles') return "L'import d'un rôle est réservé aux administrateurs.";
    if (!inScope(id)) return OUT_POLE;
    // Supprimer ou céder le pôle qu'on dirige soi-même lèverait le cloisonnement.
    const pole = poles.find((entry) => entry.id === id);
    if (pole?.responsableUserId === actorId) {
      if (method === 'DELETE') return 'Seul un administrateur peut supprimer le pôle que tu diriges.';
      if ('responsableUserId' in body && text(body.responsableUserId) !== actorId) {
        return 'Seul un administrateur peut changer le responsable du pôle que tu diriges.';
      }
    }
    return null;
  }

  return null;
}
