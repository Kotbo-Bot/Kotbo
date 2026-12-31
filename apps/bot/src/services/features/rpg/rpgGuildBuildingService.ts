/**
 * Construction et lecture du village d'une guilde.
 *
 * Le trésor est commun : bâtir le débite, et l'avantage obtenu profite à tous les membres.
 * Seul le chef de guilde peut bâtir — à plusieurs décideurs, le premier arrivé viderait le
 * trésor sans que personne n'ait son mot à dire.
 */

import prisma from '../../../utils/db.js';
import { kotboEventBus } from '@kotbo/core';
import {
  NO_GUILD_PERKS,
  RPG_GUILD_BUILDINGS,
  aggregateGuildPerks,
  buildingName,
  currentTier,
  getGuildBuilding,
  guildPerkCapsOf,
  maxBuildingLevel,
  nextTier,
  scaleBuildingCosts,
  type BuildingTier,
  type GuildBuilding,
  type GuildPerkCaps,
  type GuildPerks,
} from './rpgGuildBuildings.js';
import { getRpgRules } from '../economyService.js';
import { LocalizedError } from '../../../utils/userFacingError.js';
import * as m from '../../../lib/paraglide/messages.js';

/** Un bâtiment tel que la guilde le voit : ce qu'il donne, et ce qu'il faut pour l'agrandir. */
export type BuildingView = {
  building: GuildBuilding;
  level: number;
  maxLevel: number;
  /** Effet actuellement actif, `null` tant que rien n'est bâti. */
  active: BuildingTier | null;
  /** Palier suivant, `null` quand le bâtiment est au maximum. */
  next: BuildingTier | null;
  /** `true` quand le palier suivant peut être payé immédiatement. */
  buildable: boolean;
  blockedBy: 'maxed' | 'guildLevel' | 'treasury' | null;
};

export type GuildVillageState = {
  rpgGuildId: string;
  guildName: string;
  guildEmoji: string;
  guildLevel: number;
  treasury: number;
  /** `true` quand le lecteur est le chef, seul habilité à bâtir. */
  isLeader: boolean;
  buildings: BuildingView[];
  perks: GuildPerks;
};

export type VillageSettings = { enabled: boolean; costPct: number; caps: GuildPerkCaps };

/** Village ouvert ou non sur le serveur, coût des paliers et plafonds des avantages. */
export async function getVillageSettings(guildId: string): Promise<VillageSettings> {
  const rules = await getRpgRules(guildId);
  return { enabled: rules.villageEnabled, costPct: rules.guildBuildingCostPct, caps: guildPerkCapsOf(rules) };
}

/** Avantages d'un village selon les réglages : fermé, il n'accorde plus rien. */
export function villagePerks(built: { buildingId: string; level: number }[], settings: VillageSettings): GuildPerks {
  return settings.enabled ? aggregateGuildPerks(built, settings.caps) : NO_GUILD_PERKS;
}

function viewFor(
  building: GuildBuilding,
  level: number,
  guildLevel: number,
  treasury: number,
): BuildingView {
  const next = nextTier(building, level);

  // L'ordre des refus est celui qui aide : « votre guilde est trop jeune » se règle en
  // jouant, « le trésor est vide » se règle en cotisant.
  let blockedBy: BuildingView['blockedBy'] = null;
  if (!next) blockedBy = 'maxed';
  else if (guildLevel < next.guildLevel) blockedBy = 'guildLevel';
  else if (treasury < next.cost) blockedBy = 'treasury';

  return {
    building,
    level,
    maxLevel: maxBuildingLevel(building),
    active: currentTier(building, level),
    next,
    buildable: blockedBy === null,
    blockedBy,
  };
}

export async function getGuildVillageState(rpgGuildId: string, viewerId: string): Promise<GuildVillageState> {
  const rpgGuild = await prisma.rpgGuild.findUnique({
    where: { id: rpgGuildId },
    include: { buildings: { select: { buildingId: true, level: true } } },
  });
  if (!rpgGuild) throw new LocalizedError((locale) => m.rpg_err_guild_missing({}, { locale }));

  const settings = await getVillageSettings(rpgGuild.guildId);
  const levelById = new Map(rpgGuild.buildings.map((entry) => [entry.buildingId, entry.level]));

  return {
    rpgGuildId: rpgGuild.id,
    guildName: rpgGuild.name,
    guildEmoji: rpgGuild.emoji,
    guildLevel: rpgGuild.level,
    treasury: rpgGuild.treasury,
    isLeader: rpgGuild.ownerId === viewerId,
    buildings: RPG_GUILD_BUILDINGS.map((building) =>
      viewFor(scaleBuildingCosts(building, settings.costPct), levelById.get(building.id) ?? 0, rpgGuild.level, rpgGuild.treasury),
    ),
    perks: villagePerks(rpgGuild.buildings, settings),
  };
}

/**
 * Avantages du village d'un membre.
 *
 * Renvoie les avantages nuls pour qui n'est dans aucune guilde : c'est le cas courant, et
 * l'appelant ne doit pas avoir à distinguer « pas de guilde » de « village vide ».
 */
