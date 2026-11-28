import { DEFAULT_WORK_REWARD } from '@kotbo/shared';

/**
 * Prereglages d'economie : rythme des gains, du travail et de l'energie pose
 * d'un coup, sans reprendre les champs un par un.
 *
 * Un prereglage ne touche qu'au rythme. Le nom de la monnaie, son emoji et les
 * interrupteurs de modules (RPG, boutique, guildes) tiennent a l'identite du
 * serveur, qu'un prereglage n'a aucun moyen de deviner.
 */

export type EconomyPresetValues = {
  dailyRewardMin: number;
  dailyRewardMax: number;
  dailyCooldownHour: number;
  adventureCooldownMin: number;
  maxEnergy: number;
  energyRecoveryPerHour: number;
  workRewardMin: number;
  workRewardMax: number;
  workLevelBonus: number;
  workCooldownMin: number;
  workXpReward: number;
};

/**
 * Travail de chaque rythme, repris par les rythmes de l'onboarding. Le standard
 * est le reglage par defaut : un serveur qui l'avait choisi avant l'arrivee du
 * travail dans les prereglages s'y reconnait toujours.
 */
export type WorkPace = Pick<
  EconomyPresetValues,
  'workRewardMin' | 'workRewardMax' | 'workLevelBonus' | 'workCooldownMin' | 'workXpReward'
>;

export const WORK_PACES: Readonly<Record<'calm' | 'standard' | 'generous', WorkPace>> = {
  calm: { workRewardMin: 25, workRewardMax: 60, workLevelBonus: 5, workCooldownMin: 120, workXpReward: 10 },
  standard: { ...DEFAULT_WORK_REWARD },
  generous: { workRewardMin: 100, workRewardMax: 200, workLevelBonus: 20, workCooldownMin: 30, workXpReward: 25 },
};

export type EconomyPreset = {
  id: string;
  icon: string;
  values: EconomyPresetValues;
  /** Mis en avant dans la grille : le choix sur pour une guilde qui debute. */
  recommended?: boolean;
};

export const ECONOMY_PRESETS: readonly EconomyPreset[] = [
  {
    id: 'calm',
    icon: 'Clock',
    values: {
      dailyRewardMin: 25,
      dailyRewardMax: 75,
      dailyCooldownHour: 24,
      adventureCooldownMin: 60,
      maxEnergy: 60,
      energyRecoveryPerHour: 5,
      ...WORK_PACES.calm,
    },
  },
  {
    id: 'standard',
    icon: 'Star',
    recommended: true,
    values: {
      dailyRewardMin: 50,
      dailyRewardMax: 150,
      dailyCooldownHour: 20,
      adventureCooldownMin: 30,
      maxEnergy: 100,
      energyRecoveryPerHour: 10,
      ...WORK_PACES.standard,
    },
  },
  {
    id: 'generous',
    icon: 'Zap',
    values: {
      dailyRewardMin: 100,
      dailyRewardMax: 250,
      dailyCooldownHour: 12,
      adventureCooldownMin: 15,
      maxEnergy: 150,
      energyRecoveryPerHour: 20,
      ...WORK_PACES.generous,
    },
  },
];

/**
 * Pieces gagnees par jour via le daily. Le seul chiffre qui rende deux
 * prereglages comparables : un gain de 150 toutes les 24 h et un gain de 100
 * toutes les 12 h ne se classent pas dans l'ordre qu'on croit.
 */
export function economyDailyCoins(values: EconomyPresetValues): number {
  const average = (values.dailyRewardMin + values.dailyRewardMax) / 2;
  const claimsPerDay = 24 / Math.max(1, values.dailyCooldownHour);
  return Math.round(average * claimsPerDay);
}

/** Heures qu'il faut pour remplir la jauge d'energie depuis zero. */
export function economyEnergyRefillHours(values: EconomyPresetValues): number {
  return Math.round(values.maxEnergy / Math.max(1, values.energyRecoveryPerHour));
}

export function matchesEconomyPreset(
  preset: EconomyPreset,
  config: Partial<EconomyPresetValues>,
): boolean {
  return (Object.keys(preset.values) as Array<keyof EconomyPresetValues>)
    .every((key) => preset.values[key] === config[key]);
}

export function findEconomyPreset(config: Partial<EconomyPresetValues>): EconomyPreset | null {
  return ECONOMY_PRESETS.find((preset) => matchesEconomyPreset(preset, config)) ?? null;
}
