import { type Client, type Guild, type GuildMember } from 'discord.js';
import { SanctionType } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import {
  recordOrThrow,
  registerWarnSanction,
  registerTimeoutSanction,
  registerKickSanction,
  registerBanSanction,
  registerSoftbanSanction,
} from './sanctionService.js';
import { LocalizedError } from '../../utils/userFacingError.js';
import { archiveScoreFilter } from './sanctionArchiveService.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale } from '../../utils/i18n.js';

export type Actor = {
  id: string;
  tag: string;
};

export type Target = {
  id: string;
  tag: string;
};

/**
 * Ensures default progressive sanction tables exist for a guild.
 */
export async function getOrCreateDefaultTables(guildId: string) {
  const existingCount = await prisma.sanctionTable.count({
    where: { guildId },
  });

  if (existingCount > 0) {
    return;
  }

  logger.info('Sanctions', `Initialisation des tables de sanctions par défaut pour le serveur ${guildId}`);

  // Create "Spam" table
  const spamTable = await prisma.sanctionTable.create({
    data: {
      guildId,
      name: 'Spam',
    },
  });

  await prisma.sanctionTier.createMany({
    data: [
      { tableId: spamTable.id, level: 1, action: SanctionType.WARN, customReason: 'Avertissement automatique pour Spam' },
      { tableId: spamTable.id, level: 2, action: SanctionType.TIMEOUT, durationSeconds: 3600, customReason: 'Spam excessif (Timeout 1h)' },
      { tableId: spamTable.id, level: 3, action: SanctionType.TIMEOUT, durationSeconds: 86400, customReason: 'Récidive de Spam (Timeout 24h)' },
      { tableId: spamTable.id, level: 4, action: SanctionType.KICK, customReason: 'Spam persistant après avertissements' },
      { tableId: spamTable.id, level: 5, action: SanctionType.BAN, customReason: 'Bannissement pour Spam' },
    ],
  });

  // Create "Insultes" table
  const insultsTable = await prisma.sanctionTable.create({
    data: {
      guildId,
      name: 'Insultes',
    },
  });

  await prisma.sanctionTier.createMany({
    data: [
      { tableId: insultsTable.id, level: 1, action: SanctionType.WARN, customReason: 'Avertissement pour langage inapproprié / insultes' },
      { tableId: insultsTable.id, level: 2, action: SanctionType.TIMEOUT, durationSeconds: 43200, customReason: 'Insultes / langage agressif (Timeout 12h)' },
      { tableId: insultsTable.id, level: 3, action: SanctionType.TIMEOUT, durationSeconds: 259200, customReason: "Récidive d'insultes (Timeout 3 jours)" },
      { tableId: insultsTable.id, level: 4, action: SanctionType.KICK, customReason: 'Comportement toxique répété' },
      { tableId: insultsTable.id, level: 5, action: SanctionType.BAN, customReason: 'Bannissement définitif pour toxicité extrême' },
    ],
  });
}

/**
 * Gets next tier configuration and details for a member.
 */
export async function getNextTierInfo(params: {
  guildId: string;
  targetUserId: string;
  tableName: string;
  bypassLevel?: number | null;
}) {
  await getOrCreateDefaultTables(params.guildId);

  const table = await prisma.sanctionTable.findFirst({
    where: {
      guildId: params.guildId,
      name: { equals: params.tableName, mode: 'insensitive' },
    },
    include: {
      tiers: {
        orderBy: { level: 'asc' },
      },
    },
  });

  if (!table) {
    const locale = await resolveGuildLocale(params.guildId);
    throw new Error(m.x8_sanctiontable_table_missing({ name: params.tableName }, { locale }));
  }

  let targetLevel = 1;

  if (params.bypassLevel && params.bypassLevel > 0) {
    targetLevel = params.bypassLevel;
  } else {
    // Count how many sanctions under this table the user has already received.
    // Les sanctions archivées ne font plus monter l'escalade, sauf si la guilde
    // a demandé qu'elles restent comptabilisées.
    const count = await prisma.sanction.count({
      where: {
        guildId: params.guildId,
        targetUserId: params.targetUserId,
        sanctionTableId: table.id,
        ...(await archiveScoreFilter(params.guildId)),
      },
    });
    targetLevel = count + 1;
  }

  // Find corresponding tier
  let tier = table.tiers.find((t) => t.level === targetLevel);

  // If level is beyond defined tiers, fetch the highest tier
  if (!tier && table.tiers.length > 0) {
    tier = table.tiers[table.tiers.length - 1];
  }

  return {
    table,
    tier,
    targetLevel,
  };
}

/** Rattache la sanction à son tableau. Elle est déjà appliquée : un échec ne doit pas la dire ratée. */
async function linkToTable(sanctionId: string, sanctionTableId: string): Promise<void> {
  await prisma.sanction.update({ where: { id: sanctionId }, data: { sanctionTableId } })
    .catch((err) => logger.error('Sanctions', `Sanction ${sanctionId} non rattachée au tableau ${sanctionTableId}:`, err));
}

/**
 * Applies a progressive sanction from a specific table to a member.
 */
