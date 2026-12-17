/**
 * Règles du RPG réglées par serveur : arène, coûts des services, progression.
 *
 * Partagé entre le bot, qui les applique, et le dashboard, dont les champs doivent
 * proposer exactement les bornes que le bot accepte. Les valeurs d'origine sont celles
 * qui étaient écrites en dur avant les réglages : un serveur qui n'y touche pas ne voit
 * aucune différence.
 */

import { clampEconomyInt, type IntRange } from './rewards.js';

export const RPG_RULE_RANGES = {
  arenaMinLevel: { min: 1, max: 1_000 },
  arenaEnergyCost: { min: 0, max: 1_000 },
  arenaCooldownMin: { min: 0, max: 1_440 },
  reclassCost: { min: 0, max: 1_000_000 },
  respecCost: { min: 0, max: 1_000_000 },
  disenchantCost: { min: 0, max: 1_000_000 },
  classUnlockLevel: { min: 1, max: 1_000 },
  statPointsPerLevel: { min: 0, max: 20 },
} as const satisfies Record<string, IntRange>;

export type RpgRuleKey = keyof typeof RPG_RULE_RANGES;

export type RpgRules = { arenaEnabled: boolean } & Record<RpgRuleKey, number>;

export const DEFAULT_RPG_RULES: Readonly<RpgRules> = {
  arenaEnabled: true,
  arenaMinLevel: 5,
  arenaEnergyCost: 20,
  arenaCooldownMin: 5,
  reclassCost: 2_500,
  respecCost: 1_500,
  disenchantCost: 750,
  classUnlockLevel: 5,
  statPointsPerLevel: 3,
};

export type RpgRulesSource = { arenaEnabled?: boolean | null } & Partial<Record<RpgRuleKey, number | null>>;

const RULE_KEYS = Object.keys(RPG_RULE_RANGES) as RpgRuleKey[];

/**
 * Règles effectives d'un serveur, lues sur sa configuration économique.
 *
 * Une valeur hors bornes déjà en base est ramenée dans les bornes plutôt que refusée :
 * le jeu doit rester jouable même si la base a été modifiée à la main.
 */
export function rpgRules(source: RpgRulesSource | null | undefined): RpgRules {
  const rules: RpgRules = { ...DEFAULT_RPG_RULES };
  if (!source) return rules;

  if (typeof source.arenaEnabled === 'boolean') rules.arenaEnabled = source.arenaEnabled;
  for (const key of RULE_KEYS) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      rules[key] = clampEconomyInt(value, RPG_RULE_RANGES[key]);
    }
  }
  return rules;
}

/**
 * Borne les règles envoyées par le dashboard ou le MCP.
 *
 * Un champ omis reste omis, et un champ vidé (`null`) aussi : un prix effacé dans la
 * page ne doit pas devenir gratuit.
 */
export function clampRpgRuleInputs(input: Partial<Record<RpgRuleKey, number | null>>): Partial<Record<RpgRuleKey, number>> {
  const clamped: Partial<Record<RpgRuleKey, number>> = {};
  for (const key of RULE_KEYS) {
    const value = input[key];
    if (typeof value === 'number') clamped[key] = clampEconomyInt(value, RPG_RULE_RANGES[key]);
  }
  return clamped;
}
