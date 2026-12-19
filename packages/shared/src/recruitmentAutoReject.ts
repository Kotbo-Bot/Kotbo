// Regles d'auto-refus des candidatures recues par le webhook Google Forms.

export interface AutoRejectRules {
  enabled: boolean;
  /** 0 : pas d'age minimum. */
  minAge: number;
  requireMic: boolean;
  /** Longueur minimale des reponses ouvertes ; 0 : pas de minimum. */
  minLength: number;
}

export const DEFAULT_AUTO_REJECT_RULES: AutoRejectRules = { enabled: true, minAge: 16, requireMic: true, minLength: 200 };

const bounded = (value: unknown, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, Math.round(value))) : fallback;

/** Tout champ absent ou invalide retombe sur la valeur par defaut. */
export function parseAutoRejectRules(raw: unknown): AutoRejectRules {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_AUTO_REJECT_RULES;
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
    minAge: bounded(r.minAge, 99, d.minAge),
    requireMic: typeof r.requireMic === 'boolean' ? r.requireMic : d.requireMic,
    minLength: bounded(r.minLength, 4000, d.minLength),
  };
}
