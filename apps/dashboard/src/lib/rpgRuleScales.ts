/**
 * Onglet Règles du jeu RPG : cartes et réglettes du mode simple.
 *
 * Toutes les cartes suivent le même schéma, pour qu'on apprenne à lire l'onglet une seule
 * fois : en mode simple, des réglettes à cinq crans aux mêmes libellés partout (de « Très
 * bas » à « Très élevé »), le cran du milieu donnant les valeurs d'origine, puis les
 * réglages qu'aucun cran ne résume ; en mode détaillé, tous les champs.
 *
 * Une réglette pose plusieurs valeurs d'un coup. Les valeurs restent la seule source : le
 * cran affiché est relu dans la configuration, jamais l'inverse.
 */
import {
  DEFAULT_RPG_RULES,
  FISH_WEIGHT_RULES,
  dailyStreakBonus,
  dailyStreakScaleOf,
  fishRarityWeights,
  type FishRarityKey,
  type RpgRuleKey,
  type RpgRuleSwitch,
  type RpgRules,
} from '@kotbo/shared';

export const STEP_COUNT = 5;
/** Cran des valeurs d'origine. */
export const NORMAL_STEP = 2;

export type RuleScale = {
  id: string;
  /** Cinq crans, du plus bas au plus élevé ; chacun pose les mêmes clés. */
  steps: Partial<Record<RpgRuleKey, number>>[];
};

export type RuleCard = {
  id: string;
  icon: string;
  /** Interrupteur qui ferme le thème dans le jeu. */
  toggle?: RpgRuleSwitch;
  scales: RuleScale[];
  /** Réglages qu'aucun cran ne résume, montrés en champs dans les deux modes. */
  extraFields: RpgRuleKey[];
  /** Tous les champs du mode détaillé, dans leur ordre d'affichage. */
  fields: RpgRuleKey[];
  preview?: 'fishing' | 'streak';
  /** Carte rarement touchée, rangée sous « Plus de réglages ». */
  folded?: boolean;
};

/** Cinq crans d'une seule valeur. */
function single(key: RpgRuleKey, values: number[]): RuleScale['steps'] {
  return values.map((value) => ({ [key]: value }));
}

/** Cinq crans de plusieurs valeurs, colonne par colonne. */
function columns(values: Partial<Record<RpgRuleKey, number[]>>): RuleScale['steps'] {
  return Array.from({ length: STEP_COUNT }, (_, index) =>
    Object.fromEntries(Object.entries(values).map(([key, column]) => [key, column![index]])));
}

const PERCENT_STEPS = [50, 75, 100, 150, 200];

export const RULE_CARDS: RuleCard[] = [
  {
    id: 'arena',
    icon: 'Swords',
    toggle: 'arenaEnabled',
    scales: [
      { id: 'duelPace', steps: columns({ arenaEnergyCost: [40, 30, 20, 10, 0], arenaCooldownMin: [30, 15, 5, 2, 0] }) },
    ],
    extraFields: ['arenaMinLevel'],
    fields: ['arenaMinLevel', 'arenaEnergyCost', 'arenaCooldownMin'],
  },
  {
    id: 'campaign',
    icon: 'Scroll',
    toggle: 'campaignEnabled',
    scales: [
      { id: 'campaignRewards', steps: single('campaignRewardPct', PERCENT_STEPS) },
      { id: 'campaignGoals', steps: single('campaignTargetPct', PERCENT_STEPS) },
    ],
    extraFields: [],
    fields: ['campaignRewardPct', 'campaignTargetPct'],
  },
  {
    id: 'village',
    icon: 'Home',
    toggle: 'villageEnabled',
    scales: [
      { id: 'villageCost', steps: single('guildBuildingCostPct', PERCENT_STEPS) },
      {
        id: 'villageCaps',
        steps: columns({
          guildShopDiscountCapPct: [15, 20, 30, 40, 50],
          guildForgeSuccessCapPct: [5, 10, 15, 20, 30],
          guildXpBonusCapPct: [25, 35, 50, 75, 100],
          guildCoinBonusCapPct: [25, 35, 50, 75, 100],
        }),
      },
    ],
    extraFields: [],
    fields: ['guildBuildingCostPct', 'guildShopDiscountCapPct', 'guildForgeSuccessCapPct', 'guildXpBonusCapPct', 'guildCoinBonusCapPct'],
  },
  {
    id: 'daily',
    icon: 'Gift',
    scales: [
      {
        id: 'streak',
        steps: columns({
          dailyStreakEarlyStepPct: [5, 8, 10, 15, 20],
          dailyStreakEarlyDays: [3, 4, 5, 7, 10],
          dailyStreakLateStepPct: [0, 1, 1, 2, 3],
          dailyStreakMaxBonusPct: [25, 50, 100, 150, 200],
        }),
      },
      { id: 'firstWin', steps: single('firstWinBonusPct', [0, 25, 50, 75, 100]) },
    ],
    extraFields: [],
    fields: ['dailyStreakEarlyStepPct', 'dailyStreakEarlyDays', 'dailyStreakLateStepPct', 'dailyStreakMaxBonusPct', 'firstWinBonusPct'],
    preview: 'streak',
  },
  {
    id: 'dungeons',
    icon: 'DoorOpen',
    scales: [
      { id: 'dungeonTimeout', steps: single('dungeonIdleTimeoutMin', [15, 30, 60, 120, 240]) },
      { id: 'raidEqualShare', steps: single('raidEqualSharePct', [0, 15, 30, 50, 75]) },
    ],
    extraFields: ['dungeonsPerGuildMax'],
    fields: ['dungeonIdleTimeoutMin', 'dungeonsPerGuildMax', 'raidEqualSharePct'],
  },
  {
    id: 'fishing',
    icon: 'Fish',
    scales: [
      {
        id: 'rareCatches',
        steps: columns({
          fishWeightCommon: [120, 90, 60, 45, 30],
          fishWeightUncommon: [40, 30, 25, 25, 25],
          fishWeightRare: [10, 12, 10, 15, 20],
          fishWeightEpic: [3, 4, 4, 8, 15],
          fishWeightLegendary: [1, 1, 1, 3, 8],
        }),
      },
    ],
    extraFields: [],
    fields: ['fishWeightCommon', 'fishWeightUncommon', 'fishWeightRare', 'fishWeightEpic', 'fishWeightLegendary'],
    preview: 'fishing',
  },
  {
    id: 'costs',
    icon: 'Coins',
    scales: [
      {
        id: 'servicePrices',
        steps: columns({
          reclassCost: [625, 1_250, 2_500, 5_000, 10_000],
          respecCost: [375, 750, 1_500, 3_000, 6_000],
          disenchantCost: [200, 375, 750, 1_500, 3_000],
        }),
      },
    ],
    extraFields: [],
    fields: ['reclassCost', 'respecCost', 'disenchantCost'],
    folded: true,
  },
  {
    id: 'progression',
    icon: 'TrendingUp',
    scales: [{ id: 'statPoints', steps: single('statPointsPerLevel', [1, 2, 3, 4, 5]) }],
    extraFields: ['classUnlockLevel'],
    fields: ['classUnlockLevel', 'statPointsPerLevel'],
    folded: true,
  },
];

