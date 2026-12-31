import { Prisma } from '@prisma/client';
import { withoutCoinGain } from '../analytics/coinGainTracking.js';
import prisma from '../../utils/db.js';
import { DEFAULT_WORK_REWARD, fishRarityWeights, rollReward, rpgRules, workCooldownMs, workSalary, type RpgRules } from '@kotbo/shared';
import { upsertRetryingRace } from '../../utils/upsertRetry.js';
import { logger } from '../../utils/logger.js';
import { kotboEventBus } from '@kotbo/core';
import { isShopItemAvailable, normalizeRpgGuildLevel, type ShopModuleState } from './economyPolicy.js';
import { seedRpgContent } from './rpg/rpgSeedService.js';
import { SKILL_POINTS_PER_LEVEL } from './rpg/rpgSkillTree.js';
import { loadGuildPerksForMember } from './rpg/rpgGuildBuildingService.js';
import { discountedPrice } from './rpg/rpgGuildBuildings.js';
import { applyDailyStreak, dailyStreakScaleOf, nextDailyStreak } from './rpg/rpgDailyStreakPolicy.js';
import {
  ALL_EQUIPMENT_SLOTS,
  SLOT_ITEM_FIELD,
  firstFreeAccessorySlot,
  isAccessorySlot,
  itemIdInSlot,
  slotForItemType,
  slotHoldingItem,
  unlockedAccessorySlots,
  type EquipmentSlot,
  type SlottedProfile,
} from './rpg/rpgEquipment.js';
import { addInventoryQuantity, freePlainCopies, lockRpgProfile, lockRpgProfiles, takeInventoryQuantity, takeItemInstance } from './rpg/rpgInventoryWrites.js';
import { listPlayableAdventureEvents } from './rpg/rpgAdventureEventService.js';
import { deleteAllGuildTitles, grantTitle } from './rpg/rpgTitleService.js';
import { buildFishBook, type FishBook } from './rpg/rpgFishBook.js';
import { rollFishSpecies } from './rpg/rpgFishCatalog.js';
import { listActiveFish } from './rpg/rpgFishService.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { LocalizedError } from '../../utils/userFacingError.js';
import * as m from '../../lib/paraglide/messages.js';

// Cooldown tracker for in-memory message activity (to prevent spam farming)
const messageActivityCooldown = new Map<string, number>();
const MAX_ACTIVITY_COOLDOWNS = 100_000;
let activityCooldownChecks = 0;

function maintainActivityCooldowns(now: number): void {
  activityCooldownChecks++;
  if (activityCooldownChecks % 2_048 !== 0 && messageActivityCooldown.size < MAX_ACTIVITY_COOLDOWNS) return;

  // Le cooldown vocal (2 min) est le plus long : toute entrée plus ancienne
  // est définitivement inutile.
  for (const [key, lastReward] of messageActivityCooldown) {
    if (now - lastReward >= 120_000) messageActivityCooldown.delete(key);
  }
  while (messageActivityCooldown.size >= MAX_ACTIVITY_COOLDOWNS) {
    const oldest = messageActivityCooldown.keys().next().value as string | undefined;
    if (!oldest) break;
    messageActivityCooldown.delete(oldest);
  }
}

/**
 * Énergie max qu'un joueur peut gagner au-dessus de celle du serveur. Assez haut pour ne
 * pas brider les serveurs qui poussent la personnalisation, assez bas pour qu'une somme
 * reste loin des bornes d'un entier en base.
 */
export const RPG_BONUS_MAX_ENERGY_CAP = 2_000_000;

/** Énergie max d'un joueur : celle du serveur, plus ce qu'il a gagné. */
export function playerMaxEnergy(config: { maxEnergy: number }, profile: { bonusMaxEnergy?: number | null }): number {
  return config.maxEnergy + Math.max(0, profile.bonusMaxEnergy ?? 0);
}

/** Règles du RPG du serveur (arène, coûts des services, progression), bornées. */
export async function getRpgRules(guildId: string): Promise<RpgRules> {
  return rpgRules(await getOrCreateEconomyConfig(guildId));
}

/**
 * Gets or creates the global/local economy configuration for a guild.
 */
export async function getOrCreateEconomyConfig(guildId: string) {
  const config = await prisma.economyConfig.findUnique({
    where: { guildId }
  });

  if (config) return config;

  // `upsert` plutôt que `create` : deux interactions simultanées du même serveur
  // (deux membres qui ouvrent `/rpg` en même temps) passaient toutes les deux le
  // `findUnique` ci-dessus et la seconde plantait sur la contrainte d'unicité.
  return upsertRetryingRace(() => prisma.economyConfig.upsert({
    where: { guildId },
    update: {},
    create: {
      guildId,
      enabled: false,
      rpgEnabled: false,
      guildsEnabled: false,
      shopEnabled: false,
      currencyName: 'KotboCoins',
      currencyEmoji: '🪙',
      currencyIcon: null,
      dailyRewardMin: 50,
      dailyRewardMax: 150,
      dailyCooldownHour: 20,
      adventureCooldownMin: 30,
      maxEnergy: 100,
      energyRecoveryPerHour: 10,
      maxBetAmount: 1000,
      maxDailyBets: 20,
      maxTransferAmount: 5000,
      transferCooldownMin: 15,
      ...DEFAULT_WORK_REWARD
    }
  }));
}

/**
 * Injecte le catalogue RPG par défaut (objets, monstres, événements, recettes).
 * Conservé sous ce nom pour les appelants historiques ; le contenu vit désormais dans
 * `rpg/rpgContent.ts` et le seed incrémental dans `rpg/rpgSeedService.ts`.
 */
export function seedDefaults(): Promise<void> {
  return seedRpgContent();
}

/**
 * Une ligne d'inventaire à zéro ou en négatif peut subsister d'anciennes écritures
 * concurrentes : elle est masquée plutôt que supprimée, pour ne toucher à aucune donnée.
 */
const RPG_PROFILE_INCLUDE = {
  rpgGuild: true,
  inventory: {
    where: { quantity: { gt: 0 } },
    include: { item: true }
  }
} satisfies Prisma.RpgProfileInclude;

/**
 * Points rendus par le temps écoulé, la fraction servant de chance d'en gagner un de plus.
 * Les PV et l'énergie partagent un seul compteur : l'arrondi inférieur perdait à chaque
 * lecture la fraction du plus lent des deux, et un joueur actif ne regagnait aucun PV.
 */
export function regenPoints(hours: number, perHour: number, roll = Math.random()): number {
  return Math.floor(hours * perHour + roll);
}

/**
 * Gets or creates the RPG and economy profile for a user.
 */
export async function getOrCreateRpgProfile(guildId: string, userId: string) {
  await seedDefaults(); // Make sure defaults are loaded

  let profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
    include: RPG_PROFILE_INCLUDE
  });

  if (!profile) {
    // `upsert` : deux clics d'un nouveau joueur passaient tous deux le `findUnique` et le
    // second échouait sur la contrainte d'unicité.
    profile = await upsertRetryingRace(() => prisma.rpgProfile.upsert({
      where: { guildId_userId: { guildId, userId } },
      update: {},
      create: {
        guildId,
        userId,
        balance: 0,
        level: 1,
        xp: 0,
        health: 100,
        maxHealth: 100,
        energy: 100,
        attack: 10,
        defense: 10,
        speed: 10
      },
      include: RPG_PROFILE_INCLUDE
    }));
  }

  // Auto recovery of health and energy based on time elapsed since the last energy tick.
  // NB: this uses a dedicated `lastEnergyTick` timestamp rather than `updatedAt`, because
  // `updatedAt` is bumped by any write to the row (pay, gambling, shop...) which would
  // otherwise silently reset the regen window and make energy appear to never recover.
  const now = Date.now();
  const lastTick = (profile.lastEnergyTick ?? profile.updatedAt).getTime();
  const diffHours = (now - lastTick) / (1000 * 60 * 60);

  if (diffHours >= 0.1) {
    const config = await getOrCreateEconomyConfig(guildId);

    // Recover health (e.g. 5 HP per hour) and energy
    const hpToRecover = regenPoints(diffHours, 5);
    const energyToRecover = regenPoints(diffHours, config.energyRecoveryPerHour);

    // Le compteur avance même sans gain, sinon relire le profil retenterait le tirage.
    // Gain relatif et conditionné au tick lu : une écriture absolue écrasait une potion
    // bue ou un combat lancé depuis une autre fenêtre entre la lecture et l'écriture.
    const regenerated = await prisma.$executeRaw`
      UPDATE "rpg_profiles"
      SET "health" = GREATEST("health", LEAST("maxHealth", "health" + ${hpToRecover})),
          "energy" = GREATEST(0, LEAST(${config.maxEnergy} + GREATEST(0, "bonusMaxEnergy"), GREATEST(0, "energy") + ${energyToRecover})),
          "lastEnergyTick" = ${new Date(now)}
      WHERE "id" = ${profile.id}
        AND ${profile.lastEnergyTick === null
          ? Prisma.sql`"lastEnergyTick" IS NULL`
          : Prisma.sql`"lastEnergyTick" = ${profile.lastEnergyTick}`}
    `;

    if (regenerated > 0) {
      profile = await prisma.rpgProfile.findUniqueOrThrow({
        where: { id: profile.id },
        include: RPG_PROFILE_INCLUDE
      });
    }
  }

  return profile;
}

/**
 * Handles activity balance and XP rewards on text message or vocal usage.
 */
export async function handleUserActivity(guildId: string, userId: string, type: 'text' | 'voice') {
  const key = `${guildId}:${userId}:${type}`;
  const now = Date.now();
  maintainActivityCooldowns(now);
  const lastReward = messageActivityCooldown.get(key) || 0;
  
  // Cooldown to avoid spam farming: 1 min for text, 2 min for voice gains
  const cooldownMs = type === 'text' ? 60000 : 120000;
  if (now - lastReward < cooldownMs) return;
  // Posé avant toute attente : deux messages au même instant seraient payés deux fois.
  messageActivityCooldown.delete(key);
  messageActivityCooldown.set(key, now);

  const config = await getOrCreateEconomyConfig(guildId);
  if (!config.enabled) return;

  const amount = type === 'text' ? Math.floor(Math.random() * 4) + 1 : Math.floor(Math.random() * 8) + 3; // 1-4 coins for chat, 3-10 for voice
  const xpReward = type === 'text' ? 2 : 5;

  await prisma.rpgProfile.upsert({
    where: { guildId_userId: { guildId, userId } },
    update: {
      balance: { increment: amount },
      xp: { increment: xpReward }
    },
    create: {
      guildId,
      userId,
      balance: amount,
      xp: xpReward
    }
  });

  // Level Up Check
  await checkLevelUp(guildId, userId);
}

/** XP nécessaire pour passer du niveau `level` au suivant. */
export function xpRequiredForLevel(level: number): number {
  return level * 100;
}

