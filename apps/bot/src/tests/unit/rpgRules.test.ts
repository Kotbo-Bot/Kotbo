import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_RPG_RULES,
  RPG_RULE_RANGES,
  clampRpgRuleInputs,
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
      arenaMinLevel: 5,
      arenaEnergyCost: 20,
      arenaCooldownMin: 5,
      reclassCost: 2_500,
      respecCost: 1_500,
      disenchantCost: 750,
      classUnlockLevel: 5,
      statPointsPerLevel: 3,
    });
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
