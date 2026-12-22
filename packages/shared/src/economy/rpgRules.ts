/**
 * Règles du RPG réglées par serveur : arène, coûts des services, progression, bonus
 * quotidiens, donjons, raids, chances de pêche, campagne et village de guilde.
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
  // Série de récompenses journalières : gros palier les premiers jours, petit ensuite, plafond.
  dailyStreakEarlyStepPct: { min: 0, max: 100 },
  dailyStreakEarlyDays: { min: 0, max: 365 },
  dailyStreakLateStepPct: { min: 0, max: 100 },
  dailyStreakMaxBonusPct: { min: 0, max: 1_000 },
  /** Majoration de la première victoire du jour ; 0 la retire. */
  firstWinBonusPct: { min: 0, max: 1_000 },
  /** Inactivité au-delà de laquelle une partie de donjon est perdue. */
  dungeonIdleTimeoutMin: { min: 5, max: 1_440 },
  /**
   * Donjons par serveur. Chacun occupe une section de la salle, dont Discord limite le nombre
   * de composants : le réglage ne peut que baisser la limite d'origine.
   */
  dungeonsPerGuildMax: { min: 1, max: 20 },
  /** Part de l'enveloppe d'un raid versée à parts égales, le reste suivant les dégâts. */
  raidEqualSharePct: { min: 0, max: 100 },
  // Poids de tirage de chaque rareté de poisson.
  fishWeightCommon: { min: 0, max: 1_000 },
  fishWeightUncommon: { min: 0, max: 1_000 },
  fishWeightRare: { min: 0, max: 1_000 },
  fishWeightEpic: { min: 0, max: 1_000 },
  fishWeightLegendary: { min: 0, max: 1_000 },
  /** Pièces et XP des étapes et chapitres de la campagne, en % des valeurs d'origine. */
  campaignRewardPct: { min: 0, max: 1_000 },
  /** Objectifs comptés de la campagne (pas le niveau à atteindre), en % des valeurs d'origine. */
  campaignTargetPct: { min: 10, max: 1_000 },
  /** Coût des paliers du village de guilde, en % des valeurs d'origine. */
  guildBuildingCostPct: { min: 10, max: 1_000 },
  // Plafonds des avantages cumulés du village, en %. Les maximums bornent ce qu'un
  // serveur peut ouvrir : une boutique à −100 % donnerait tout.
  guildShopDiscountCapPct: { min: 0, max: 75 },
  guildForgeSuccessCapPct: { min: 0, max: 50 },
  guildXpBonusCapPct: { min: 0, max: 200 },
  guildCoinBonusCapPct: { min: 0, max: 200 },
} as const satisfies Record<string, IntRange>;

export type RpgRuleKey = keyof typeof RPG_RULE_RANGES;

/** Interrupteurs : une section fermée sort du menu du RPG. */
export const RPG_RULE_SWITCHES = ['arenaEnabled', 'campaignEnabled', 'villageEnabled'] as const;

export type RpgRuleSwitch = (typeof RPG_RULE_SWITCHES)[number];

export type RpgRules = Record<RpgRuleSwitch, boolean> & Record<RpgRuleKey, number>;

export const DEFAULT_RPG_RULES: Readonly<RpgRules> = {
  arenaEnabled: true,
  campaignEnabled: true,
  villageEnabled: true,
  arenaMinLevel: 5,
  arenaEnergyCost: 20,
  arenaCooldownMin: 5,
  reclassCost: 2_500,
  respecCost: 1_500,
  disenchantCost: 750,
  classUnlockLevel: 5,
  statPointsPerLevel: 3,
  dailyStreakEarlyStepPct: 10,
  dailyStreakEarlyDays: 5,
  dailyStreakLateStepPct: 1,
  dailyStreakMaxBonusPct: 100,
  firstWinBonusPct: 50,
  dungeonIdleTimeoutMin: 60,
  dungeonsPerGuildMax: 20,
  raidEqualSharePct: 30,
  fishWeightCommon: 60,
  fishWeightUncommon: 25,
  fishWeightRare: 10,
  fishWeightEpic: 4,
  fishWeightLegendary: 1,
  campaignRewardPct: 100,
  campaignTargetPct: 100,
  guildBuildingCostPct: 100,
  guildShopDiscountCapPct: 30,
  guildForgeSuccessCapPct: 15,
  guildXpBonusCapPct: 50,
  guildCoinBonusCapPct: 50,
};

export type RpgRulesSource = Partial<Record<RpgRuleSwitch, boolean | null>> & Partial<Record<RpgRuleKey, number | null>>;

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

  for (const key of RPG_RULE_SWITCHES) {
    const value = source[key];
    if (typeof value === 'boolean') rules[key] = value;
  }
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

/** Clé de réglage du poids de chaque rareté de poisson. */
export const FISH_WEIGHT_RULES = {
  COMMON: 'fishWeightCommon',
  UNCOMMON: 'fishWeightUncommon',
  RARE: 'fishWeightRare',
  EPIC: 'fishWeightEpic',
  LEGENDARY: 'fishWeightLegendary',
} as const satisfies Record<string, RpgRuleKey>;

export type FishRarityKey = keyof typeof FISH_WEIGHT_RULES;

function weightsOf(rules: Readonly<RpgRules>): Record<FishRarityKey, number> {
  const entries = Object.entries(FISH_WEIGHT_RULES).map(([rarity, key]) => [rarity, rules[key]]);
  return Object.fromEntries(entries) as Record<FishRarityKey, number>;
}

/**
 * Poids de tirage par rareté. Une rareté à zéro ne sort plus ; tout à zéro rendrait la pêche
 * impossible, on garde alors les poids d'origine.
 */
export function fishRarityWeights(rules: RpgRules): Record<FishRarityKey, number> {
  const weights = weightsOf(rules);
  const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
  return total > 0 ? weights : weightsOf(DEFAULT_RPG_RULES);
}

/** Barème de la série de récompenses quotidiennes, en majorations (0,1 = +10 %). */
export type DailyStreakScale = { earlyStep: number; earlyDays: number; lateStep: number; maxBonus: number };

/** Barème réglé par le serveur, saisi en pourcentages. */
export function dailyStreakScaleOf(rules: Pick<RpgRules, 'dailyStreakEarlyStepPct' | 'dailyStreakEarlyDays' | 'dailyStreakLateStepPct' | 'dailyStreakMaxBonusPct'>): DailyStreakScale {
  return {
    earlyStep: rules.dailyStreakEarlyStepPct / 100,
    earlyDays: rules.dailyStreakEarlyDays,
    lateStep: rules.dailyStreakLateStepPct / 100,
    maxBonus: rules.dailyStreakMaxBonusPct / 100,
  };
}

/**
 * Majoration de la série, entre 0 (premier jour) et le plafond. Barème d'origine : +10 % par
 * jour du 2ᵉ au 6ᵉ jour (+50 %), puis +1 % par jour, jusqu'à +100 %.
 */
export function dailyStreakBonus(streak: number, scale: Readonly<DailyStreakScale> = dailyStreakScaleOf(DEFAULT_RPG_RULES)): number {
  if (streak <= 1) return 0;
  const days = streak - 1;
  const early = Math.min(days, scale.earlyDays);
  const late = days - early;
  const bonus = early * scale.earlyStep + late * scale.lateStep;
  return Math.min(scale.maxBonus, Math.round(bonus * 100) / 100);
}
