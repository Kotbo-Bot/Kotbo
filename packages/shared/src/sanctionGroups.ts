/** Sanctions de groupe (comptes liés) : une copie porte `groupId` = id de la sanction d'origine. */

type GroupableSanction = { id: string; groupId?: string | null; targetUserId: string; targetTag: string | null };
export type SanctionGroupTarget = { userId: string; tag: string | null; sanctionId: string };

/**
 * Replie une sanction de groupe sur une seule ligne : la sanction d'origine
 * (ou, si elle n'est pas dans la liste, la première copie rencontrée) porte la
 * liste des autres comptes touchés. L'ordre d'entrée est conservé.
 */
export function collapseSanctionGroups<T extends GroupableSanction>(
  sanctions: T[],
): Array<T & { groupTargets: SanctionGroupTarget[] }> {
  type Row = T & { groupTargets: SanctionGroupTarget[] };
  const representative = new Map<string, Row>();
  const out: Row[] = [];

  for (const sanction of sanctions) {
    const key = sanction.groupId;
    if (!key) {
      out.push({ ...sanction, groupTargets: [] });
      continue;
    }
    const existing = representative.get(key);
    // L'origine passe devant une copie déjà vue : elle prend sa place dans la liste.
    if (existing && sanction.id === key) {
      const promoted = { ...sanction, groupTargets: [...existing.groupTargets, { userId: existing.targetUserId, tag: existing.targetTag, sanctionId: existing.id }] };
      out[out.indexOf(existing)] = promoted;
      representative.set(key, promoted);
      continue;
    }
    if (existing) {
      existing.groupTargets.push({ userId: sanction.targetUserId, tag: sanction.targetTag, sanctionId: sanction.id });
      continue;
    }
    const row = { ...sanction, groupTargets: [] };
    representative.set(key, row);
    out.push(row);
  }
  return out;
}