/** Cran sur lequel tombe la configuration, `null` quand ses valeurs sont entre deux crans. */
export function stepOf(rules: Readonly<RpgRules>, scale: RuleScale): number | null {
  const index = scale.steps.findIndex((step) =>
    Object.entries(step).every(([key, value]) => rules[key as RpgRuleKey] === value));
  return index >= 0 ? index : null;
}

/** Valeurs posées par un cran. */
export function applyStep(scale: RuleScale, step: number): Partial<Record<RpgRuleKey, number>> {
  return { ...scale.steps[Math.min(STEP_COUNT - 1, Math.max(0, step))] };
}

/** Clés réglées par une carte, interrupteur compris. */
export function cardKeys(card: RuleCard): (RpgRuleKey | RpgRuleSwitch)[] {
  return card.toggle ? [card.toggle, ...card.fields] : [...card.fields];
}

/** Valeurs d'origine d'une carte, pour la rétablir sans toucher aux autres. */
export function cardDefaults(card: RuleCard): Partial<RpgRules> {
  return Object.fromEntries(cardKeys(card).map((key) => [key, DEFAULT_RPG_RULES[key]])) as Partial<RpgRules>;
}

export function isCardModified(rules: Readonly<RpgRules>, card: RuleCard): boolean {
  return cardKeys(card).some((key) => rules[key] !== DEFAULT_RPG_RULES[key]);
}

/** Chance réelle de chaque rareté de poisson, en % arrondis, telle que le jeu la tire. */
export function fishChances(rules: RpgRules): Record<FishRarityKey, number> {
  const weights = fishRarityWeights(rules);
  const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
  return Object.fromEntries(
    (Object.keys(FISH_WEIGHT_RULES) as FishRarityKey[]).map((rarity) => [rarity, Math.round((weights[rarity] * 100) / total)]),
  ) as Record<FishRarityKey, number>;
}

/** Au-delà, une série n'atteint jamais son plafond en pratique. */
const STREAK_PREVIEW_HORIZON = 3_650;

/** Majoration au 7ᵉ jour de série, et jour où le plafond est atteint (`null` s'il ne l'est jamais). */
export function streakPreview(rules: RpgRules): { day7Pct: number; capDay: number | null } {
  const scale = dailyStreakScaleOf(rules);
  let capDay: number | null = null;
  for (let day = 2; day <= STREAK_PREVIEW_HORIZON; day++) {
    if (dailyStreakBonus(day, scale) >= scale.maxBonus) {
      capDay = day;
      break;
    }
  }
  return { day7Pct: Math.round(dailyStreakBonus(7, scale) * 100), capDay };
}
