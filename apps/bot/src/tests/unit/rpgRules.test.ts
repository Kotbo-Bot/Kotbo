import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_RPG_RULES,
  RPG_RULE_RANGES,
  clampRpgRuleInputs,
  fishRarityWeights,
  rpgRules,
} from '@kotbo/shared';

describe('rpgRules', () => {
  test('un serveur sans réglage garde les valeurs d origine', () => {
    expect(rpgRules(null)).toEqual({ ...DEFAULT_RPG_RULES });
    expect(rpgRules({})).toEqual({ ...DEFAULT_RPG_RULES });
  });

  test('les valeurs d origine sont celles d avant les réglages', () => {
    expect(DEFAULT_RPG_RULES).toEqual({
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
    });
  });

  test('la campagne se ferme comme l arène', () => {
    expect(rpgRules({ campaignEnabled: false }).campaignEnabled).toBe(false);
    expect(rpgRules({ campaignEnabled: null }).campaignEnabled).toBe(true);
  });

  test('reprend les réglages du serveur', () => {
    const rules = rpgRules({ arenaEnabled: false, arenaMinLevel: 10, reclassCost: 0, statPointsPerLevel: 5 });
    expect(rules.arenaEnabled).toBe(false);
    expect(rules.arenaMinLevel).toBe(10);
    expect(rules.reclassCost).toBe(0);
    expect(rules.statPointsPerLevel).toBe(5);
    expect(rules.respecCost).toBe(DEFAULT_RPG_RULES.respecCost);
  });

  test('ramène dans les bornes une valeur aberrante déjà en base', () => {
    const rules = rpgRules({ arenaMinLevel: 0, statPointsPerLevel: 500, disenchantCost: -10 });
    expect(rules.arenaMinLevel).toBe(RPG_RULE_RANGES.arenaMinLevel.min);
    expect(rules.statPointsPerLevel).toBe(RPG_RULE_RANGES.statPointsPerLevel.max);
    expect(rules.disenchantCost).toBe(RPG_RULE_RANGES.disenchantCost.min);
  });

  test('une valeur absente ou illisible retombe sur l origine', () => {
    const rules = rpgRules({ arenaEnergyCost: null, respecCost: Number.NaN, arenaEnabled: null });
    expect(rules.arenaEnergyCost).toBe(DEFAULT_RPG_RULES.arenaEnergyCost);
    expect(rules.respecCost).toBe(DEFAULT_RPG_RULES.respecCost);
    expect(rules.arenaEnabled).toBe(true);
  });
});

describe('clampRpgRuleInputs', () => {
  test('ne touche pas un champ que le client n a pas envoyé', () => {
    expect(clampRpgRuleInputs({})).toEqual({});
    expect(clampRpgRuleInputs({ reclassCost: 100 })).toEqual({ reclassCost: 100 });
  });

  test('un champ vidé dans le dashboard (null) ne change rien', () => {
    // Un prix effacé ne doit pas devenir gratuit.
    expect(clampRpgRuleInputs({ reclassCost: null, respecCost: 900 })).toEqual({ respecCost: 900 });
  });

  test('borne et arrondit ce qui est envoyé', () => {
    expect(clampRpgRuleInputs({ arenaCooldownMin: 99_999, classUnlockLevel: 2.7 })).toEqual({
      arenaCooldownMin: RPG_RULE_RANGES.arenaCooldownMin.max,
      classUnlockLevel: 2,
    });
  });
});

describe('fishRarityWeights', () => {
  test('reprend les poids réglés par rareté', () => {
    expect(fishRarityWeights(rpgRules({ fishWeightLegendary: 5, fishWeightCommon: 40 }))).toEqual({
      COMMON: 40, UNCOMMON: 25, RARE: 10, EPIC: 4, LEGENDARY: 5,
    });
  });

  test('une rareté à zéro ne sort plus', () => {
    expect(fishRarityWeights(rpgRules({ fishWeightLegendary: 0 })).LEGENDARY).toBe(0);
  });

  test('tout à zéro rendrait la pêche impossible : on garde les poids d origine', () => {
    const zero = { fishWeightCommon: 0, fishWeightUncommon: 0, fishWeightRare: 0, fishWeightEpic: 0, fishWeightLegendary: 0 };
    expect(fishRarityWeights(rpgRules(zero))).toEqual({ COMMON: 60, UNCOMMON: 25, RARE: 10, EPIC: 4, LEGENDARY: 1 });
  });
});

