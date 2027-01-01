import crypto from 'node:crypto';
import prisma from './db.js';
import { logger } from './logger.js';
import { buildAccessFields, type AccessType } from '../services/system/accessService.js';
import { invalidateLevelConfigCache } from '../services/progression/levelingService.js';

/**
 * Arrivée des serveurs, codes d'accès offerts et héritage d'offre des serveurs staff.
 *
 * Tout serveur où le bot est présent est servi : il n'y a plus de verrou d'activation.
 * Les colonnes `Guild.activated*` ne gardent que la date d'arrivée (`activatedAt`) et
 * la marque d'héritage d'offre (`activatedViaStaffLink`).
 */

const ACTIVATION_CODE_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Code d'accès `KB-XXXX-XXXX-XXXX`, tiré par `crypto`.
 *
 * Il était tiré par `Math.random`, qui n'est pas fait pour des secrets, et chaque bloc
 * prenait quatre chiffres d'un nombre en base 36 : un nombre court en donnait moins, et
 * le code sortait mal formé. Même alphabet et même format qu'avant.
 */
export function generateActivationCode(): string {
  const block = () => Array.from(
    { length: 4 },
    () => ACTIVATION_CODE_ALPHABET[crypto.randomInt(ACTIVATION_CODE_ALPHABET.length)],
  ).join('');
  return `KB-${block()}-${block()}-${block()}`;
}

function hashActivationCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

/**
 * Crée les lignes manquantes des serveurs rejoints pendant que le bot était arrêté :
 * discord.js n'émet pas `GuildCreate` pour eux, et bien des tables référencent `Guild`.
 */
export async function ensureGuildRows(guildIds: string[]): Promise<void> {
  if (guildIds.length === 0) return;
  const activatedAt = new Date();
  await prisma.guild.createMany({
    data: guildIds.map((id) => ({ id, activatedAt })),
    skipDuplicates: true,
  });
}

/**
 * Enregistre l'arrivée d'un serveur. Renvoie `true` la première fois seulement : un
 * serveur qui réapparaît après un redémarrage garde sa date d'arrivée.
 */
export async function registerGuildArrival(guildId: string): Promise<boolean> {
  await prisma.guild.createMany({ data: [{ id: guildId }], skipDuplicates: true });
  const { count } = await prisma.guild.updateMany({
    where: { id: guildId, activatedAt: null },
    data: { activatedAt: new Date() },
  });
  return count > 0;
}

/**
 * Résultat d'un code consommé, décrivant l'accès accordé au serveur.
 * `expiresAt` est null pour un accès permanent.
 */
export interface RedeemResult {
  accessType: AccessType;
  durationMinutes: number | null;
  expiresAt: Date | null;
}

/**
 * Consomme un code et pose sur le serveur l'accès qu'il porte.
 *
 * Le type d'accès (permanent, essai, abonnement) et sa durée sont portés par le
 * code : un code « essai 15 jours » pose directement la date de fin sur la guilde,
 * que le cron `access-lifecycle` se chargera ensuite de faire vivre.
 */
export async function redeemActivationCode(guildId: string, code: string): Promise<RedeemResult> {
  const normalizedCode = code.trim().toUpperCase();
  const redeemedAt = new Date();
  let result: RedeemResult = { accessType: 'PERMANENT', durationMinutes: null, expiresAt: null };

  await prisma.$transaction(async (tx) => {
    const activationCode = await tx.activationCode.findUnique({
      where: { code: normalizedCode },
    });

    if (!activationCode || !activationCode.isActive || activationCode.usedAt) {
      throw new Error('Code invalide, déjà utilisé ou expiré.');
    }

    const accessFields = buildAccessFields(
      (activationCode.accessType as AccessType) ?? 'PERMANENT',
      activationCode.durationMinutes,
      redeemedAt,
    );
    result = {
      accessType: accessFields.accessType,
      durationMinutes: accessFields.accessExpiresAt ? activationCode.durationMinutes : null,
      expiresAt: accessFields.accessExpiresAt,
    };

    // Réclamation atomique : le filtre sur `usedAt`/`isActive` fait que, de deux
    // consommations simultanées du même code, une seule voit `count === 1`.
    const claimed = await tx.activationCode.updateMany({
      where: { code: normalizedCode, isActive: true, usedAt: null },
      data: {
        usedAt: redeemedAt,
        usedByGuildId: guildId,
        isActive: false,
      },
    });
    if (claimed.count !== 1) {
      throw new Error('Code invalide, déjà utilisé ou expiré.');
    }

    const data = {
      activationCode: hashActivationCode(normalizedCode),
      activatedViaStaffLink: false,
      ...accessFields,
    };
    await tx.guild.upsert({
      where: { id: guildId },
      update: data,
      create: { id: guildId, activatedAt: redeemedAt, ...data },
    });
  });

  logger.success(
    'Access',
    `Code consommé par le serveur ${guildId}` +
      (result.expiresAt ? ` (${result.accessType}, fin le ${result.expiresAt.toISOString()}).` : '.'),
  );

  // Origine de l'accès : un serveur venu d'un code partenaire et un serveur venu
  // du libre-service ne se comportent ni a la conversion ni a la retention.
  const { trackAcquisitionStep } = await import('../services/analytics/acquisitionService.js');
  trackAcquisitionStep({
    step: 'code_activated',
    guildId,
    metadata: { origin: 'CODE', accessType: result.accessType, durationMinutes: result.durationMinutes },
    occurredAt: redeemedAt,
  });

  // Les serveurs staff liés héritent du code de leur principal.
  await syncLinkedStaffGuilds(guildId);

  return result;
}

