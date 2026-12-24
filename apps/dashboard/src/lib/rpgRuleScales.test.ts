import { describe, expect, test } from 'bun:test';
import { DEFAULT_RPG_RULES, RPG_RULE_RANGES, type RpgRules } from '@kotbo/shared';
import {
  NORMAL_STEP,
  RULE_CARDS,
  STEP_COUNT,
  applyStep,
  cardDefaults,
  cardKeys,
  fishChances,
  isCardModified,
  stepOf,
  streakPreview,
} from './rpgRuleScales';

const rules = (patch: Partial<RpgRules> = {}): RpgRules => ({ ...DEFAULT_RPG_RULES, ...patch });

describe('catalogue des crans', () => {
  const scales = RULE_CARDS.flatMap((card) => card.scales);

  test('chaque réglette a cinq crans, et le cran du milieu donne les valeurs d origine', () => {
    for (const scale of scales) {
      expect(scale.steps).toHaveLength(STEP_COUNT);
      for (const [key, value] of Object.entries(scale.steps[NORMAL_STEP])) {
        expect<unknown>(value).toBe(DEFAULT_RPG_RULES[key as keyof RpgRules]);
      }
    }
  });

  test('chaque cran reste dans les bornes que le bot applique', () => {
    for (const scale of scales) {
      for (const step of scale.steps) {
        for (const [key, value] of Object.entries(step)) {
          const range = RPG_RULE_RANGES[key as keyof typeof RPG_RULE_RANGES];
          expect(value as number).toBeGreaterThanOrEqual(range.min);
          expect(value as number).toBeLessThanOrEqual(range.max);
        }
      }
    }
  });

  test('tous les crans d une réglette posent les mêmes clés', () => {
    for (const scale of scales) {
      const keys = Object.keys(scale.steps[0]).sort();
      for (const step of scale.steps) expect(Object.keys(step).sort()).toEqual(keys);
    }
  });

  test('en mode simple, chaque champ reste réglable : par une réglette ou en champ', () => {
    for (const card of RULE_CARDS) {
      const covered = [...card.scales.flatMap((scale) => Object.keys(scale.steps[0])), ...card.extraFields].sort();
      expect(covered).toEqual([...card.fields].sort());
    }
  });

  test('les identifiants de cartes et de réglettes sont uniques', () => {
    const ids = RULE_CARDS.map((card) => card.id);
    expect(new Set(ids).size).toBe(ids.length);
    const scaleIds = scales.map((scale) => scale.id);
    expect(new Set(scaleIds).size).toBe(scaleIds.length);
  });
});

describe('stepOf et applyStep', () => {
  const fishing = RULE_CARDS.find((card) => card.id === 'fishing')!.scales[0];

  test('les valeurs d origine tombent sur le cran du milieu', () => {
    expect(stepOf(rules(), fishing)).toBe(NORMAL_STEP);
  });

  test('un cran posé se relit', () => {
    expect(stepOf(rules(applyStep(fishing, 4)), fishing)).toBe(4);
  });

  test('une valeur entre deux crans ne correspond à aucun', () => {
    expect(stepOf(rules({ fishWeightCommon: 61 }), fishing)).toBeNull();
  });
});

describe('carte modifiée', () => {
  const village = RULE_CARDS.find((card) => card.id === 'village')!;

  test('aux valeurs d origine, la carte n est pas modifiée', () => {
    expect(isCardModified(rules(), village)).toBe(false);
  });

  test('un champ changé, ou l interrupteur coupé, la marque modifiée', () => {
    expect(isCardModified(rules({ guildBuildingCostPct: 150 }), village)).toBe(true);
    expect(isCardModified(rules({ villageEnabled: false }), village)).toBe(true);
  });

  test('rétablir ne touche qu aux clés de la carte, interrupteur compris', () => {
    const defaults = cardDefaults(village);
    expect(Object.keys(defaults).sort()).toEqual(cardKeys(village).sort());
    expect(defaults.villageEnabled).toBe(true);
    expect(defaults.guildBuildingCostPct).toBe(100);
    expect('arenaEnabled' in defaults).toBe(false);
  });
});

describe('aperçus', () => {
  test('chances de pêche en pourcentage, à l unité', () => {
    expect(fishChances(rules())).toEqual({ COMMON: 60, UNCOMMON: 25, RARE: 10, EPIC: 4, LEGENDARY: 1 });
  });

  test('une rareté à 0 sort à 0 %, et des poids tous nuls reprennent ceux d origine', () => {
    expect(fishChances(rules({ fishWeightLegendary: 0 })).LEGENDARY).toBe(0);
    expect(fishChances(rules({
      fishWeightCommon: 0, fishWeightUncommon: 0, fishWeightRare: 0, fishWeightEpic: 0, fishWeightLegendary: 0,
    })).COMMON).toBe(60);
  });

  test('série : majoration au 7e jour et jour où le plafond est atteint', () => {
    // Origine : +10 % du 2e au 6e jour (+50 %), puis +1 % par jour jusqu'à +100 %.
    expect(streakPreview(rules())).toEqual({ day7Pct: 51, capDay: 56 });
  });

  test('série : sans plafond atteignable, pas de jour de plafond', () => {
    expect(streakPreview(rules({ dailyStreakLateStepPct: 0 })).capDay).toBeNull();
  });
});