export async function loadGuildPerksForMember(guildId: string, userId: string): Promise<GuildPerks> {
  const profile = await prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { rpgGuildId: true },
  });
  if (!profile?.rpgGuildId) return NO_GUILD_PERKS;

  return loadGuildPerks(profile.rpgGuildId);
}

/** Avantages d'un village, par identifiant de guilde RPG. */
export async function loadGuildPerks(rpgGuildId: string): Promise<GuildPerks> {
  // Le serveur de la guilde vient avec ses bâtiments : ses réglages bornent le village.
  const rpgGuild = await prisma.rpgGuild.findUnique({
    where: { id: rpgGuildId },
    select: { guildId: true, buildings: { select: { buildingId: true, level: true } } },
  });
  if (!rpgGuild) return NO_GUILD_PERKS;

  return villagePerks(rpgGuild.buildings, await getVillageSettings(rpgGuild.guildId));
}

export type BuildResult = {
  building: GuildBuilding;
  newLevel: number;
  tier: BuildingTier;
  cost: number;
  remainingTreasury: number;
};

/**
 * Bâtit ou agrandit un bâtiment, aux frais du trésor commun.
 *
 * Tout est revérifié ici : l'écran d'où vient le clic peut dater, et un autre membre a pu
 * vider le trésor entre-temps.
 */
export async function buildGuildBuilding(
  guildId: string,
  userId: string,
  buildingId: string,
): Promise<BuildResult> {
  const catalogBuilding = getGuildBuilding(buildingId);
  if (!catalogBuilding) throw new LocalizedError((locale) => m.rpg_err_building_unknown({}, { locale }));

  const settings = await getVillageSettings(guildId);
  if (!settings.enabled) throw new LocalizedError((locale) => m.rpg_err_village_closed({}, { locale }));
  const building = scaleBuildingCosts(catalogBuilding, settings.costPct);

  let guildName = '';
  const result = await prisma.$transaction(async (tx) => {
    const profile = await tx.rpgProfile.findUnique({
      where: { guildId_userId: { guildId, userId } },
      select: { rpgGuildId: true },
    });
    if (!profile?.rpgGuildId) throw new LocalizedError((locale) => m.rpg_err_guild_none({}, { locale }));

    const rpgGuild = await tx.rpgGuild.findUnique({
      where: { id: profile.rpgGuildId },
      include: { buildings: { where: { buildingId }, select: { level: true } } },
    });
    if (!rpgGuild) throw new LocalizedError((locale) => m.rpg_err_guild_missing({}, { locale }));
    guildName = rpgGuild.name;

    if (rpgGuild.ownerId !== userId) {
      throw new LocalizedError((locale) => m.rpg_err_building_owner({}, { locale }));
    }

    const level = rpgGuild.buildings[0]?.level ?? 0;
    const tier = nextTier(building, level);
    if (!tier) {
      throw new LocalizedError((locale) => m.rpg_err_building_max({ building: buildingName(building, locale), max: maxBuildingLevel(building) }, { locale }));
    }
    if (rpgGuild.level < tier.guildLevel) {
      throw new LocalizedError((locale) => m.rpg_err_building_guild_level({ building: buildingName(building, locale), level: level + 1, required: tier.guildLevel, current: rpgGuild.level }, { locale }));
    }

    // Garde atomique sur le trésor : deux constructions simultanées ne peuvent pas être
    // payées une seule fois.
    const paid = await tx.rpgGuild.updateMany({
      where: { id: rpgGuild.id, treasury: { gte: tier.cost } },
      data: { treasury: { decrement: tier.cost } },
    });
    if (paid.count === 0) {
      throw new LocalizedError((locale) => m.rpg_err_building_cost({ building: buildingName(building, locale), level: level + 1, cost: tier.cost, treasury: rpgGuild.treasury }, { locale }));
    }

    // Le débit ci-dessus verrouille la guilde : un second clic arrive ici après le premier et
    // trouve le niveau changé. Lever rend l'argent, un même niveau ne se paie qu'une fois.
    const newLevel = level + 1;
    const raised = level === 0
      ? await tx.rpgGuildBuilding.createMany({ data: [{ rpgGuildId: rpgGuild.id, buildingId, level: newLevel }], skipDuplicates: true })
      : await tx.rpgGuildBuilding.updateMany({ where: { rpgGuildId: rpgGuild.id, buildingId, level }, data: { level: newLevel } });
    if (raised.count === 0) {
      throw new LocalizedError((locale) => m.rpg_err_building_stale({ building: buildingName(building, locale) }, { locale }));
    }

    return {
      building,
      newLevel,
      tier,
      cost: tier.cost,
      remainingTreasury: rpgGuild.treasury - tier.cost,
    };
  });
  // Après la transaction : un workflow ne doit pas partir sur une construction annulée.
  kotboEventBus.publish('rpg:guild-building', {
    guildId,
    userId,
    guildName,
    buildingName: building.name,
    level: result.newLevel,
    cost: result.cost,
    timestamp: Date.now(),
  });
  return result;
}
