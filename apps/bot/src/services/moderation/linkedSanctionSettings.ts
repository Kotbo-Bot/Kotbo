/**
 * Réglages des sanctions sur les comptes liés, rangés dans la métadonnée du
 * module « Comptes suspects » (`double_accounts`). Module à part pour rester
 * pur : la lecture de la métadonnée se teste sans base.
 */

export const PROPAGATION_KEYS = ['BAN', 'KICK', 'TIMEOUT', 'JAIL', 'SOFTBAN', 'WARN'] as const;
export type PropagationKey = (typeof PROPAGATION_KEYS)[number];

export interface LinkedSanctionSettings {
  /** Types de sanction recopiés sur les comptes liés (un bannissement temporaire suit BAN). */
  propagate: Record<PropagationKey, boolean>;
  /** Mode Piège : un compte lié qui rejoint ou écrit pendant une sanction en cours la reçoit aussi. */
  trapMode: boolean;
  /** Un compte lié absent au moment de la sanction la reçoit à son arrivée. */
  sanctionOnJoin: boolean;
  /** Un seul compte par personne : les comptes secondaires sont mis en Jail. */
  oneAccountPerPerson: boolean;
  /** Lier sans revue quand la vérification donne la même IP et le même appareil. */
  autoLinkStrongSignals: boolean;
}

// Avant ces réglages, toute sanction était recopiée : les valeurs par défaut gardent ce comportement.
export const DEFAULT_LINKED_SANCTION_SETTINGS: LinkedSanctionSettings = {
  propagate: { BAN: true, KICK: true, TIMEOUT: true, JAIL: true, SOFTBAN: true, WARN: true },
  trapMode: false,
  sanctionOnJoin: true,
  oneAccountPerPerson: false,
  autoLinkStrongSignals: true,
};

export function propagationKeyOf(type: string): PropagationKey | null {
  if (type === 'TEMP_BAN') return 'BAN';
  return (PROPAGATION_KEYS as readonly string[]).includes(type) ? (type as PropagationKey) : null;
}

/** Lit `metadata.linkedSanctions`, en ignorant tout ce qui n'est pas un booléen. */
export function parseLinkedSanctionSettings(metadata: unknown): LinkedSanctionSettings {
  const raw = (metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>).linkedSanctions : null) as
    | Record<string, unknown>
    | null
    | undefined;
  const d = DEFAULT_LINKED_SANCTION_SETTINGS;
  if (!raw || typeof raw !== 'object') return { ...d, propagate: { ...d.propagate } };

  const bool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
  const rawPropagate = (raw.propagate && typeof raw.propagate === 'object' ? raw.propagate : {}) as Record<string, unknown>;
  const propagate = { ...d.propagate };
  for (const key of PROPAGATION_KEYS) propagate[key] = bool(rawPropagate[key], d.propagate[key]);

  return {
    propagate,
    trapMode: bool(raw.trapMode, d.trapMode),
    sanctionOnJoin: bool(raw.sanctionOnJoin, d.sanctionOnJoin),
    oneAccountPerPerson: bool(raw.oneAccountPerPerson, d.oneAccountPerPerson),
    autoLinkStrongSignals: bool(raw.autoLinkStrongSignals, d.autoLinkStrongSignals),
  };
}

/**
 * Le principal d'un groupe : celui choisi par le staff s'il fait partie du
 * groupe, sinon le compte Discord le plus ancien (les ids Discord croissent
 * avec la date de création).
 */
export function pickPrimary(groupIds: string[], chosen: string[]): string {
  const picked = groupIds.find((id) => chosen.includes(id));
  if (picked) return picked;
  return [...groupIds].sort((a, b) => (a.length - b.length) || a.localeCompare(b))[0];
}

type GroupableSanction = { id: string; groupId: string | null; targetUserId: string; targetTag: string | null };

/**
 * Replie une sanction de groupe sur une seule ligne : la sanction d'origine
 * (ou, si elle n'est pas dans la liste, la première copie rencontrée) porte la
 * liste des autres comptes touchés. L'ordre d'entrée est conservé.
 */
export function collapseSanctionGroups<T extends GroupableSanction>(
  sanctions: T[],
): Array<T & { groupTargets: Array<{ userId: string; tag: string | null; sanctionId: string }> }> {
  const representative = new Map<string, T & { groupTargets: Array<{ userId: string; tag: string | null; sanctionId: string }> }>();
  const out: Array<T & { groupTargets: Array<{ userId: string; tag: string | null; sanctionId: string }> }> = [];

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