/**
 * Retire l'accès offert par un code révoqué : le serveur repasse sur l'offre
 * gratuite. Un serveur qui paie un abonnement garde son offre et son échéance.
 *
 * Renvoie `true` si l'accès du serveur a réellement été retiré.
 */
export async function revokeCodeAccess(guildId: string): Promise<boolean> {
  const guild = await prisma.guild.findUnique({
    where: { id: guildId },
    select: { stripeSubscriptionStatus: true, discordEntitlementId: true, discordEntitlementEndsAt: true },
  });
  if (!guild) return false;

  const { ENTITLING_STATUSES } = await import('../services/billing/entitlingStatuses.js');
  const { hasDiscordCoverage } = await import('../services/billing/discordCoverage.js');
  const paying = ENTITLING_STATUSES.has(guild.stripeSubscriptionStatus ?? '') || hasDiscordCoverage(guild);

  await prisma.guild.update({
    where: { id: guildId },
    data: { activationCode: null, ...(paying ? {} : buildAccessFields('PERMANENT', null)) },
  });
  if (paying) return false;

  const { setGuildPlan } = await import('../services/system/planService.js');
  await setGuildPlan(guildId, 'FREE', "code d'accès révoqué");
  return true;
}

export type StaffGuildSyncResult = 'inherited' | 'released' | 'unchanged';

/**
 * Aligne l'offre d'un serveur staff sur celle de son serveur principal lié.
 * Ne touche jamais un serveur staff qui a sa propre offre ou son propre code.
 */
export async function syncStaffGuildPlan(staffGuildId: string): Promise<StaffGuildSyncResult> {
  const links = await prisma.staffServerLink.findMany({
    where: { staffGuildId, enabled: true },
    include: { mainGuild: { select: { id: true, activationCode: true, plan: true } } },
  });
  const main = links[0]?.mainGuild;

  const current = await prisma.guild.findUnique({
    where: { id: staffGuildId },
    select: { activatedAt: true, activatedViaStaffLink: true, activationCode: true, plan: true },
  });
  const inherits = !!current?.activatedViaStaffLink;

  if (main) {
    const ownAccess = !!current && !inherits && (current.plan !== 'FREE' || !!current.activationCode);
    if (ownAccess || (inherits && current!.plan === main.plan)) return 'unchanged';

    const data = { plan: main.plan, activationCode: main.activationCode, activatedViaStaffLink: true };
    await prisma.guild.upsert({
      where: { id: staffGuildId },
      update: data,
      create: { id: staffGuildId, ...data },
    });
    const { invalidatePlan } = await import('../services/system/planService.js');
    await invalidatePlan(staffGuildId);

    // Serveur que le bot n'avait encore jamais vu : défauts d'un serveur staff.
    if (!current?.activatedAt) await applyStaffServerFeatureDefaults(staffGuildId);

    logger.success('Access', `Le serveur staff ${staffGuildId} suit l'offre de ${main.id}.`);
    return 'inherited';
  }

  if (!inherits) return 'unchanged';

  await prisma.guild.update({
    where: { id: staffGuildId },
    data: { activationCode: null, activatedViaStaffLink: false, plan: 'FREE' },
  });
  const { invalidatePlan } = await import('../services/system/planService.js');
  await invalidatePlan(staffGuildId);
  logger.success('Access', `Le serveur staff ${staffGuildId} n'est plus lié : retour sur l'offre gratuite.`);
  return 'released';
}

/**
 * Désactive par défaut les modules communautaires (économie, leveling) sur un nouveau
 * serveur staff. Défaut appliqué une seule fois : un admin peut les réactiver
 * manuellement ensuite sans que le bot ne les réimpose.
 */
async function applyStaffServerFeatureDefaults(guildId: string): Promise<void> {
  await prisma.economyConfig.upsert({
    where: { guildId },
    update: { enabled: false, rpgEnabled: false, shopEnabled: false, guildsEnabled: false },
    create: { guildId, enabled: false, rpgEnabled: false, shopEnabled: false, guildsEnabled: false },
  }).catch((err) => logger.warn('Access', `Impossible d'appliquer les défauts économie sur ${guildId}:`, err));

  await prisma.levelConfig.upsert({
    where: { guildId },
    update: { enabled: false },
    create: { guildId, enabled: false },
  }).catch((err) => logger.warn('Access', `Impossible d'appliquer les défauts leveling sur ${guildId}:`, err));
  await invalidateLevelConfigCache(guildId).catch(() => null);
}

/** Propage l'offre d'un serveur principal à tous les serveurs staff qui lui sont liés. */
export async function syncLinkedStaffGuilds(mainGuildId: string): Promise<void> {
  const links = await prisma.staffServerLink.findMany({
    where: { mainGuildId, enabled: true },
    select: { staffGuildId: true },
  });

  for (const link of links) {
    await syncStaffGuildPlan(link.staffGuildId).catch((err) =>
      logger.error('Access', `Offre du serveur staff ${link.staffGuildId} non synchronisée :`, err),
    );
  }
}