/** Vrai si l'objet occupe l'un des trois emplacements d'équipement du profil. */
export function isItemEquipped(profile: SlottedProfile, itemId: string): boolean {
  return slotHoldingItem(profile, itemId) !== null;
}

/**
 * Checks if a player has leveled up and updates their stats.
 *
 * Boucle sur les paliers : un gain d'XP important (boss, drop admin) peut couvrir
 * plusieurs niveaux d'un coup, et l'ancienne version n'en accordait qu'un seul en
 * laissant le surplus bloqué jusqu'au prochain gain d'XP.
 */
export async function checkLevelUp(guildId: string, userId: string) {
  // Croissance automatique volontairement faible (+1 par stat) : l'essentiel de la
  // progression passe désormais par les points à répartir, qui rendent chaque personnage
  // différent au lieu de faire monter tout le monde sur la même courbe.
  const AUTO_STATS_INCREASE = 1;
  const MAX_HEALTH_INCREASE = 8;
  const MAX_LEVELS_PER_CALL = 100; // garde-fou contre une boucle infinie sur données corrompues
  const { statPointsPerLevel } = await getRpgRules(guildId);

  // Tout s'écrit par incrément, sous condition que le niveau n'ait pas bougé depuis la
  // lecture : réécrire l'XP et les stats lues effaçait un gain d'XP ou un point investi
  // entre-temps, et deux montées simultanées se seraient accordées deux fois. Si la
  // condition échoue, un autre appel est passé : on relit et on recommence.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const profile = await prisma.rpgProfile.findUnique({
      where: { guildId_userId: { guildId, userId } }
    });

    if (!profile) return null;

    let level = profile.level;
    let consumedXp = 0;
    let gained = 0;

    while (profile.xp - consumedXp >= xpRequiredForLevel(level) && gained < MAX_LEVELS_PER_CALL) {
      consumedXp += xpRequiredForLevel(level);
      level += 1;
      gained += 1;
    }

    if (gained === 0) return null;

    const applied = await prisma.rpgProfile.updateMany({
      where: { id: profile.id, level: profile.level, xp: { gte: consumedXp } },
      data: {
        level: { increment: gained },
        xp: { decrement: consumedXp },
        maxHealth: { increment: MAX_HEALTH_INCREASE * gained },
        attack: { increment: AUTO_STATS_INCREASE * gained },
        defense: { increment: AUTO_STATS_INCREASE * gained },
        speed: { increment: AUTO_STATS_INCREASE * gained },
        statPoints: { increment: statPointsPerLevel * gained },
        // Deux monnaies de progression distinctes : les points de caractéristiques montent
        // les stats de base, les points de compétence achètent des nœuds d'arbre. Les
        // confondre ferait de l'arbre un second curseur de statistiques.
        skillPoints: { increment: SKILL_POINTS_PER_LEVEL * gained }
      }
    });
    if (applied.count === 0) continue;

    const leveled = await prisma.rpgProfile.findUnique({ where: { id: profile.id } });
    if (!leveled) return level;

    // Le soin complet vise les PV max effectifs : `maxHealth` ne porte que la base, et y
    // plafonner laissait de côté ce qu'apportent équipement, enchantements, arbre et titre.
    // Calculé après la montée, qui peut ouvrir un emplacement d'accessoire.
    const { loadEffectiveStats } = await import('./combatService.js');
    const { maxHealth } = await loadEffectiveStats(leveled);
    await prisma.rpgProfile.update({ where: { id: profile.id }, data: { health: maxHealth } });

    logger.info('EconomyService', `Player ${userId} leveled up to Level ${level} in Guild ${guildId}`);
    return level;
  }

  return null;
}

/** Règle la montée de niveau après un gain d'XP, et rend le niveau atteint s'il a changé. */
export async function levelUpAfter(guildId: string, userId: string, levelBefore: number): Promise<number | null> {
  await checkLevelUp(guildId, userId);
  const after = await prisma.rpgProfile.findUnique({ where: { guildId_userId: { guildId, userId } }, select: { level: true } });
  return after && after.level > levelBefore ? after.level : null;
}

/**
 * Claims the daily KotboCoins reward.
 */
export async function claimDaily(guildId: string, userId: string) {
  const config = await getOrCreateEconomyConfig(guildId);
  if (!config.enabled) throw new LocalizedError((locale) => m.eco_err_module_disabled({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);
  const now = new Date();
  const cooldownMs = config.dailyCooldownHour * 60 * 60 * 1000;

  if (profile.lastDaily) {
    const diff = now.getTime() - profile.lastDaily.getTime();

    if (diff < cooldownMs) {
      const remainingMs = cooldownMs - diff;
      const hours = Math.floor(remainingMs / (1000 * 60 * 60));
      const minutes = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));
      return {
        success: false,
        cooldown: true,
        remainingHours: hours,
        remainingMinutes: minutes
      };
    }
  }

  const baseReward = rollReward(config.dailyRewardMin, config.dailyRewardMax);
  const streak = nextDailyStreak(profile.lastDaily, profile.dailyStreak ?? 0, now, cooldownMs);
  const reward = applyDailyStreak(baseReward, streak, dailyStreakScaleOf(rpgRules(config)));

  // La condition sur `lastDaily` garde la réclamation atomique : deux clics simultanés ne
  // comptent qu'une fois, et la série lue plus haut est celle qu'elle prolonge.
  const claimed = await prisma.rpgProfile.updateMany({
    where: {
      id: profile.id,
      OR: [
        { lastDaily: null },
        { lastDaily: { lte: new Date(now.getTime() - cooldownMs) } },
      ],
    },
    data: {
      balance: { increment: reward },
      lastDaily: now,
      dailyStreak: streak
    }
  });

  if (claimed.count === 0) {
    const current = await prisma.rpgProfile.findUnique({
      where: { id: profile.id },
      select: { lastDaily: true },
    });
    const lastDaily = current?.lastDaily ?? now;
    const remainingMs = Math.max(0, cooldownMs - (now.getTime() - lastDaily.getTime()));
    return {
      success: false,
      cooldown: true,
      remainingHours: Math.floor(remainingMs / (1000 * 60 * 60)),
      remainingMinutes: Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60))
    };
  }

  const updated = await prisma.rpgProfile.findUnique({
    where: { id: profile.id },
    select: { balance: true },
  });

  return {
    success: true,
    cooldown: false,
    reward,
    baseReward,
    streak,
    newBalance: updated?.balance ?? profile.balance + reward
  };
}

export const ADVENTURE_ENERGY_COST = 20;

/**
 * Initiates a travel adventure.
 */