export async function applyProgressiveSanction(params: {
  guildId: string;
  target: Target;
  moderator: Actor;
  tableName: string;
  bypassLevel?: number | null;
  reason?: string | null;
  guild: Guild;
  member: GuildMember | null;
  client: Client;
}) {
  const { table, tier, targetLevel } = await getNextTierInfo({
    guildId: params.guildId,
    targetUserId: params.target.id,
    tableName: params.tableName,
    bypassLevel: params.bypassLevel,
  });

  const locale = await resolveGuildLocale(params.guildId, params.guild.preferredLocale);
  const cleanReason = params.reason?.trim();
  const tierTag = m.x8_sanctiontable_tier_tag({ table: table.name, level: targetLevel }, { locale });
  const actionReason = cleanReason ? `${tierTag} ${cleanReason}` : tierTag;
  const customReason = tier?.customReason
    ? (cleanReason ? `${tier.customReason} | ${cleanReason}` : tier.customReason)
    : actionReason;

  if (!tier) {
    // Default fallback if no tiers configured
    const sanction = await registerWarnSanction({
      guildId: params.guildId,
      target: params.target,
      moderator: params.moderator,
      reason: actionReason,
      client: params.client,
    });

    await linkToTable(sanction.id, table.id);

    return { sanction, action: SanctionType.WARN, level: targetLevel, table };
  }

  let sanction;

  switch (tier.action) {
    case SanctionType.WARN: {
      sanction = await registerWarnSanction({
        guildId: params.guildId,
        target: params.target,
        moderator: params.moderator,
        reason: customReason,
        client: params.client,
        weight: tier.weight,
      });
      break;
    }
    case SanctionType.TIMEOUT: {
      if (!params.member) {
        throw new Error(m.x8_sanctiontable_member_required_timeout({}, { locale }));
      }
      if (!params.member.moderatable) {
        throw new Error(m.x8_sanctiontable_cannot_timeout({}, { locale }));
      }
      const durationMs = (tier.durationSeconds ?? 3600) * 1000;
      sanction = await registerTimeoutSanction({
        guildId: params.guildId,
        target: params.target,
        moderator: params.moderator,
        reason: customReason,
        durationMs,
        member: params.member,
        client: params.client,
      });
      break;
    }
    case SanctionType.KICK: {
      if (!params.member) {
        throw new Error(m.x8_sanctiontable_member_required_kick({}, { locale }));
      }
      if (!params.member.kickable) {
        throw new Error(m.x8_sanctiontable_cannot_kick({}, { locale }));
      }
      await params.member.kick(`${customReason} | ${m.x8_sanctiontable_moderator({ tag: params.moderator.tag }, { locale })}`);
      sanction = await recordOrThrow(params.guildId, 'Kick', () => registerKickSanction({
        guildId: params.guildId,
        target: params.target,
        moderator: params.moderator,
        reason: customReason,
        client: params.client,
      }));
      break;
    }
    case SanctionType.TEMP_BAN: {
      if (params.member && !params.member.bannable) {
        throw new Error(m.x8_sanctiontable_cannot_ban({}, { locale }));
      }
      const durationMs = (tier.durationSeconds ?? 86400) * 1000;
      await params.guild.members.ban(params.target.id, {
        reason: `${customReason} | ${m.x8_sanctiontable_moderator({ tag: params.moderator.tag }, { locale })}`,
      });
      sanction = await recordOrThrow(params.guildId, 'Tempban', () => registerBanSanction({
        guildId: params.guildId,
        target: params.target,
        moderator: params.moderator,
        reason: customReason,
        temporaryDurationMs: durationMs,
        client: params.client,
      }), true);
      break;
    }
    case SanctionType.BAN: {
      if (params.member && !params.member.bannable) {
        throw new Error(m.x8_sanctiontable_cannot_ban({}, { locale }));
      }
      await params.guild.members.ban(params.target.id, {
        reason: `${customReason} | ${m.x8_sanctiontable_moderator({ tag: params.moderator.tag }, { locale })}`,
      });
      sanction = await recordOrThrow(params.guildId, 'Ban', () => registerBanSanction({
        guildId: params.guildId,
        target: params.target,
        moderator: params.moderator,
        reason: customReason,
        client: params.client,
      }));
      break;
    }
    case SanctionType.SOFTBAN: {
      if (params.member && !params.member.bannable) {
        throw new Error(m.x8_sanctiontable_cannot_softban({}, { locale }));
      }
      // Ban for messages deletion
      await params.guild.members.ban(params.target.id, {
        deleteMessageSeconds: 7 * 24 * 60 * 60,
        reason: `${customReason} | ${m.x8_sanctiontable_softban_by({ tag: params.moderator.tag }, { locale })}`,
      });
      // Unban immediately. S'il reste banni, le modérateur doit le savoir.
      try {
        await params.guild.members.unban(params.target.id, `${m.x8_sanctiontable_softban_unban({}, { locale })} | ${m.x8_sanctiontable_moderator({ tag: params.moderator.tag }, { locale })}`);
      } catch (err) {
        logger.error('Sanctions', `Softban sur ${params.guildId} : débannissement en échec:`, err);
        throw new LocalizedError((lang) => m.b1_softban_unban_failed_desc({ user: params.target.tag }, { locale: lang }));
      }
      sanction = await recordOrThrow(params.guildId, 'Softban', () => registerSoftbanSanction({
        guildId: params.guildId,
        target: params.target,
        moderator: params.moderator,
        reason: customReason,
        client: params.client,
      }));
      break;
    }
    default: {
      throw new Error(m.x8_sanctiontable_unknown_type({ action: tier.action }, { locale }));
    }
  }

  await linkToTable(sanction.id, table.id);

  return { sanction, action: tier.action, level: targetLevel, table };
}
