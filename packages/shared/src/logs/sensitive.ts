import type { LogAuditEntry } from './contract.js';

/** Ce que la règle regarde d'une entrée d'audit. */
export type SensitiveCandidate = Pick<LogAuditEntry, 'action' | 'module'> & { details?: string };

type SensitiveRule = {
  /** Identifiant stable, utile aux tests et à l'affichage d'un motif. */
  id: string;
  /** Appliquée au libellé d'action normalisé (minuscules, sans accents). */
  action: RegExp;
  /** Si fourni, le module normalisé doit aussi correspondre. */
  module?: RegExp;
};

/**
 * Règles « action à fort impact ». Les libellés d'audit sont du texte libre en
 * français (ou des codes `domaine.action`) : on compare donc sur une forme
 * normalisée. Ajouter une règle = ajouter une ligne ici, rien d'autre.
 */
export const SENSITIVE_LOG_RULES: readonly SensitiveRule[] = [
  { id: 'ban', action: /\b(ban|bannissement|bannir|softban)\b/ },
  { id: 'unban', action: /\b(deban|unban|debannissement)\w*/ },
  { id: 'kick', action: /\b(kick|expuls\w*|expulser)\b/ },
  // Coupure d'un module de sécurité / anti-raid / anti-spam / vision.
  { id: 'security-module-off', action: /(desactiv|coup|arret|disable|off)/, module: /(securit|raid|spam|shield|vision|captcha|automod|verification)/ },
  { id: 'raid-mode-off', action: /mode raid desactive/ },
  { id: 'role-permissions', action: /(permission|acces role)/, module: /(role|staff|securit|serveur)/ },
  { id: 'role-permissions-label', action: /(modification|mise a jour) .*permissions? .*role|permissions? .*role.*(modifi|mis)/ },
  { id: 'api-key-create', action: /creation cle api|api[ _.-]?key[ _.-]?create|creation .*cle (api|mcp)/ },
  { id: 'api-key-delete', action: /suppression cle api/ },
  { id: 'staff-rank', action: /\b(promotion|retrogradation|promote|demote)\b/ },
  { id: 'bulk-delete', action: /(suppression (en masse|groupee|en cascade)|purge (en cascade|massive|des messages)|bulk ?delete|nettoyage des bans)/ },
  { id: 'channel-delete', action: /suppression (du )?salon|channel[ _.-]?delete/ },
  { id: 'role-delete', action: /suppression (du )?role/ },
  { id: 'admin-access', action: /acces (admin|dashboard)|administrateur/, module: /(acces|role|staff)/ },
];

/** Minuscules, sans accents ni ponctuation superflue. */
export function normalizeLogText(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Première règle qui s'applique, ou `null`. */
export function matchSensitiveLogRule(entry: SensitiveCandidate): string | null {
  const action = normalizeLogText(entry.action ?? '');
  const mod = normalizeLogText(entry.module ?? '');
  for (const rule of SENSITIVE_LOG_RULES) {
    if (!rule.action.test(action)) continue;
    if (rule.module && !rule.module.test(mod)) continue;
    return rule.id;
  }
  return null;
}

export function isSensitiveLogAction(entry: SensitiveCandidate): boolean {
  return matchSensitiveLogRule(entry) !== null;
}