export async function startTravel(guildId: string, userId: string, destination: string, durationMin: number) {
  const config = await getOrCreateEconomyConfig(guildId);
  if (!config.rpgEnabled) throw new LocalizedError((locale) => m.rpg_err_adventure_disabled({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);
  if (profile.isTraveling) throw new LocalizedError((locale) => m.rpg_err_travel_already({}, { locale }));
  if (profile.health <= 0) throw new LocalizedError((locale) => m.rpg_err_travel_no_health({}, { locale }));
  if (profile.energy < ADVENTURE_ENERGY_COST) throw new LocalizedError((locale) => m.rpg_err_travel_energy({ cost: ADVENTURE_ENERGY_COST }, { locale }));

  if (profile.lastTravelEndedAt) {
    const cooldownMs = config.adventureCooldownMin * 60 * 1000;
    const diff = Date.now() - profile.lastTravelEndedAt.getTime();
    if (diff < cooldownMs) {
      const remainingMin = Math.ceil((cooldownMs - diff) / (1000 * 60));
      throw new LocalizedError((locale) => m.rpg_err_travel_cooldown({ minutes: remainingMin }, { locale }));
    }
  }

  // Atomic guard: only decrement energy if the row still has enough at write time,
  // so two near-simultaneous energy-consuming actions can't both pass a stale check
  // and push energy below zero.
  const result = await prisma.rpgProfile.updateMany({
    where: { id: profile.id, energy: { gte: ADVENTURE_ENERGY_COST }, isTraveling: false },
    data: {
      isTraveling: true,
      travelDestination: destination,
      travelDurationMin: durationMin,
      travelStartedAt: new Date(),
      energy: { decrement: ADVENTURE_ENERGY_COST }
    }
  });

  if (result.count === 0) {
    throw new LocalizedError((locale) => m.rpg_err_travel_start_failed({}, { locale }));
  }

  return {
    destination,
    durationMin
  };
}

/**
 * Hash déterministe (FNV-1a 32 bits) utilisé pour tirer l'événement d'un voyage.
 */
function hashString(value: string): number {
  let hash = 2_166_136_261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

/**
 * Sélectionne l'événement d'aventure d'un voyage donné.
 *
 * Le tirage est *déterministe* (dérivé du profil + de l'heure de départ) et non
 * aléatoire : sinon il suffisait de fermer puis rouvrir la vue Voyage pour retirer
 * un nouvel événement jusqu'à tomber sur le plus rentable.
 */
function pickTravelEvent<T extends { id: string; choices: Array<{ minLevel?: number | null }> }>(
  events: T[],
  profile: { id: string; level: number; travelStartedAt: Date | null },
): T | null {
  const ordered = [...events].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const start = hashString(`${profile.id}:${profile.travelStartedAt?.getTime() ?? 0}`);
  // Un événement dont tous les choix demandent un niveau trop haut bloquerait le voyage :
  // on passe au suivant.
  for (let i = 0; i < ordered.length; i += 1) {
    const event = ordered[(start + i) % ordered.length];
    if (event.choices.some((choice) => !choice.minLevel || profile.level >= choice.minLevel)) return event;
  }
  return null;
}

/**
 * Resolves a travel event for a user. Returns the adventure event if travel is complete.
 */
export async function resolveTravel(guildId: string, userId: string) {
  const config = await getOrCreateEconomyConfig(guildId);
  if (!config.rpgEnabled) throw new LocalizedError((locale) => m.rpg_err_adventure_disabled({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);
  if (!profile.isTraveling) throw new LocalizedError((locale) => m.rpg_err_travel_none_current({}, { locale }));

  const now = Date.now();
  const start = profile.travelStartedAt ? profile.travelStartedAt.getTime() : 0;
  const elapsedMin = (now - start) / (1000 * 60);

  if (elapsedMin < profile.travelDurationMin) {
    const remainingMin = Math.ceil(profile.travelDurationMin - elapsedMin);
    return {
      complete: false,
      remainingMinutes: remainingMin
    };
  }

  // Copies du serveur et événements retirés du tirage résolus ici : lire la table
  // directement ferait tomber sur un original que le serveur a remplacé ou désactivé.
  const event = pickTravelEvent(await listPlayableAdventureEvents(guildId), profile);

  if (!event) {
    // End travel peacefully if no playable event
    await prisma.rpgProfile.update({
      where: { id: profile.id },
      data: {
        isTraveling: false,
        travelDestination: null,
        travelDurationMin: 0,
        travelStartedAt: null,
        lastTravelEndedAt: new Date()
      }
    });

    return {
      complete: true,
      noEvent: true
    };
  }

  await prisma.rpgProfile.update({
    where: { id: profile.id },
    data: {
      lastEventAt: new Date()
    }
  });

  return {
    complete: true,
    noEvent: false,
    event
  };
}

/**
 * Submits a choice for the active travel event and applies consequences.
 */
export async function chooseAdventureOutcome(guildId: string, userId: string, eventId: string, choiceIndex: number) {
  const config = await getOrCreateEconomyConfig(guildId);
  if (!config.rpgEnabled) throw new LocalizedError((locale) => m.rpg_err_adventure_disabled({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);
  if (!profile.isTraveling) throw new LocalizedError((locale) => m.rpg_err_travel_none({}, { locale }));

  // Le voyage doit réellement être arrivé à son terme : sans ce contrôle, un bouton
  // encore affiché dans un ancien message permettait de résoudre instantanément un
  // nouveau voyage sans en attendre la durée.
  const elapsedMin = (Date.now() - (profile.travelStartedAt?.getTime() ?? 0)) / (1000 * 60);
  if (elapsedMin < profile.travelDurationMin) {
    throw new LocalizedError((locale) => m.rpg_err_travel_unfinished({ minutes: Math.ceil(profile.travelDurationMin - elapsedMin) }, { locale }));
  }

  // …et il doit s'agir de l'événement réellement tiré pour CE voyage, sinon un bouton
  // d'un voyage précédent permettait de choisir l'événement le plus rentable.
  const event = pickTravelEvent(await listPlayableAdventureEvents(guildId), profile);
  if (!event || event.id !== eventId) {
    throw new LocalizedError((locale) => m.rpg_err_travel_event_mismatch({}, { locale }));
  }

  const choice = event.choices[choiceIndex];

  if (!choice) throw new LocalizedError((locale) => m.rpg_err_choice_invalid({}, { locale }));

  // Validate Level Requirement
  if (choice.minLevel && profile.level < choice.minLevel) {
    throw new LocalizedError((locale) => m.rpg_err_choice_level({ level: choice.minLevel, current: profile.level }, { locale }));
  }

  // Apply consequences. Add modifiers based on ATK, DEF, SPD depending on event choices
  let finalHpEffect = choice.hpEffect || 0;
  let finalCoinEffect = choice.coinEffect || 0;
  let finalXpEffect = choice.xpEffect || 0;

  // Add RNG scaling: 25% chance of critical success (extra coins/xp) or critical failure (more hp loss)
  const rng = Math.random();
  let critical: 'failure' | 'success' | null = null;
  if (rng < 0.2 && finalHpEffect < 0) {
    finalHpEffect = Math.floor(finalHpEffect * 1.5);
    critical = 'failure';
  } else if (rng > 0.8 && (finalCoinEffect > 0 || finalXpEffect > 0)) {
    finalCoinEffect = Math.floor(finalCoinEffect * 1.5);
    finalXpEffect = Math.floor(finalXpEffect * 1.5);
    critical = 'success';
  }

  // Plafond aux PV max effectifs : celui des PV de base retirait les PV bonus de
  // l'équipement même quand l'événement soignait.
  const { loadEffectiveStats } = await import('./combatService.js');
  const { maxHealth } = await loadEffectiveStats(profile);
  const healthDelta = Math.max(0, Math.min(maxHealth, profile.health + finalHpEffect)) - profile.health;
  // PV, pièces et XP bougent par incrément : réécrire « solde lu + effet » effaçait tout gain
  // ou dépense survenu depuis la lecture (une vente, un transfert). La perte reste bornée à
  // ce que le joueur possédait, comme avant.
  const coinDelta = Math.max(-profile.balance, finalCoinEffect);
  const xpDelta = Math.max(-profile.xp, finalXpEffect);

  // Garde atomique sur `isTraveling` : un double-clic rapide sur le même bouton de
  // choix ne peut plus encaisser deux fois les récompenses du même événement.
  const resolved = await prisma.rpgProfile.updateMany({
    where: { id: profile.id, isTraveling: true },
    data: {
      health: { increment: healthDelta },
      balance: { increment: coinDelta },
      xp: { increment: xpDelta },
      isTraveling: false, // End travel on resolution
      travelDestination: null,
      travelDurationMin: 0,
      travelStartedAt: null,
      lastEventAt: null,
      lastTravelEndedAt: new Date()
    }
  });

  if (resolved.count === 0) {
    throw new LocalizedError((locale) => m.rpg_err_adventure_resolved({}, { locale }));
  }

  // Une dépense faite entre la lecture et l'écriture a pu faire passer la perte sous zéro :
  // le plancher d'avant est rétabli.
  await prisma.rpgProfile.updateMany({ where: { id: profile.id, balance: { lt: 0 } }, data: { balance: 0 } });
  // Même plancher pour l'XP : une montée de niveau réglée entre-temps a pu la consommer.
  await prisma.rpgProfile.updateMany({ where: { id: profile.id, xp: { lt: 0 } }, data: { xp: 0 } });
  await prisma.rpgProfile.updateMany({ where: { id: profile.id, health: { lt: 0 } }, data: { health: 0 } });
  // Une potion bue pendant la résolution s'ajoute au soin de l'événement, sans dépasser le plafond.
  if (healthDelta > 0) {
    await prisma.rpgProfile.updateMany({ where: { id: profile.id, health: { gt: maxHealth } }, data: { health: maxHealth } });
  }
  const after = await prisma.rpgProfile.findUnique({ where: { id: profile.id }, select: { balance: true, xp: true, health: true } });
  const newHp = after?.health ?? profile.health + healthDelta;
  const newBalance = after?.balance ?? Math.max(0, profile.balance + coinDelta);
  const newXp = after?.xp ?? Math.max(0, profile.xp + xpDelta);

  const levelUp = await checkLevelUp(guildId, userId);

  // Le titre suit le choix réellement résolu : la garde sur `isTraveling` ci-dessus assure
  // qu'un double clic ne passe jamais jusqu'ici deux fois. Un titre déjà possédé ne revient
  // pas, et un incident sur le titre ne doit pas faire échouer l'aventure déjà encaissée.
  const title = choice.titleId
    ? await grantTitle(profile.id, choice.titleId).catch((err) => {
      logger.warn('Economy', `Titre d'aventure non attribué à ${userId} :`, err);
      return null;
    })
    : null;

  return {
    choiceText: choice.text,
    titleName: title?.name ?? null,
    hpEffect: finalHpEffect,
    // Ce qui a vraiment bougé : une perte ne dépasse pas ce que le joueur avait.
    coinEffect: coinDelta,
    xpEffect: xpDelta,
    newHp,
    newBalance,
    newXp,
    critical,
    levelUp
  };
}

/**
 * État des modules dont la boutique vend les récompenses.
 *
 * Lu à chaque affichage et à chaque achat : un module éteint entre-temps doit retirer ses
 * objets de la vente sans qu'on ait à toucher au catalogue.
 */
export async function getShopModuleState(guildId: string): Promise<ShopModuleState> {
  const [levelConfig, guild, economy, levelingOn] = await Promise.all([
    prisma.levelConfig.findUnique({ where: { guildId }, select: { enabled: true } }),
    prisma.guild.findUnique({ where: { id: guildId }, select: { clansEnabled: true, clanPointsFromRpg: true } }),
    prisma.economyConfig.findUnique({ where: { guildId }, select: { enabled: true, raidEnabled: true } }),
    // Le réglage ne dit pas tout : l'offre ou une pause peuvent couper le module.
    isModuleEnabled(guildId, 'leveling'),
  ]);

  return {
    levelingEnabled: levelingOn && (levelConfig?.enabled ?? false),
    clanPointsEnabled: Boolean(guild?.clansEnabled && guild.clanPointsFromRpg),
    raidEnabled: Boolean(economy?.enabled && economy.raidEnabled),
  };
}

/**
 * Soigne et rend de l'énergie par incrément borné, jamais par réécriture d'une valeur lue.
 *
 * Les PV ne descendent jamais sous leur valeur courante : un personnage déjà au-dessus du
 * plafond passé (bonus d'équipement) ne doit pas perdre de PV en buvant une potion.
 */
async function restoreVitals(
  tx: Prisma.TransactionClient,
  profileId: string,
  gains: { hp: number; energy: number; maxHealth: number; maxEnergy: number },
): Promise<{ health: number; energy: number }> {
  await tx.$executeRaw`
    UPDATE "rpg_profiles"
    SET "health" = GREATEST("health", LEAST(${gains.maxHealth}, "health" + ${gains.hp})),
        "energy" = GREATEST("energy", LEAST(${gains.maxEnergy}, GREATEST(0, "energy") + ${gains.energy}))
    WHERE "id" = ${profileId}
  `;
  return tx.rpgProfile.findUniqueOrThrow({ where: { id: profileId }, select: { health: true, energy: true } });
}

/**
 * Purchases an item from the shop.
 */
/**
 * Objet du catalogue commun ou de ce serveur. Filtré en base et non après lecture : en
 * réseau, l'objet est rangé sous le serveur principal.
 */
function findGuildItem(guildId: string, itemId: string) {
  return prisma.rpgItem.findFirst({ where: { id: itemId, OR: [{ guildId: null }, { guildId }] } });
}

/** Achat le plus gros que la boutique accepte en une fois. */
export const MAX_SHOP_BUY_QUANTITY = 25;

/**
 * Achete un objet de la boutique, en un ou plusieurs exemplaires.
 *
 * La quantite est bornee ici et pas seulement dans les boutons : le `customId`
 * qui la porte vient du client et ne prouve rien.
 */
export async function buyShopItem(guildId: string, userId: string, itemId: string, quantity = 1) {
  const config = await getOrCreateEconomyConfig(guildId);
  if (!config.shopEnabled) throw new LocalizedError((locale) => m.rpg_err_shop_disabled({}, { locale }));

  const qty = Math.min(Math.max(Math.floor(quantity) || 1, 1), MAX_SHOP_BUY_QUANTITY);

  const profile = await getOrCreateRpgProfile(guildId, userId);
  const [item, modules] = await Promise.all([
    findGuildItem(guildId, itemId),
    getShopModuleState(guildId),
  ]);

  if (!isShopItemAvailable(item, item?.guildId ?? guildId, modules)) {
    throw new LocalizedError((locale) => m.rpg_err_shop_item_unavailable({}, { locale }));
  }

  // L'échoppe du village applique sa remise ici, sur le prix réellement débité : la
  // calculer à l'affichage seulement ferait payer le plein tarif au moment de valider.
  const perks = await loadGuildPerksForMember(guildId, userId);
  const unitPrice = discountedPrice(item.price, perks.shopDiscount);
  const total = unitPrice * qty;

  const insufficient = () => new LocalizedError((locale) => m.rpg_err_shop_cost({ total, currency: `${config.currencyEmoji ?? ''} ${config.currencyName}`.trim() }, { locale }));
  if (profile.balance < total) throw insufficient();

  // Débit conditionnel : le solde lu plus haut peut être périmé, et un double clic
  // achetait deux fois avec l'argent d'un seul achat, solde négatif à la clé.
  const newBalance = await prisma.$transaction(async (tx) => {
    const debited = await tx.rpgProfile.updateMany({
      where: { id: profile.id, balance: { gte: total } },
      data: { balance: { decrement: total } }
    });
    if (debited.count === 0) throw insufficient();

    await addInventoryQuantity(tx, profile.id, item.id, qty);

    const after = await tx.rpgProfile.findUniqueOrThrow({ where: { id: profile.id }, select: { balance: true } });
    return after.balance;
  });

  return {
    itemName: item.name,
    quantity: qty,
    price: total,
    unitPrice,
    /** Prix catalogue, pour afficher la remise obtenue plutôt que de la taire. */
    listUnitPrice: item.price,
    discount: perks.shopDiscount,
    newBalance
  };
}

/**
 * Équipe - ou déséquipe si l'objet est déjà porté - une arme, une armure ou un accessoire.
 *
 * INVARIANT : cette fonction n'écrit QUE la référence d'équipement et son niveau de forge.
 * Les statistiques du profil restent les stats de base ; les bonus sont recalculés à la
 * lecture par `getEffectiveStats`. Aucune dérive de statistiques n'est donc possible.
 *
 * Le basculement équiper/déséquiper est indispensable : sans lui, un objet équipé ne pouvait
 * plus jamais être vendu ni donné, `sellShopItem` refusant tout objet porté.
 */
/**
 * Équipe, change ou retire un exemplaire d'un objet.
 *
 * `copy` désigne l'exemplaire visé : l'identifiant d'un exemplaire forgé, ou `plain` pour
 * un exemplaire ordinaire. Viser l'exemplaire déjà porté le retire ; viser un autre
 * exemplaire d'un objet porté l'échange sans libérer l'emplacement. Sans `copy` (anciens
 * boutons), l'objet porté se retire, et un objet libre s'équipe avec son exemplaire le
 * plus forgé.
 */
export async function equipInventoryItem(guildId: string, userId: string, itemId: string, copy?: string) {
  const profile = await getOrCreateRpgProfile(guildId, userId);

  const inventoryEntry = await prisma.rpgInventoryItem.findUnique({
    where: {
      rpgProfileId_itemId: {
        rpgProfileId: profile.id,
        itemId
      }
    },
    include: { item: true }
  });

  if (!inventoryEntry || inventoryEntry.quantity <= 0) {
    throw new LocalizedError((locale) => m.rpg_err_item_not_in_inventory({}, { locale }));
  }

  const item = inventoryEntry.item;
  const kind = slotForItemType(item.type);
  if (!kind) {
    throw new LocalizedError((locale) => m.rpg_err_equip_type({}, { locale }));
  }

  return prisma.$transaction(async (tx) => {
    await lockRpgProfile(tx, profile.id);
    const current = await tx.rpgProfile.findUniqueOrThrow({ where: { id: profile.id } });
    const instances = await tx.rpgItemInstance.findMany({
      where: { rpgProfileId: profile.id, itemId: item.id },
      orderBy: [{ upgrade: 'desc' }, { createdAt: 'asc' }],
    });
    const stock = await tx.rpgInventoryItem.findUnique({
      where: { rpgProfileId_itemId: { rpgProfileId: profile.id, itemId: item.id } },
      select: { quantity: true },
    });
    const plainCount = Math.max(0, (stock?.quantity ?? 0) - instances.length);

    const occupied = slotHoldingItem(current, item.id);
    const wornCopy = occupied ? (instances.find((instance) => instance.equipped)?.id ?? 'plain') : null;
    const target = copy ?? (occupied ? wornCopy : (instances[0]?.id ?? 'plain'));

    if (target === 'plain' ? plainCount < 1 : !instances.some((instance) => instance.id === target)) {
      throw new LocalizedError((locale) => m.rpg_err_copy_not_in_inventory({}, { locale }));
    }

    const markWorn = (instanceId: string | null) => Promise.all([
      tx.rpgItemInstance.updateMany({
        where: { rpgProfileId: profile.id, itemId: item.id, ...(instanceId ? { id: { not: instanceId } } : {}) },
        data: { equipped: false },
      }),
      instanceId
        ? tx.rpgItemInstance.update({ where: { id: instanceId }, data: { equipped: true } })
        : Promise.resolve(null),
    ]);

    if (occupied && target === wornCopy) {
      await tx.rpgProfile.update({ where: { id: profile.id }, data: { [SLOT_ITEM_FIELD[occupied]]: null } });
      await markWorn(null);
      return { itemName: item.name, type: item.type, slot: occupied, equipped: false };
    }

    if (occupied) {
      await markWorn(target === 'plain' ? null : target);
      return { itemName: item.name, type: item.type, slot: occupied, equipped: true };
    }

    if (item.levelRequired > 0 && current.level < item.levelRequired) {
      throw new LocalizedError((locale) => m.rpg_err_item_level({ level: item.levelRequired, current: current.level }, { locale }));
    }

    // Un accessoire va dans le premier emplacement ouvert et libre. Quand ils sont tous
    // pris, on refuse plutôt que d'en écraser un au hasard : c'est au joueur de dire
    // lequel de ses accessoires il abandonne.
    let slot: EquipmentSlot = kind;
    if (isAccessorySlot(kind)) {
      const free = firstFreeAccessorySlot(current, current.level);
      if (!free) {
        const open = unlockedAccessorySlots(current.level).length;
        throw new LocalizedError((locale) => m.rpg_err_accessory_slots_full({ slots: open, item: item.name }, { locale }));
      }
      slot = free;
    }

    // L'objet chassé de l'emplacement n'est plus porté : son exemplaire forgé perd sa marque.
    const replaced = itemIdInSlot(current, slot);
    if (replaced && replaced !== item.id) {
      await tx.rpgItemInstance.updateMany({ where: { rpgProfileId: profile.id, itemId: replaced }, data: { equipped: false } });
    }
    await tx.rpgProfile.update({ where: { id: profile.id }, data: { [SLOT_ITEM_FIELD[slot]]: item.id } });
    await markWorn(target === 'plain' ? null : target);

    return { itemName: item.name, type: item.type, slot, equipped: true };
  });
}

/**
 * Consumes a Potion from inventory.
 */
export async function consumePotionItem(guildId: string, userId: string, itemId: string) {
  const profile = await getOrCreateRpgProfile(guildId, userId);

  const owned = profile.inventory.find((entry) => entry.itemId === itemId);
  if (!owned) throw new LocalizedError((locale) => m.rpg_err_potion_not_owned({}, { locale }));

  const item = owned.item;
  if (item.type !== 'POTION') throw new LocalizedError((locale) => m.rpg_err_not_consumable({}, { locale }));

  const restoredHp = item.hpRestore || 0;
  const restoredEnergy = item.energyRestore || 0;

  // Le plafond de soin est celui du combat, équipement et bonus compris : plafonner aux PV
  // de base faisait perdre des PV à un personnage équipé qui buvait une potion.
  const { loadEffectiveStats } = await import('./combatService.js');
  const [config, stats] = await Promise.all([getOrCreateEconomyConfig(guildId), loadEffectiveStats(profile)]);

  // La potion est retirée sous verrou : une autre fenêtre de `/rpg` qui l'a déjà bue ou
  // vendue fait échouer celle-ci, au lieu de soigner une seconde fois avec le même flacon.
  const vitals = await prisma.$transaction(async (tx) => {
    await lockRpgProfile(tx, profile.id);
    const taken = await takeInventoryQuantity(tx, profile.id, itemId, 1);
    if (!taken) throw new LocalizedError((locale) => m.rpg_err_potion_gone({}, { locale }));

    return restoreVitals(tx, profile.id, {
      hp: restoredHp,
      energy: restoredEnergy,
      maxHealth: stats.maxHealth,
      maxEnergy: playerMaxEnergy(config, profile),
    });
  });

  const newHp = vitals.health;
  const newEnergy = vitals.energy;

  // Les récompenses des modules voisins (XP de niveaux, points de clan) ne sont pas versées
  // ici : elles demandent le client Discord. Elles remontent à l'appelant, qui l'a.
  return {
    itemName: item.name,
    restoredHp,
    restoredEnergy,
    newHp,
    newEnergy,
    levelXpReward: item.levelXpReward,
    clanPointsReward: item.clanPointsReward,
    raidAssaultBonus: item.raidAssaultBonus
  };
}

export const RPG_GUILD_CREATE_COST = 500;
export const RPG_GUILD_NAME_MIN = 3;
export const RPG_GUILD_NAME_MAX = 32;

/** Guilde RPG d'un serveur retrouvée par son nom, insensible à la casse. */
export async function findRpgGuildByName(guildId: string, name: string) {
  return prisma.rpgGuild.findFirst({
    where: { guildId, name: { equals: name.trim(), mode: 'insensitive' } },
  });
}

/**
 * Fait passer à une guilde les paliers que son XP accumulée lui ouvre.
 *
 * L'écriture est conditionnée à l'état exact qui a servi au calcul : deux versements
 * simultanés ne peuvent donc pas se recouvrir. Le perdant ne fait rien, et ce n'est pas
 * grave - l'XP, elle, est bien en base, et le versement suivant la convertira.
 */
async function levelUpRpgGuild(rpgGuildId: string, current: { level: number; xp: number }) {
  const next = normalizeRpgGuildLevel(current);
  if (next.level === current.level) return { level: current.level, levelUp: null };

  const applied = await prisma.rpgGuild.updateMany({
    where: { id: rpgGuildId, level: current.level, xp: current.xp },
    data: { level: next.level, xp: next.xp },
  });
  if (applied.count === 0) return { level: current.level, levelUp: null };

  return { level: next.level, levelUp: next.level };
}

/**
 * Crédite une guilde RPG de l'XP gagnée collectivement, et rend le niveau atteint.
 *
 * C'est le pendant des points de clan pour les serveurs qui jouent en équipes du jeu : sans
 * ça, abattre le boss du raid ne rapportait rien à la guilde elle-même, qui ne montait qu'à
 * coups de dépôts au trésor.
 *
 * Le gain est ajouté par incrément et non réécrit à partir d'une lecture : un raid et une
 * quête qui se terminent dans la même seconde créditeraient sinon la même guilde à partir
 * du même état, et l'un des deux gains disparaîtrait.
 */
export async function awardRpgGuildXp(rpgGuildId: string, amount: number): Promise<{ level: number; levelUp: number | null } | null> {
  const gain = Math.max(0, Math.trunc(Number(amount) || 0));
  if (gain === 0) return null;

  // Une guilde dissoute entre le dernier assaut et le versement ne doit pas faire échouer
  // la distribution du reste des récompenses.
  const bumped = await prisma.rpgGuild.updateMany({
    where: { id: rpgGuildId },
    data: { xp: { increment: gain } },
  });
  if (bumped.count === 0) return null;

  const rpgGuild = await prisma.rpgGuild.findUnique({ where: { id: rpgGuildId }, select: { level: true, xp: true } });
  if (!rpgGuild) return null;

  return levelUpRpgGuild(rpgGuildId, rpgGuild);
}

/**
 * Creates an RPG Guild.
 */
export async function createRpgGuild(guildId: string, userId: string, name: string, description?: string) {
  const config = await getOrCreateEconomyConfig(guildId);
  if (!config.guildsEnabled) throw new LocalizedError((locale) => m.rpg_err_guilds_disabled({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);
  if (profile.rpgGuildId) throw new LocalizedError((locale) => m.rpg_err_guild_already_member({}, { locale }));

  if (profile.balance < RPG_GUILD_CREATE_COST) {
    throw new LocalizedError((locale) => m.rpg_err_guild_create_cost({ cost: RPG_GUILD_CREATE_COST }, { locale }));
  }

  const cleanName = name.trim();
  if (cleanName.length < RPG_GUILD_NAME_MIN || cleanName.length > RPG_GUILD_NAME_MAX) {
    throw new LocalizedError((locale) => m.rpg_err_guild_name_length({ min: RPG_GUILD_NAME_MIN, max: RPG_GUILD_NAME_MAX }, { locale }));
  }

  // L'unicité en base est sensible à la casse, la recherche par nom ne l'est pas : sans ce
  // contrôle, « Les Loups » et « les loups » coexistaient et rejoindre l'une revenait à
  // tomber sur l'autre. Les doublons exacts, eux, remontaient l'erreur Prisma brute.
  const twin = await findRpgGuildByName(guildId, cleanName);
  if (twin) throw new LocalizedError((locale) => m.rpg_err_guild_name_taken({ name: twin.name }, { locale }));

  // Débit et adhésion dans une seule transaction, sous condition : un double clic créait
  // deux guildes et débitait deux fois un solde qui ne couvrait qu'une création.
  return prisma.$transaction(async (tx) => {
    const paid = await tx.rpgProfile.updateMany({
      where: { id: profile.id, rpgGuildId: null, balance: { gte: RPG_GUILD_CREATE_COST } },
      data: { balance: { decrement: RPG_GUILD_CREATE_COST } }
    });
    if (paid.count === 0) {
      throw new LocalizedError((locale) => m.rpg_err_guild_create_failed({ cost: RPG_GUILD_CREATE_COST }, { locale }));
    }

    const rpgGuild = await tx.rpgGuild.create({
      data: {
        guildId,
        name: cleanName,
        description: description?.trim() || null,
        ownerId: userId
      }
    });

    // La condition sur `rpgGuildId` garde la place : une seconde création concurrente
    // échoue ici et toute sa transaction, débit compris, est annulée.
    const joined = await tx.rpgProfile.updateMany({
      where: { id: profile.id, rpgGuildId: null },
      data: { rpgGuildId: rpgGuild.id }
    });
    if (joined.count === 0) throw new LocalizedError((locale) => m.rpg_err_guild_already_member({}, { locale }));

    return rpgGuild;
  });
}

/**
 * Joins an RPG Guild.
 */
export async function joinRpgGuild(guildId: string, userId: string, rpgGuildId: string) {
  const config = await getOrCreateEconomyConfig(guildId);
  if (!config.guildsEnabled) throw new LocalizedError((locale) => m.rpg_err_guilds_disabled({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);
  if (profile.rpgGuildId) throw new LocalizedError((locale) => m.rpg_err_guild_leave_first({}, { locale }));

  return prisma.$transaction(async (tx) => {
    // Guilde verrouillée le temps de compter : deux arrivées simultanées ne prennent pas la même place.
    await tx.$queryRaw`SELECT 1 FROM "rpg_guilds" WHERE "id" = ${rpgGuildId} FOR UPDATE`;
    // Serveur filtré en base : en réseau, la guilde est rangée sous le serveur principal.
    const targetGuild = await tx.rpgGuild.findFirst({
      where: { id: rpgGuildId, guildId },
      include: { _count: { select: { members: true } } }
    });

    if (!targetGuild) {
      throw new LocalizedError((locale) => m.rpg_err_guild_missing({}, { locale }));
    }

    // Guild member limit: 10 members + 2 per guild level
    const maxMembers = 10 + targetGuild.level * 2;
    if (targetGuild._count.members >= maxMembers) {
      throw new LocalizedError((locale) => m.rpg_err_guild_full({}, { locale }));
    }

    const joined = await tx.rpgProfile.updateMany({
      where: { id: profile.id, rpgGuildId: null },
      data: { rpgGuildId: targetGuild.id }
    });
    if (joined.count === 0) throw new LocalizedError((locale) => m.rpg_err_guild_leave_first({}, { locale }));

    return targetGuild;
  });
}

/**
 * Leaves the current RPG Guild.
 */
export async function leaveRpgGuild(guildId: string, userId: string) {
  const profile = await getOrCreateRpgProfile(guildId, userId);
  if (!profile.rpgGuildId) throw new LocalizedError((locale) => m.rpg_err_guild_not_member({}, { locale }));

  const rpgGuildId = profile.rpgGuildId;
  return prisma.$transaction(async (tx) => {
    // Même verrou que pour rejoindre : ni arrivée pendant la dissolution, ni legs à un partant.
    await tx.$queryRaw`SELECT 1 FROM "rpg_guilds" WHERE "id" = ${rpgGuildId} FOR UPDATE`;
    const rpgGuild = await tx.rpgGuild.findUnique({
      where: { id: rpgGuildId },
      include: { members: { select: { userId: true } } }
    });
    if (!rpgGuild) throw new LocalizedError((locale) => m.rpg_err_guild_missing({}, { locale }));

    const left = await tx.rpgProfile.updateMany({
      where: { id: profile.id, rpgGuildId },
      data: { rpgGuildId: null }
    });
    if (left.count === 0) throw new LocalizedError((locale) => m.rpg_err_guild_not_member({}, { locale }));

    if (rpgGuild.ownerId === userId) {
      const heir = rpgGuild.members.find((member) => member.userId !== userId);
      if (!heir) {
        await tx.rpgGuild.delete({ where: { id: rpgGuildId } });
        return { dissolved: true };
      }
      await tx.rpgGuild.update({ where: { id: rpgGuildId }, data: { ownerId: heir.userId } });
    }

    return { dissolved: false, guildName: rpgGuild.name };
  });
}

/**
 * Deposits KotboCoins into the RPG Guild treasury.
 */
export async function depositToRpgGuildTreasury(guildId: string, userId: string, amount: number) {
  if (amount <= 0) throw new LocalizedError((locale) => m.rpg_err_amount_invalid({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);
  if (!profile.rpgGuildId) throw new LocalizedError((locale) => m.rpg_err_treasury_no_guild({}, { locale }));

  if (profile.balance < amount) {
    throw new LocalizedError((locale) => m.rpg_err_coins_insufficient({}, { locale }));
  }

  // Guild level up logic based on treasury contributions: 1 XP per coin deposited
  const rpgGuild = await prisma.rpgGuild.findUnique({
    where: { id: profile.rpgGuildId }
  });

  if (!rpgGuild) throw new LocalizedError((locale) => m.rpg_err_guild_missing({}, { locale }));

  // Trésor et XP montent par incrément, les paliers se règlent après : deux dons versés
  // dans la même seconde partiraient sinon du même état lu, et l'un des deux serait perdu.
  // Débit sous condition : deux dons simultanés passaient tous deux le contrôle de solde
  // ci-dessus, laissant un solde négatif et un trésor gonflé.
  const credited = await prisma.$transaction(async (tx) => {
    const debited = await tx.rpgProfile.updateMany({
      where: { id: profile.id, rpgGuildId: rpgGuild.id, balance: { gte: amount } },
      data: { balance: { decrement: amount } }
    });
    if (debited.count === 0) throw new LocalizedError((locale) => m.rpg_err_coins_insufficient({}, { locale }));

    return tx.rpgGuild.update({
      where: { id: rpgGuild.id },
      data: {
        treasury: { increment: amount },
        xp: { increment: amount }
      },
      select: { level: true, xp: true }
    });
  });

  const { levelUp } = await levelUpRpgGuild(rpgGuild.id, credited);

  return { amount, levelUp };
}

/**
 * Revend un objet de l'inventaire à la boutique à 50% de son prix d'achat.
 */
/**
 * Vend un exemplaire d'un objet possédé.
 *
 * `minOwned` refuse la vente si le joueur en possède moins que ce nombre au moment de vendre.
 * Le bouton de revente du butin s'en sert pour ne vendre que l'exemplaire gagné au combat :
 * s'il a déjà été vendu, un second clic tomberait sinon sur un exemplaire possédé avant.
 *
 * `instanceId` vend un exemplaire forgé précis ; sans lui, un exemplaire ordinaire libre.
 */
export async function sellShopItem(
  guildId: string,
  userId: string,
  itemId: string,
  options: { minOwned?: number; instanceId?: string } = {},
) {
  const config = await getOrCreateEconomyConfig(guildId);
  if (!config.shopEnabled) throw new LocalizedError((locale) => m.rpg_err_shop_disabled({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);
  const owned = profile.inventory.find((entry) => entry.itemId === itemId);
  if (!owned) {
    throw new LocalizedError((locale) => m.rpg_err_item_not_in_inventory({}, { locale }));
  }

  const item = owned.item;
  const sellPrice = Math.floor(item.price * 0.5);

  const newBalance = await prisma.$transaction(async (tx) => {
    await lockRpgProfile(tx, profile.id);

    // Relu sous verrou : l'objet a pu être équipé depuis une autre fenêtre entre-temps.
    const current = await tx.rpgProfile.findUniqueOrThrow({ where: { id: profile.id } });
    const stock = await tx.rpgInventoryItem.findUnique({
      where: { rpgProfileId_itemId: { rpgProfileId: profile.id, itemId: item.id } },
      select: { quantity: true },
    });

    if (!stock || stock.quantity <= 0) throw new LocalizedError((locale) => m.rpg_err_item_not_owned({}, { locale }));

    if (options.minOwned !== undefined && stock.quantity < options.minOwned) {
      throw new LocalizedError((locale) => m.rpg_err_copy_already_used({}, { locale }));
    }

    // Un exemplaire forgé se vend désigné, et sa progression part avec lui. Sans
    // désignation, seul un exemplaire ordinaire que le joueur ne porte pas peut partir.
    if (options.instanceId) {
      const taken = await takeItemInstance(tx, profile.id, options.instanceId);
      if (!taken || taken.item.id !== item.id) throw new LocalizedError((locale) => m.rpg_err_copy_gone({}, { locale }));
    } else {
      if ((await freePlainCopies(tx, profile.id, item.id)) < 1) {
        throw isItemEquipped(current, item.id)
          ? new LocalizedError((locale) => m.rpg_err_sell_equipped({}, { locale }))
          : new LocalizedError((locale) => m.rpg_err_sell_forged_only({}, { locale }));
      }
      const taken = await takeInventoryQuantity(tx, profile.id, item.id, 1);
      if (!taken) throw new LocalizedError((locale) => m.rpg_err_item_not_owned({}, { locale }));
    }

    const credited = await tx.rpgProfile.update({
      where: { id: profile.id },
      data: { balance: { increment: sellPrice } },
      select: { balance: true }
    });
    return credited.balance;
  });

  return {
    itemName: item.name,
    sellPrice,
    newBalance
  };
}

export type RestoredLevelUpCoins = { players: number; coins: number };

/**
 * Recrée les profils RPG des membres ayant au moins un niveau, avec pour seul acquis les
 * KotboCoins gagnés à leurs montées de niveau.
 *
 * Ces pièces récompensent l'activité sur le serveur et sont créditées par le module de
 * niveaux, pas par le RPG : les effacer avec les profils ferait payer aux membres une remise
 * à zéro qui ne concerne pas la progression qui les leur a values.
 */
async function restoreLevelUpCoins(guildId: string): Promise<RestoredLevelUpCoins> {
  const { totalLevelUpCoins } = await import('../progression/levelingService.js');

  const leveled = await prisma.memberLevel.findMany({
    where: { guildId, level: { gt: 0 } },
    select: { userId: true, level: true }
  });
  if (leveled.length === 0) return { players: 0, coins: 0 };

  const profiles = leveled.map(({ userId, level }) => ({
    guildId,
    userId,
    balance: totalLevelUpCoins(level)
  }));

  // `skipDuplicates` : un joueur peut recréer son profil entre la suppression et cet insert.
  const created = await prisma.rpgProfile.createMany({ data: profiles, skipDuplicates: true });
  const coins = profiles.reduce((total, profile) => total + profile.balance, 0);

  logger.info('EconomyService', `Restitution de ${coins} KotboCoins de niveau a ${created.count} profil(s) sur la guilde ${guildId}`);
  return { players: created.count, coins };
}

/**
 * Réinitialise certains éléments ou toute l'économie RPG pour une guilde.
 */
export async function adminResetGuildEconomy(guildId: string, component: 'all' | 'profiles' | 'items' | 'config' | 'guilds' | 'bestiary' | 'titles') {
  let restored: RestoredLevelUpCoins = { players: 0, coins: 0 };

  // Les paliers de difficulté décrivent le bestiaire et la boutique, pas le rythme de
  // l'économie : les oublier en réinitialisant la seule configuration laisserait des fiches
  // déjà réécrites face à un palier revenu à « moyen », et le clic suivant les multiplierait
  // une seconde fois. « Tout réinitialiser » vide aussi les créatures et les objets : là, les
  // paliers n'ont plus rien à décrire et repartent de zéro avec le reste.
  const keptDifficulty = component === 'config'
    ? await prisma.economyConfig.findUnique({
      where: { guildId },
      select: { bossDifficulty: true, monsterDifficulty: true, shopDifficulty: true }
    })
    : null;

  if (component === 'config' || component === 'all') {
    await prisma.economyConfig.deleteMany({
      where: { guildId }
    });
  }

  if (component === 'items' || component === 'all') {
    // Les statistiques étant dérivées, il suffit de libérer les emplacements : aucun bonus
    // n'a été incorporé aux colonnes, donc il n'y a rien à recalculer.
    const guildItems = await prisma.rpgItem.findMany({
      where: { guildId },
      select: { id: true, name: true }
    });
    const itemIds = guildItems.map((item) => item.id);

    if (itemIds.length > 0) {
      await prisma.rpgProfile.updateMany({
        where: { guildId, weaponId: { in: itemIds } },
        data: { weaponId: null }
      });
      await prisma.rpgProfile.updateMany({
        where: { guildId, armorId: { in: itemIds } },
        data: { armorId: null }
      });
      await prisma.rpgProfile.updateMany({
        where: { guildId, accessoryId: { in: itemIds } },
        data: { accessoryId: null }
      });
      await prisma.rpgProfile.updateMany({
        where: { guildId, accessory2Id: { in: itemIds } },
        data: { accessory2Id: null }
      });
      await prisma.rpgProfile.updateMany({
        where: { guildId, accessory3Id: { in: itemIds } },
        data: { accessory3Id: null }
      });
    }

    await prisma.rpgItem.deleteMany({
      where: { guildId }
    });
    const { closeListingsOfDeletedItems } = await import('../economy/marketplaceService.js');
    await closeListingsOfDeletedItems(guildItems);

    // Les butins désignent leur objet par son nom. Inutile pour « tout réinitialiser », qui
    // supprime le bestiaire du serveur juste après.
    if (component === 'items') {
      const { syncDropReferences } = await import('./rpg/rpgBestiaryService.js');
      const { syncRecipeReferences } = await import('./rpg/rpgRecipeService.js');
      for (const item of guildItems) {
        await syncDropReferences(guildId, item.name, null);
        await syncRecipeReferences(guildId, item.name, null);
      }

      // Le palier de prix ne portait que sur ces objets : plus aucun ne le porte.
      await prisma.economyConfig.updateMany({
        where: { guildId },
        data: { shopDifficulty: 'NORMAL' }
      });
    }
  }

  if (component === 'guilds' || component === 'all') {
    await prisma.rpgGuild.deleteMany({
      where: { guildId }
    });
  }

  if (component === 'all') {
    // Les raids passés désignent leur boss par une relation mise à null : supprimer les
    // fiches ne suffirait pas à effacer l'historique, il faut le retirer explicitement.
    await prisma.rpgRaid.deleteMany({ where: { guildId } });
    await prisma.rpgRaidBoss.deleteMany({ where: { guildId } });
    // Les progressions suivent leur quête en cascade.
    await prisma.rpgQuest.deleteMany({ where: { guildId } });
    // Les espèces livrées reviennent d'elles-mêmes : elles vivent dans le code.
    await prisma.rpgFish.deleteMany({ where: { guildId } });
    await prisma.rpgFishBookReward.deleteMany({ where: { guildId } });
  }

  if (component === 'bestiary' || component === 'all') {
    // Créatures propres au serveur et copies personnalisées du bestiaire livré de base.
    // Les monstres globaux (guildId null) sont partagés : ils ne sont jamais touchés, et
    // supprimer les copies suffit à faire réapparaître les originaux.
    await prisma.rpgMonster.deleteMany({
      where: { guildId }
    });

    // Le bestiaire redevenant celui du catalogue, les paliers de difficulté qui
    // l'avaient réécrit ne décrivent plus rien : les laisser ferait repartir le
    // prochain réglage d'un palier que plus aucune fiche ne porte.
    // Inutile pour « tout réinitialiser », qui supprime la configuration.
    if (component === 'bestiary') {
      await prisma.economyConfig.updateMany({
        where: { guildId },
        data: { bossDifficulty: 'NORMAL', monsterDifficulty: 'NORMAL' }
      });
    }
  }

  // Les titres sont un catalogue du serveur, comme le bestiaire : ils ne partent qu'avec
  // leur propre remise à zéro ou la remise à zéro complète. Collections et titres portés
  // partent avec eux, et les créatures qui les offraient n'offrent plus rien.
  if (component === 'titles' || component === 'all') {
    await deleteAllGuildTitles(guildId);
  }

  if (component === 'profiles' || component === 'all') {
    await prisma.rpgInventoryItem.deleteMany({
      where: { profile: { guildId } }
    });
    await prisma.rpgProfile.deleteMany({
      where: { guildId }
    });
    const { closeListingsAfterReset } = await import('../economy/marketplaceService.js');
    await closeListingsAfterReset(guildId);
    restored = await restoreLevelUpCoins(guildId);
  }

  if (component === 'config' || component === 'all') {
    await getOrCreateEconomyConfig(guildId);
    if (keptDifficulty) {
      await prisma.economyConfig.update({ where: { guildId }, data: keptDifficulty });
    }
  }

  return { success: true, restored };
}

/**
 * Permet aux admins de modifier manuellement les caractéristiques d'un joueur.
 */
export async function adminSetStats(guildId: string, userId: string, stats: {
  balance?: number;
  level?: number;
  xp?: number;
  health?: number;
  energy?: number;
  attack?: number;
  defense?: number;
  speed?: number;
}) {
  const profile = await getOrCreateRpgProfile(guildId, userId);

  const data: Record<string, number> = {};
  if (stats.balance !== undefined) data.balance = stats.balance;
  if (stats.level !== undefined) data.level = stats.level;
  if (stats.xp !== undefined) data.xp = stats.xp;
  if (stats.health !== undefined) data.health = stats.health;
  if (stats.energy !== undefined) data.energy = stats.energy;
  if (stats.attack !== undefined) data.attack = stats.attack;
  if (stats.defense !== undefined) data.defense = stats.defense;
  if (stats.speed !== undefined) data.speed = stats.speed;

  const updated = await prisma.rpgProfile.update({
    where: { id: profile.id },
    data,
    include: {
      rpgGuild: true,
      inventory: { include: { item: true } }
    }
  });

  return updated;
}

/**
 * Travaille pour gagner des pièces et de l'expérience, au salaire et au délai réglés par le serveur.
 */
export async function work(guildId: string, userId: string) {
  const config = await getOrCreateEconomyConfig(guildId);
  if (!config.enabled) throw new LocalizedError((locale) => m.eco_err_module_disabled({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);
  const now = new Date();
  const cooldownMs = workCooldownMs(config);

  if (profile.lastWork) {
    const diff = now.getTime() - profile.lastWork.getTime();

    if (diff < cooldownMs) {
      return {
        success: false,
        cooldown: true,
        availableAt: new Date(profile.lastWork.getTime() + cooldownMs)
      };
    }
  }

  const salary = workSalary(config, profile.level);
  const xpReward = config.workXpReward;

  const worked = await prisma.rpgProfile.updateMany({
    where: {
      id: profile.id,
      OR: [
        { lastWork: null },
        { lastWork: { lte: new Date(now.getTime() - cooldownMs) } },
      ],
    },
    data: {
      balance: { increment: salary },
      xp: { increment: xpReward },
      lastWork: now
    }
  });

  if (worked.count === 0) {
    const current = await prisma.rpgProfile.findUnique({
      where: { id: profile.id },
      select: { lastWork: true },
    });
    const lastWork = current?.lastWork ?? now;
    return {
      success: false,
      cooldown: true,
      availableAt: new Date(lastWork.getTime() + cooldownMs)
    };
  }

  const levelUp = await checkLevelUp(guildId, userId);
  const updated = await prisma.rpgProfile.findUnique({
    where: { id: profile.id },
    select: { balance: true },
  });

  return {
    success: true,
    cooldown: false,
    salary,
    xpReward,
    newBalance: updated?.balance ?? profile.balance + salary,
    levelUp
  };
}

/**
 * Transfère des pièces d'un membre à un autre.
 */
export async function transferCoins(guildId: string, senderId: string, receiverId: string, amount: number) {
  if (amount <= 0) throw new LocalizedError((locale) => m.eco_err_amount_positive({}, { locale }));
  if (senderId === receiverId) throw new LocalizedError((locale) => m.eco_err_transfer_self({}, { locale }));

  const config = await getOrCreateEconomyConfig(guildId);
  if (amount > config.maxTransferAmount) {
    throw new LocalizedError((locale) => m.eco_err_transfer_max({ max: config.maxTransferAmount, emoji: config.currencyEmoji }, { locale }));
  }

  const senderProfile = await getOrCreateRpgProfile(guildId, senderId);
  if (senderProfile.balance < amount) {
    throw new LocalizedError((locale) => m.eco_err_balance_insufficient({ balance: senderProfile.balance }, { locale }));
  }

  if (senderProfile.lastTransferAt) {
    const cooldownMs = config.transferCooldownMin * 60 * 1000;
    const diff = Date.now() - senderProfile.lastTransferAt.getTime();
    if (diff < cooldownMs) {
      const remainingMin = Math.ceil((cooldownMs - diff) / (1000 * 60));
      throw new LocalizedError((locale) => m.eco_err_transfer_cooldown({ minutes: remainingMin }, { locale }));
    }
  }

  const receiverProfile = await getOrCreateRpgProfile(guildId, receiverId);

  // Atomic guard on the balance check to avoid a race between two concurrent transfers
  // from the same sender both passing the balance check above against a stale value.
  // Le délai entre transferts est dans la même condition que le solde : deux envois
  // simultanés ne peuvent pas passer tous les deux. Débit et crédit partent dans une
  // transaction, sans quoi un crédit en échec ferait disparaître les pièces débitées.
  const now = new Date();
  const cooldownFloor = new Date(now.getTime() - config.transferCooldownMin * 60 * 1000);
  const transferred = await prisma.$transaction(async (tx) => {
    await lockRpgProfiles(tx, [senderProfile.id, receiverProfile.id]);
    const debited = await tx.rpgProfile.updateMany({
      where: {
        id: senderProfile.id,
        balance: { gte: amount },
        OR: [{ lastTransferAt: null }, { lastTransferAt: { lte: cooldownFloor } }],
      },
      data: { balance: { decrement: amount }, lastTransferAt: now }
    });
    if (debited.count === 0) return null;

    const receiver = await withoutCoinGain(() => tx.rpgProfile.update({
      where: { id: receiverProfile.id },
      data: { balance: { increment: amount } },
      select: { balance: true },
    }));
    const sender = await tx.rpgProfile.findUniqueOrThrow({ where: { id: senderProfile.id }, select: { balance: true } });
    return { senderBalance: sender.balance, receiverBalance: receiver.balance };
  });

  if (!transferred) {
    const current = await prisma.rpgProfile.findUnique({ where: { id: senderProfile.id }, select: { balance: true } });
    if ((current?.balance ?? 0) < amount) {
      throw new LocalizedError((locale) => m.eco_err_balance_insufficient({ balance: current?.balance ?? 0 }, { locale }));
    }
    throw new LocalizedError((locale) => m.eco_err_transfer_busy({}, { locale }));
  }

  return transferred;
}

/**
 * Règle une partie déjà jouée : mise et gain en une seule écriture, si le solde couvre
 * encore la mise. Renvoie le nouveau solde, ou `null` si la partie n'est pas payable.
 *
 * Un incrément, jamais une réécriture : un transfert ou une vente passés pendant la partie
 * ne sont pas effacés. Une seule écriture : un arrêt du bot ne garde pas la mise d'un gagnant.
 */
export async function settleBet(profileId: string, bet: number, payout: number): Promise<number | null> {
  const settled = await prisma.rpgProfile.updateMany({
    where: { id: profileId, balance: { gte: bet } },
    data: { balance: { increment: payout - bet } },
  });
  if (settled.count === 0) return null;
  const current = await prisma.rpgProfile.findUnique({ where: { id: profileId }, select: { balance: true } });
  return current?.balance ?? 0;
}

/** Verse un gain par incrément et renvoie le nouveau solde. */
export async function creditBalance(profileId: string, amount: number): Promise<number> {
  if (amount <= 0) {
    const current = await prisma.rpgProfile.findUnique({ where: { id: profileId }, select: { balance: true } });
    return current?.balance ?? 0;
  }
  const updated = await prisma.rpgProfile.update({
    where: { id: profileId },
    data: { balance: { increment: amount } },
    select: { balance: true },
  });
  return updated.balance;
}

/**
 * Retire des pièces sans jamais passer sous zéro : un solde trop court est ramené à zéro.
 * `removed` est ce qui a vraiment été retiré.
 */
export async function removeBalanceFloored(profileId: string, amount: number): Promise<{ newBalance: number; removed: number }> {
  return prisma.$transaction(async (tx) => {
    await lockRpgProfile(tx, profileId);
    const { balance } = await tx.rpgProfile.findUniqueOrThrow({ where: { id: profileId }, select: { balance: true } });
    const removed = Math.min(amount, Math.max(0, balance));
    if (removed > 0) await tx.rpgProfile.update({ where: { id: profileId }, data: { balance: { decrement: removed } } });
    return { newBalance: balance - removed, removed };
  });
}

/**
 * Enregistre une tentative de mise à un jeu d'argent (dice/roulette/rps) et applique
 * les garde-fous anti-abus : plafond de mise et nombre de parties par jour (fenêtre glissante 24h).
 * Doit être appelé avant de débiter/créditer la mise.
 */
export async function registerGambleAttempt(guildId: string, userId: string, betAmount: number) {
  const config = await getOrCreateEconomyConfig(guildId);

  if (betAmount > config.maxBetAmount) {
    throw new LocalizedError((locale) => m.eco_err_bet_max({ max: config.maxBetAmount, emoji: config.currencyEmoji }, { locale }));
  }

  const profile = await getOrCreateRpgProfile(guildId, userId);
  const now = new Date();
  const windowStartCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const resetWindow = await prisma.rpgProfile.updateMany({
    where: {
      id: profile.id,
      OR: [
        { dailyBetWindowStart: null },
        { dailyBetWindowStart: { lte: windowStartCutoff } },
      ],
    },
    data: {
      dailyBetCount: 1,
      dailyBetWindowStart: now,
    }
  });

  if (resetWindow.count === 0) {
    const incremented = await prisma.rpgProfile.updateMany({
      where: {
        id: profile.id,
        dailyBetWindowStart: { gt: windowStartCutoff },
        dailyBetCount: { lt: config.maxDailyBets },
      },
      data: {
        dailyBetCount: { increment: 1 },
      },
    });

    if (incremented.count === 0) {
      throw new LocalizedError((locale) => m.eco_err_bet_daily_limit({ max: config.maxDailyBets }, { locale }));
    }
  }

  return prisma.rpgProfile.findUnique({
    where: { id: profile.id },
  });
}

/**
 * Donne un objet de son inventaire à un autre membre.
 */
export async function giveInventoryItem(guildId: string, senderId: string, receiverId: string, itemId: string, quantity: number) {
  if (quantity <= 0) throw new LocalizedError((locale) => m.eco_err_quantity_positive({}, { locale }));
  if (senderId === receiverId) throw new LocalizedError((locale) => m.eco_err_give_self({}, { locale }));

  const senderProfile = await getOrCreateRpgProfile(guildId, senderId);
  const receiverProfile = await getOrCreateRpgProfile(guildId, receiverId);

  const senderEntry = senderProfile.inventory.find((e: { itemId: string; quantity: number }) => e.itemId === itemId);
  if (!senderEntry || senderEntry.quantity < quantity) {
    throw new LocalizedError((locale) => m.eco_err_give_not_enough({}, { locale }));
  }

  const item = senderEntry.item;

  await prisma.$transaction(async (tx) => {
    await lockRpgProfiles(tx, [senderProfile.id, receiverProfile.id]);

    const sender = await tx.rpgProfile.findUniqueOrThrow({ where: { id: senderProfile.id } });
    // Seuls des exemplaires ordinaires se donnent : ni celui qu'on porte, ni un exemplaire
    // forgé, dont la progression ne doit pas faire le tour du serveur pour une forge payée
    // une seule fois.
    if ((await freePlainCopies(tx, senderProfile.id, itemId)) < quantity) {
      throw isItemEquipped(sender, itemId)
        ? new LocalizedError((locale) => m.eco_err_give_equipped({}, { locale }))
        : new LocalizedError((locale) => m.eco_err_give_forged({}, { locale }));
    }

    const taken = await takeInventoryQuantity(tx, senderProfile.id, itemId, quantity);
    if (!taken) {
      throw new LocalizedError((locale) => m.eco_err_give_not_enough({}, { locale }));
    }

    await addInventoryQuantity(tx, receiverProfile.id, itemId, quantity);
  });

  return {
    itemName: item.name,
    itemEmoji: item.emoji
  };
}

/**
 * Retire des pièces à un membre. (Admin)
 */
export async function adminRemoveCoins(guildId: string, userId: string, amount: number) {
  if (amount <= 0) throw new LocalizedError((locale) => m.eco_err_amount_positive({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);
  return removeBalanceFloored(profile.id, amount);
}

/**
 * Supprime un objet de la boutique (Admin) en libérant au préalable les emplacements des
 * joueurs qui le portaient.
 *
 * `weaponId`/`armorId`/`accessoryId` sont de simples champs texte (pas de relation Prisma) :
 * la suppression de l'objet ne les nettoie jamais automatiquement, et un emplacement qui
 * pointe vers un objet inexistant fausserait ensuite l'affichage et la forge.
 */
export async function adminDeleteShopItem(guildId: string, itemId: string) {
  const item = await findGuildItem(guildId, itemId);
  if (!item) throw new LocalizedError((locale) => m.eco_err_item_missing({}, { locale }));
  if (item.guildId === null) {
    throw new LocalizedError((locale) => m.eco_err_delete_foreign_item({}, { locale }));
  }

  const equippedProfiles = await prisma.rpgProfile.findMany({
    where: { OR: ALL_EQUIPMENT_SLOTS.map((slot) => ({ [SLOT_ITEM_FIELD[slot]]: itemId })) },
    select: { id: true }
  });

  await prisma.$transaction([
    ...ALL_EQUIPMENT_SLOTS.map((slot) =>
      prisma.rpgProfile.updateMany({
        where: { [SLOT_ITEM_FIELD[slot]]: itemId },
        data: { [SLOT_ITEM_FIELD[slot]]: null },
      }),
    ),
    prisma.rpgItem.delete({ where: { id: itemId } })
  ]);

  const { closeListingsOfDeletedItems } = await import('../economy/marketplaceService.js');
  await closeListingsOfDeletedItems([item]).catch((err) => {
    logger.error('EconomyService', `Annonces du marché non fermées après la suppression de ${item.name}:`, err);
  });

  // Un butin désigne son objet par son nom : sans ce nettoyage, les monstres du serveur
  // continueraient d'annoncer un butin que plus rien ne peut verser. L'objet est deja
  // supprimé : un incident ici est journalisé, il ne rend pas la suppression fautive.
  const { syncDropReferences } = await import('./rpg/rpgBestiaryService.js');
  const cleanedMonsters = await syncDropReferences(guildId, item.name, null).catch((err) => {
    logger.error('EconomyService', `Butins non nettoyés après la suppression de ${item.name}:`, err);
    return 0;
  });

  // Même raison pour les recettes : un matériau supprimé les rendrait infabriquables sans
  // que rien ne l'explique au joueur.
  const { syncRecipeReferences } = await import('./rpg/rpgRecipeService.js');
  const cleanedRecipes = await syncRecipeReferences(guildId, item.name, null).catch((err) => {
    logger.error('EconomyService', `Recettes non nettoyées après la suppression de ${item.name}:`, err);
    return 0;
  });

  return { item, unequippedCount: equippedProfiles.length, cleanedMonsters, cleanedRecipes };
}

/**
 * Fait apparaître un objet dans l'inventaire d'un joueur. (Admin)
 */
export async function adminSpawnItem(guildId: string, userId: string, itemId: string, quantity: number) {
  if (quantity <= 0) throw new LocalizedError((locale) => m.eco_err_quantity_positive({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);
  const item = await findGuildItem(guildId, itemId);

  if (!item) throw new LocalizedError((locale) => m.eco_err_item_missing({}, { locale }));

  await prisma.$transaction((tx) => addInventoryQuantity(tx, profile.id, itemId, quantity));

  return {
    itemName: item.name,
    itemEmoji: item.emoji
  };
}

/**
 * Retire un objet de l'inventaire d'un joueur. (Admin)
 */
export async function adminRemoveItem(guildId: string, userId: string, itemId: string, quantity: number) {
  if (quantity <= 0) throw new LocalizedError((locale) => m.eco_err_quantity_positive({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);

  // Quantité relue sous verrou et retirée par décrément : l'ancienne réécriture d'une
  // quantité calculée à l'avance effaçait un achat fait par le joueur au même moment.
  return prisma.$transaction(async (tx) => {
    await lockRpgProfile(tx, profile.id);

    const inventoryEntry = await tx.rpgInventoryItem.findUnique({
      where: { rpgProfileId_itemId: { rpgProfileId: profile.id, itemId } },
      include: { item: true }
    });

    if (!inventoryEntry || inventoryEntry.quantity <= 0) {
      throw new LocalizedError((locale) => m.eco_err_target_not_owner({}, { locale }));
    }

    const actualRemoveQty = Math.min(inventoryEntry.quantity, quantity);
    const remainingQty = inventoryEntry.quantity - actualRemoveQty;

    // Les exemplaires ordinaires partent d'abord, puis les moins forgés : un administrateur
    // qui retire un objet n'efface la forge d'un joueur qu'en dernier recours.
    await takeInventoryQuantity(tx, profile.id, itemId, actualRemoveQty, { anyCopy: true });

    if (remainingQty <= 0) {
      // On libère aussi l'emplacement s'il y était porté. Les stats étant dérivées, il n'y a
      // aucun bonus à défaire - seulement la référence.
      const current = await tx.rpgProfile.findUniqueOrThrow({ where: { id: profile.id } });
      const holding = slotHoldingItem(current, itemId);
      if (holding) {
        await tx.rpgProfile.update({
          where: { id: profile.id },
          data: { [SLOT_ITEM_FIELD[holding]]: null }
        });
      }
    }

    return {
      itemName: inventoryEntry.item.name,
      itemEmoji: inventoryEntry.item.emoji,
      removedQuantity: actualRemoveQty,
      remainingQuantity: remainingQty
    };
  });
}

/**
 * Obtient les joueurs les plus riches du serveur.
 */
export async function getRichestPlayers(guildId: string, limit = 10) {
  const richest = await prisma.rpgProfile.findMany({
    where: { guildId },
    orderBy: { balance: 'desc' },
    take: limit
  });
  return richest;
}

// ============================================================================
// PÊCHE
// ============================================================================

const RARITY_COLORS: Record<string, string> = {
  COMMON: '⬜', UNCOMMON: '🟩', RARE: '🟦', EPIC: '🟪', LEGENDARY: '🟨'
};

export { RARITY_COLORS };

export async function getFishBook(guildId: string, userId: string): Promise<FishBook> {
  const [species, rows] = await Promise.all([
    listActiveFish(guildId),
    prisma.rpgFishCatch.groupBy({
      by: ['fishName'],
      where: { guildId, userId },
      _count: { _all: true },
    }),
  ]);
  return buildFishBook(species, new Map(rows.map((row) => [row.fishName, row._count._all])));
}

export const FISH_COOLDOWN_MS = 5 * 60 * 1000;

/** Refus tant que le délai depuis la dernière prise court encore, `null` sinon. */
function fishCooldown(lastFish: Date | null) {
  const left = lastFish ? FISH_COOLDOWN_MS - (Date.now() - lastFish.getTime()) : 0;
  if (left <= 0) return null;
  const remaining = Math.ceil(left / 1000);
  return { success: false as const, cooldown: true as const, remainingMin: Math.floor(remaining / 60), remainingSec: remaining % 60 };
}

export async function fish(guildId: string, userId: string) {
  const config = await getOrCreateEconomyConfig(guildId);
  if (!config.enabled) throw new LocalizedError((locale) => m.eco_err_module_disabled({}, { locale }));

  const profile = await getOrCreateRpgProfile(guildId, userId);

  const cooldown = fishCooldown(profile.lastFish);
  if (cooldown) return cooldown;

  // Coûte 5 énergie
  if (profile.energy < 5) {
    return { success: false as const, cooldown: false as const, noEnergy: true };
  }

  const species = rollFishSpecies(await listActiveFish(guildId), Math.random, fishRarityWeights(await getRpgRules(guildId)));
  if (!species) return { success: false as const, cooldown: false as const, noFish: true };
  const caught = { name: species.name, emoji: species.emoji, rarity: species.rarity, value: species.value, xp: species.xp };

  // Garde atomique : énergie et délai revérifiés à l'écriture, deux clics simultanés ne font qu'une prise.
  const caughtAt = new Date();
  const spent = await prisma.rpgProfile.updateMany({
    where: {
      id: profile.id,
      energy: { gte: 5 },
      OR: [{ lastFish: null }, { lastFish: { lte: new Date(caughtAt.getTime() - FISH_COOLDOWN_MS) } }],
    },
    data: {
      balance: { increment: caught.value },
      xp: { increment: caught.xp },
      energy: { decrement: 5 },
      totalFishCaught: { increment: 1 },
      lastFish: caughtAt
    }
  });

  if (spent.count === 0) {
    const current = await prisma.rpgProfile.findUnique({ where: { id: profile.id }, select: { lastFish: true } });
    return fishCooldown(current?.lastFish ?? null) ?? { success: false as const, cooldown: false as const, noEnergy: true };
  }

  // Lu avant d'écrire la prise, sinon elle se compterait elle-même.
  const newSpecies = (await prisma.rpgFishCatch.count({ where: { guildId, userId, fishName: caught.name } })) === 0;

  await prisma.rpgFishCatch.create({
    data: {
      guildId,
      userId,
      fishName: caught.name,
      fishEmoji: caught.emoji,
      rarity: caught.rarity,
      value: caught.value
    }
  });

  await checkLevelUp(guildId, userId);
  kotboEventBus.publish('rpg:fish-caught', {
    guildId,
    userId,
    fishName: caught.name,
    rarity: caught.rarity,
    coins: caught.value,
    xp: caught.xp,
    newSpecies,
    timestamp: Date.now(),
  });

  const updatedProfile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } }
  });

  return {
    success: true as const,
    fish: caught,
    rarityIcon: RARITY_COLORS[caught.rarity] || '⬜',
    newSpecies,
    nextFishAt: new Date(caughtAt.getTime() + FISH_COOLDOWN_MS),
    newBalance: updatedProfile?.balance ?? profile.balance + caught.value,
    totalFishCaught: updatedProfile?.totalFishCaught ?? profile.totalFishCaught + 1
  };
}

// ============================================================================
// LEADERBOARDS RPG
// ============================================================================

export async function getTopByLevel(guildId: string, limit = 10) {
  return prisma.rpgProfile.findMany({
    where: { guildId },
    orderBy: [{ level: 'desc' }, { xp: 'desc' }],
    take: limit
  });
}

export async function getTopByMonstersKilled(guildId: string, limit = 10) {
  return prisma.rpgProfile.findMany({
    where: { guildId, totalMonstersKilled: { gt: 0 } },
    orderBy: { totalMonstersKilled: 'desc' },
    take: limit
  });
}

export async function getTopByFishCaught(guildId: string, limit = 10) {
  return prisma.rpgProfile.findMany({
    where: { guildId, totalFishCaught: { gt: 0 } },
    orderBy: { totalFishCaught: 'desc' },
    take: limit
  });
}

export async function getTopByItems(guildId: string, limit = 10) {
  // L'inventaire n'a pas de `guildId`, la portée réseau ne le redirige pas : on lit le serveur de données sur un profil.
  const owner = await prisma.rpgProfile.findFirst({ where: { guildId }, select: { guildId: true } });
  if (!owner) return [];

  const totals = await prisma.rpgInventoryItem.groupBy({
    by: ['rpgProfileId'],
    where: { profile: { guildId: owner.guildId }, quantity: { gt: 0 } },
    _sum: { quantity: true },
    orderBy: { _sum: { quantity: 'desc' } },
    take: limit,
  });
  const profiles = await prisma.rpgProfile.findMany({
    where: { id: { in: totals.map((t) => t.rpgProfileId) } },
    select: { id: true, userId: true, level: true },
  });
  const byId = new Map(profiles.map((p) => [p.id, p]));
  return totals.flatMap((t) => {
    const profile = byId.get(t.rpgProfileId);
    return profile ? [{ userId: profile.userId, level: profile.level, totalItems: t._sum.quantity ?? 0 }] : [];
  });
}
