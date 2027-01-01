import { toPublicUrl } from '../../utils/publicUrl.js';
import {
  type ButtonInteraction,
  type Client,
  type GuildMember,
  type Interaction,
  type TextChannel,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';
import crypto from 'node:crypto';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { isAutoGrantableRoleId } from '../../utils/adminLockPermissions.js';
import { type Prisma, LinkedAccountType, LinkedAccountStatus, VerificationStatus, VerificationLevel } from '@prisma/client';
import * as altAccountService from './altAccountService.js';
import { notifyMany } from '../notifications/notifyService.js';
import {
  closeFallbackChannel,
  deliverVerification,
  notifyStaffVerificationCompleted,
  type VerificationDeliveryResult,
} from './verificationDeliveryService.js';
import { resolveEventLogChannel } from '../../utils/logDispatch.js';
import * as m from '../../lib/paraglide/messages.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';

const VERIFICATION_TOKEN_EXPIRY_MS = 24 * 60 * 60 * 1000; // 24h

export function generateVerificationToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/** Crée la session et renvoie l'enregistrement complet (id nécessaire pour le repli). */
export async function createVerificationSessionRecord(
  guildId: string,
  userId: string,
  level: VerificationLevel = VerificationLevel.HIGH,
  appealId?: string | null
) {
  await prisma.securityVerification.updateMany({
    where: { guildId, userId, status: VerificationStatus.PENDING },
    data: { status: VerificationStatus.EXPIRED },
  });

  return prisma.securityVerification.create({
    data: {
      guildId,
      userId,
      token: generateVerificationToken(),
      level,
      appealId: appealId || null,
      status: VerificationStatus.PENDING,
      expiresAt: new Date(Date.now() + VERIFICATION_TOKEN_EXPIRY_MS),
    },
  });
}

export async function createVerificationSession(
  guildId: string,
  userId: string,
  level: VerificationLevel = VerificationLevel.HIGH,
  appealId?: string | null
): Promise<string> {
  const verification = await createVerificationSessionRecord(guildId, userId, level, appealId);
  return verification.token;
}

export async function getVerificationByToken(token: string) {
  const verification = await prisma.securityVerification.findUnique({
    where: { token },
  });

  if (!verification) return null;
  if (verification.expiresAt < new Date()) {
    await prisma.securityVerification.update({
      where: { id: verification.id },
      data: { status: VerificationStatus.EXPIRED },
    });
    return null;
  }
  if (verification.status !== VerificationStatus.PENDING) return null;

  return verification;
}

export function buildVerificationUrl(dashboardUrl: string, guildId: string, token: string): string {
  return `${toPublicUrl(dashboardUrl)}/verify/${guildId}/${token}`;
}

/**
 * Délai minimal entre deux demandes de vérification sur le même membre.
 *
 * Chaque demande coupe la parole au membre (timeout de 28 jours) et lui envoie
 * un MP : la relancer en boucle le harcèle sans rien apprendre au staff. Une
 * semaine, c'est une demande par membre et par serveur.
 */
export const VERIFICATION_REQUEST_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

/** Nombre de demandes remontées dans la fiche membre. */
const VERIFICATION_HISTORY_LIMIT = 10;

export type VerificationHistory = {
  entries: Array<{
    id: string;
    status: VerificationStatus;
    level: VerificationLevel;
    requestedAt: Date;
    verifiedAt: Date | null;
    expiresAt: Date | null;
  }>;
  total: number;
  lastRequestedAt: Date | null;
  lastVerifiedAt: Date | null;
  hasPending: boolean;
  cooldownUntil: Date | null;
};

/**
 * Historique des vérifications d'un membre, plus l'état anti-spam associé.
 *
 * Sert à la fois à l'affichage dans la fiche membre et au garde-fou côté API :
 * les deux doivent lire la même règle pour que le bouton grisé et le refus
 * serveur ne se contredisent jamais.
 */
export async function getVerificationHistory(
  guildId: string,
  userId: string,
): Promise<VerificationHistory> {
  const [rows, total] = await Promise.all([
    prisma.securityVerification.findMany({
      where: { guildId, userId },
      orderBy: { createdAt: 'desc' },
      take: VERIFICATION_HISTORY_LIMIT,
      select: {
        id: true,
        status: true,
        level: true,
        createdAt: true,
        verifiedAt: true,
        expiresAt: true,
      },
    }),
    prisma.securityVerification.count({ where: { guildId, userId } }),
  ]);

  const entries = rows.map((row) => ({
    id: row.id,
    status: row.status,
    level: row.level,
    requestedAt: row.createdAt,
    verifiedAt: row.verifiedAt,
    expiresAt: row.expiresAt,
  }));

  const lastRequestedAt = entries[0]?.requestedAt ?? null;
  const lastVerifiedAt = entries.find((entry) => entry.verifiedAt)?.verifiedAt ?? null;
  // Une session encore valide est toujours actionnable par le membre : inutile
  // d'en créer une seconde, elle invaliderait la première.
  const now = Date.now();
  const hasPending = entries.some(
    (entry) => entry.status === VerificationStatus.PENDING
      && (entry.expiresAt?.getTime() ?? 0) > now,
  );

  const cooldownEnd = lastRequestedAt
    ? new Date(lastRequestedAt.getTime() + VERIFICATION_REQUEST_COOLDOWN_MS)
    : null;

  return {
    entries,
    total,
    lastRequestedAt,
    lastVerifiedAt,
    hasPending,
    cooldownUntil: cooldownEnd && cooldownEnd.getTime() > now ? cooldownEnd : null,
  };
}

export function buildVerificationEmbed(
  guildName: string,
  title: string,
  description: string,
  color: string,
  verifyUrl: string,
  locale: BotLocale = 'fr',
): { embed: EmbedBuilder; row: ActionRowBuilder<ButtonBuilder> } {
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setDescription(description)
    .setColor(parseInt(color.replace('#', ''), 16))
    .addFields({
      name: m.x8_secverif_why_name({}, { locale }),
      value: m.x8_secverif_why_value_link({}, { locale }),
    })
    .setFooter({ text: m.x8_secverif_footer({ guildName }, { locale }) })
    .setTimestamp();

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel(m.x8_secverif_verify_button({}, { locale }))
      .setStyle(ButtonStyle.Link)
      .setURL(verifyUrl)
      .setEmoji('🔐'),
  );

  return { embed, row };
}

/**
 * Envoie le lien de vérification à un membre qui vient de rejoindre.
 * Si ses MP sont fermés, le lien est déposé dans un thread privé (ou un ticket)
 * et le staff est notifié - voir verificationDeliveryService.
 */
export async function sendVerificationDM(
  member: GuildMember,
  dashboardUrl: string,
): Promise<VerificationDeliveryResult | null> {
  const guild = member.guild;
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const guildConfig = await prisma.guild.findUnique({
    where: { id: guild.id },
    select: {
      verificationEnabled: true,
      verificationEmbedTitle: true,
      verificationEmbedDesc: true,
      verificationEmbedColor: true,
      verificationLevelJoin: true,
    },
  });

  if (!guildConfig?.verificationEnabled) return null;

  const verification = await createVerificationSessionRecord(
    guild.id,
    member.id,
    guildConfig.verificationLevelJoin || VerificationLevel.HIGH
  );
  const verifyUrl = buildVerificationUrl(dashboardUrl, guild.id, verification.token);
  const { embed, row } = buildVerificationEmbed(
    guild.name,
    guildConfig.verificationEmbedTitle,
    guildConfig.verificationEmbedDesc,
    guildConfig.verificationEmbedColor,
    verifyUrl,
    locale,
  );

  const result = await deliverVerification({
    client: member.client,
    guildId: guild.id,
    user: member.user,
    member,
    embed,
    row,
    reason: m.x8_secverif_join_reason({}, { locale }),
    verificationId: verification.id,
  });

  if (result.dmSent) {
    logger.info('SecurityVerif', `DM de vérification envoyé à ${member.user.tag} sur ${guild.name}`);
  }

  return result;
}

export async function sendVerificationEmbed(
  client: Client,
  guildId: string,
  channelId: string,
  _dashboardUrl: string,
): Promise<boolean> {
  const guildConfig = await prisma.guild.findUnique({
    where: { id: guildId },
    select: {
      verificationEmbedTitle: true,
      verificationEmbedDesc: true,
      verificationEmbedColor: true,
    },
  });

  if (!guildConfig) return false;

  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return false;

  const channel = await guild.channels.fetch(channelId).catch(() => null) as TextChannel | null;
  if (!channel) return false;
  const locale = await resolveGuildLocale(guildId, guild.preferredLocale);

  const embed = new EmbedBuilder()
    .setTitle(guildConfig.verificationEmbedTitle)
    .setDescription(guildConfig.verificationEmbedDesc)
    .setColor(parseInt(guildConfig.verificationEmbedColor.replace('#', ''), 16))
    .addFields({
      name: m.x8_secverif_why_name({}, { locale }),
      value: m.x8_secverif_why_value_button({}, { locale }),
    })
    .setFooter({ text: m.x8_secverif_footer({ guildName: guild.name }, { locale }) })
    .setTimestamp();

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`secverif_start_${guildId}`)
      .setLabel(m.x8_secverif_verify_button({}, { locale }))
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🔐'),
  );

  await channel.send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } });
  return true;
}

export async function handleVerifyButtonClick(
  interaction: ButtonInteraction,
  dashboardUrl: string,
): Promise<void> {
  const guildId = interaction.guildId!;
  const userId = interaction.user.id;
  const locale = await getEffectiveLocale(interaction);

  const guildConfig = await prisma.guild.findUnique({
    where: { id: guildId },
    select: {
      verificationLevelCommand: true,
    },
  });

  const existing = await prisma.securityVerification.findFirst({
    where: {
      guildId,
      userId,
      status: VerificationStatus.PENDING,
      expiresAt: { gt: new Date() },
    },
  });

  let token: string;
  if (existing) {
    token = existing.token;
  } else {
    token = await createVerificationSession(
      guildId,
      userId,
      guildConfig?.verificationLevelCommand || VerificationLevel.HIGH
    );
  }

  const verifyUrl = buildVerificationUrl(dashboardUrl, guildId, token);

  const embed = new EmbedBuilder()
    .setTitle(m.x8_secverif_click_title({}, { locale }))
    .setDescription(m.x8_secverif_click_desc({}, { locale }))
    .setColor(0x5865F2)
    .setTimestamp();

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel(m.x8_secverif_open_button({}, { locale }))
      .setStyle(ButtonStyle.Link)
      .setURL(verifyUrl)
      .setEmoji('🔗'),
  );

  await interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
}

export async function completeVerification(params: {
  token: string;
  verifiedDiscordId: string;
  ipAddress: string;
  dashboardUrl: string;
  client: Client;
  email?: string | null;
  connections?: unknown;
  guilds?: unknown;
  userFetched?: unknown;
  clientInfo?: Prisma.InputJsonValue | null;
}): Promise<{ success: boolean; message: string; duplicateDetected: boolean; duplicateUserId?: string; inviteUrl?: string | null }> {
  const { token, verifiedDiscordId, ipAddress, client } = params;

  const verification = await getVerificationByToken(token);
  if (!verification) {
    const fallbackLocale = await resolveGuildLocale(null);
    return { success: false, message: m.x8_secverif_invalid_token({}, { locale: fallbackLocale }), duplicateDetected: false };
  }
  const locale = await resolveGuildLocale(verification.guildId, client.guilds.cache.get(verification.guildId)?.preferredLocale);

  const guildConfig = await prisma.guild.findUnique({
    where: { id: verification.guildId },
    select: {
      verificationAction: true,
      verificationLogChannelId: true,
      logChannelId: true,
      verificationRoleId: true,
      verificationSaveIp: true,
      verificationSaveDevice: true,
    },
  });

  let saveIp = guildConfig?.verificationSaveIp ?? true;
  let saveDevice = guildConfig?.verificationSaveDevice ?? true;
  if (verification.appealId) {
    const appealConfig = await prisma.banAppealConfig.findUnique({
      where: { guildId: verification.guildId },
      select: { appealSaveIp: true, appealSaveDevice: true },
    });
    saveIp = appealConfig?.appealSaveIp ?? true;
    saveDevice = appealConfig?.appealSaveDevice ?? true;
  }
  const ipToStore = saveIp ? ipAddress : null;
  const deviceToStore = saveDevice ? (params.clientInfo || null) : null;

  if (verification.userId !== verifiedDiscordId) {
    const evidence = {
      expectedUserId: verification.userId,
      authenticatedUserId: verifiedDiscordId,
      ipAddress: ipToStore,
      deviceInfo: deviceToStore,
      detectedAt: new Date().toISOString(),
      method: 'oauth_mismatch',
    };

    await prisma.securityVerification.update({
      where: { id: verification.id },
      data: {
        status: VerificationStatus.FLAGGED,
        verifiedDiscordId,
        ipAddress: ipToStore,
        deviceInfo: deviceToStore || undefined,
        verifiedAt: new Date(),
        duplicateDetected: true,
        duplicateUserId: verifiedDiscordId,
        duplicateEvidence: evidence,
        email: params.email,
        connections: params.connections ? JSON.parse(JSON.stringify(params.connections)) : undefined,
        guilds: params.guilds ? JSON.parse(JSON.stringify(params.guilds)) : undefined,
        userFetched: params.userFetched ? JSON.parse(JSON.stringify(params.userFetched)) : undefined,
      },
    });

    // Jamais de liaison automatique sur une discordance de compte. Le lien de
    // vérification a pu être transmis à un tiers (hameçonnage, « clique pour
    // vérifier ») : le compte connecté n'est alors pas un double compte de
    // l'expéditeur. Le staff tranche, avec la preuve en main.
    // La proposition entre dans la file de revue du dashboard (liaisons en attente).
    await altAccountService.proposeLink({
      guildId: verification.guildId,
      user1Id: verification.userId,
      user2Id: verifiedDiscordId,
      reason: 'Vérification de sécurité : connexion avec un autre compte Discord que celui attendu.',
      metadata: evidence,
    }).catch(() => false);
    await notifyStaffOfDuplicate(client, verification.guildId, verification.userId, verifiedDiscordId, evidence, guildConfig?.verificationLogChannelId, false);

    return {
      success: true,
      message: m.x8_secverif_mismatch({}, { locale }),
      duplicateDetected: true,
      duplicateUserId: verifiedDiscordId,
    };
  }

  // Same user - check IP for other verifications on the same guild (only if IP saving is enabled)
  const sameIpVerifications = ipToStore ? await prisma.securityVerification.findMany({
    where: {
      guildId: verification.guildId,
      ipAddress: ipToStore,
      userId: { not: verifiedDiscordId },
      status: { in: [VerificationStatus.VERIFIED, VerificationStatus.FLAGGED] },
    },
    take: 5,
  }) : [];

  const sameDeviceVerifications = deviceToStore ? await prisma.securityVerification.findMany({
    where: {
      guildId: verification.guildId,
      deviceInfo: { equals: deviceToStore },
      userId: { not: verifiedDiscordId },
      status: { in: [VerificationStatus.VERIFIED, VerificationStatus.FLAGGED] },
    },
    take: 5,
  }) : [];

  let duplicateDetected = false;
  let duplicateUserId: string | undefined;
  let evidence: (Prisma.InputJsonObject & { method: string }) | null = null;

  if (sameIpVerifications.length > 0) {
    duplicateDetected = true;
    duplicateUserId = sameIpVerifications[0].userId;

    evidence = {
      sharedIp: ipToStore,
      matchedUserIds: sameIpVerifications.map(v => v.userId),
      detectedAt: new Date().toISOString(),
      method: 'ip_match',
    };
  } else if (sameDeviceVerifications.length > 0) {
    duplicateDetected = true;
    duplicateUserId = sameDeviceVerifications[0].userId;

    evidence = {
      sharedDevice: deviceToStore,
      matchedUserIds: sameDeviceVerifications.map(v => v.userId),
      detectedAt: new Date().toISOString(),
      method: 'device_match',
    };
  }

  if (duplicateDetected && duplicateUserId && evidence) {
    const action = guildConfig?.verificationAction || 'NOTIFY_STAFF';
    // Signal fort : même IP et même appareil que le même compte déjà vérifié.
    // Un seul des deux (box familiale, poste partagé) reste une probabilité.
    const strongMatch = sameIpVerifications.some((v) => sameDeviceVerifications.some((d) => d.userId === v.userId && v.userId === duplicateUserId))
      || (sameIpVerifications.length > 0 && sameDeviceVerifications.some((d) => sameIpVerifications.some((v) => v.userId === d.userId)));
    const { getLinkedSanctionSettings } = await import('./linkedSanctionService.js');
    const autoLink = action === 'AUTO_LINK'
      || (strongMatch && (await getLinkedSanctionSettings(verification.guildId)).autoLinkStrongSignals);

    if (autoLink) {
      await altAccountService.linkAccounts({
        guildId: verification.guildId,
        user1Id: verifiedDiscordId,
        user2Id: duplicateUserId,
        type: LinkedAccountType.AUTOMATIC,
        status: LinkedAccountStatus.VALIDATED,
        reason: m.x8_secverif_autolink_reason({ method: evidence.method === 'ip_match' ? m.x8_secverif_method_ip({}, { locale }) : m.x8_secverif_method_device({}, { locale }) }, { locale }),
        metadata: evidence,
      });
    } else {
      await altAccountService.proposeLink({
        guildId: verification.guildId,
        user1Id: verifiedDiscordId,
        user2Id: duplicateUserId,
        reason: `Vérification de sécurité : ${evidence.method === 'ip_match' ? 'même IP' : 'même appareil/navigateur'}, à confirmer.`,
        metadata: evidence,
      }).catch(() => false);
    }

    await notifyStaffOfDuplicate(
      client,
      verification.guildId,
      verifiedDiscordId,
      duplicateUserId,
      evidence,
      guildConfig?.verificationLogChannelId,
      autoLink,
    );

    await prisma.securityVerification.update({
      where: { id: verification.id },
      data: {
        status: VerificationStatus.FLAGGED,
        verifiedDiscordId,
        ipAddress: ipToStore,
        deviceInfo: deviceToStore || undefined,
        verifiedAt: new Date(),
        duplicateDetected: true,
        duplicateUserId,
        duplicateEvidence: evidence,
        email: params.email,
        connections: params.connections ? JSON.parse(JSON.stringify(params.connections)) : undefined,
        guilds: params.guilds ? JSON.parse(JSON.stringify(params.guilds)) : undefined,
        userFetched: params.userFetched ? JSON.parse(JSON.stringify(params.userFetched)) : undefined,
      },
    });
  } else {
    await prisma.securityVerification.update({
      where: { id: verification.id },
      data: {
        status: VerificationStatus.VERIFIED,
        verifiedDiscordId,
        ipAddress: ipToStore,
        deviceInfo: deviceToStore || undefined,
        verifiedAt: new Date(),
        email: params.email,
        connections: params.connections ? JSON.parse(JSON.stringify(params.connections)) : undefined,
        guilds: params.guilds ? JSON.parse(JSON.stringify(params.guilds)) : undefined,
        userFetched: params.userFetched ? JSON.parse(JSON.stringify(params.userFetched)) : undefined,
      },
    });
  }

  // Grant role & remove timeout if applicable
  let inviteUrl: string | null = null;
  try {
    const guild = await client.guilds.fetch(verification.guildId).catch(() => null);
    if (guild) {
      if (verification.appealId && !duplicateDetected) {
        await guild.members.unban(verification.userId, m.x8_secverif_unban_reason({}, { locale })).catch((err) => {
          logger.error('SecurityVerif', `Failed to unban ${verification.userId} after verification:`, err);
        });

        const appeal = await prisma.banAppeal.findUnique({
          where: { id: verification.appealId },
        });

        const appealConfig = await prisma.banAppealConfig.findUnique({
          where: { guildId: verification.guildId },
        });

        const { createReturnInvite } = await import('./banAppealService.js');
        inviteUrl = await createReturnInvite(client, verification.guildId, appealConfig?.inviteChannelId);

        const serverName = guild.name || m.x8_secverif_default_server({}, { locale });
        const defaultAcceptMsg = 'Félicitations ! Ton identité a été vérifiée avec succès. Tu peux rejoindre le serveur à nouveau en utilisant ce lien : {invite}';
        const acceptTemplate = appealConfig?.acceptMessage || defaultAcceptMsg;
        const { renderTemplate, sendMemberDM } = await import('./banAppealService.js');
        const dmMsg = renderTemplate(acceptTemplate, {
          server: serverName,
          invite: inviteUrl || m.x8_secverif_invite_unavailable({}, { locale }),
          reason: appeal?.decisionReason || '',
        });
        await sendMemberDM(client, verification.userId, dmMsg, guild.id, 'security.verification_notice');
      }

      const member = await guild.members.fetch(verifiedDiscordId).catch(() => null);
      if (member) {
        // Remove Timeout, mais seulement celui de la vérification : un timeout posé par un modérateur
        // (sanction active au casier) ou un double compte détecté le garde.
        const moderatorTimeout = await prisma.sanction.findFirst({
          where: { guildId: verification.guildId, targetUserId: verifiedDiscordId, type: 'TIMEOUT', status: 'ACTIVE' },
          select: { id: true },
        });
        if (!moderatorTimeout && !duplicateDetected && member.communicationDisabledUntilTimestamp && member.communicationDisabledUntilTimestamp > Date.now()) {
          await member.timeout(null, m.x8_secverif_timeout_reason({}, { locale })).catch(() => null);
          logger.info('SecurityVerif', `Timeout retiré pour ${verifiedDiscordId} après vérification.`);
        }

        // Grant role
        if (guildConfig?.verificationRoleId && !duplicateDetected && isAutoGrantableRoleId(member.guild, guildConfig.verificationRoleId)) {
          await member.roles.add(guildConfig.verificationRoleId).catch(() => null);
        }
      }
    }
  } catch (err) {
    logger.warn('SecurityVerif', `Impossible d'ajuster les rôles/timeout/débannissement pour ${verifiedDiscordId}:`, err);
  }

  // Le lien avait été déposé en serveur (MP fermés) : on referme le salon de repli.
  await closeFallbackChannel({
    client,
    guildId: verification.guildId,
    fallbackChannelId: verification.fallbackChannelId,
    fallbackKind: verification.fallbackKind,
  });

  // Un appel de bannissement ou un double compte n'ouvre pas l'accès : ce n'est pas une réussite.
  if (!verification.appealId && !duplicateDetected) {
    kotboEventBus.publish('verification:passed', {
      guildId: verification.guildId,
      userId: verifiedDiscordId,
      method: 'SECURITY',
      timestamp: Date.now(),
    });
  }

  await notifyStaffVerificationCompleted({
    client,
    guildId: verification.guildId,
    userId: verifiedDiscordId,
    status: duplicateDetected ? VerificationStatus.FLAGGED : VerificationStatus.VERIFIED,
    duplicateDetected,
    origin: verification.appealId ? m.x8_secverif_origin_appeal({}, { locale }) : m.x8_secverif_origin_security({}, { locale }),
  });

  return {
    success: true,
    message: duplicateDetected
      ? m.x8_secverif_result_duplicate({}, { locale })
      : (verification.appealId ? m.x8_secverif_result_unbanned({}, { locale }) : m.x8_secverif_result_ok({}, { locale })),
    duplicateDetected,
    duplicateUserId,
    inviteUrl,
  };
}

async function notifyStaffOfDuplicate(
  client: Client,
  guildId: string,
  userId1: string,
  userId2: string,
  evidence: Record<string, unknown>,
  /** Salon de vérification : prioritaire sur le routage des journaux. */
  verificationLogChannelId: string | null | undefined,
  autoLinked: boolean,
): Promise<void> {
  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return;
  const locale = await resolveGuildLocale(guildId, guild.preferredLocale);

  const method = evidence.method === 'oauth_mismatch'
    ? m.x8_secverif_dup_oauth({}, { locale })
    : evidence.method === 'device_match'
      ? m.x8_secverif_dup_device({}, { locale })
      : m.x8_secverif_dup_ip({}, { locale });

  const embed = new EmbedBuilder()
    .setTitle(autoLinked ? m.x8_secverif_dup_title_linked({}, { locale }) : m.x8_secverif_dup_title_potential({}, { locale }))
    .setColor(autoLinked ? 0x57F287 : 0xFFA500)
    .setDescription(m.x8_secverif_dup_desc({}, { locale }))
    .addFields(
      { name: m.x8_secverif_dup_account1({}, { locale }), value: `<@${userId1}> (\`${userId1}\`)`, inline: true },
      { name: m.x8_secverif_dup_account2({}, { locale }), value: `<@${userId2}> (\`${userId2}\`)`, inline: true },
      { name: m.x8_secverif_dup_method({}, { locale }), value: method },
      { name: m.x8_secverif_dup_status({}, { locale }), value: autoLinked ? m.x8_secverif_dup_status_linked({}, { locale }) : m.x8_secverif_dup_status_pending({}, { locale }) },
    )
    .setTimestamp();

  const components: ActionRowBuilder<ButtonBuilder>[] = [];

  if (!autoLinked) {
    components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`secverif_validate:${userId1}:${userId2}`)
          .setLabel(m.x8_secverif_btn_validate({}, { locale }))
          .setStyle(ButtonStyle.Success)
          .setEmoji('✅'),
        new ButtonBuilder()
          .setCustomId(`secverif_reject:${userId1}:${userId2}`)
          .setLabel(m.x8_secverif_btn_reject({}, { locale }))
          .setStyle(ButtonStyle.Secondary)
          .setEmoji('❌'),
      ),
    );
  }

  // Une liaison automatique est un constat ; une liaison en attente est une
  // demande sur laquelle le staff doit cliquer. Deux types, pour pouvoir couper
  // l'un sans perdre l'autre.
  const channel = await resolveEventLogChannel(guild, autoLinked ? 'alt_detection' : 'alt_validation', 'SecurityVerification', {
    moduleChannelId: verificationLogChannelId,
  });
  await channel?.send({ embeds: [embed], components, allowedMentions: { parse: [] } }).catch(() => null);

  // Notify managers via dashboard notifications
  const managers = await prisma.staffMember.findMany({
    where: {
      guildId,
      grade: { in: ['Manager', 'Admin', 'Administrateur', 'Fondateur', 'Direction'] },
    },
  });

  await notifyMany(managers.map((mgr) => mgr.userId), {
    guildId,
    kind: 'security.alt_detected',
    title: autoLinked ? m.x8_secverif_notif_title_linked({}, { locale }) : m.x8_secverif_notif_title_potential({}, { locale }),
    message: m.x8_secverif_notif_message({ userId1, userId2, method: evidence.method === 'oauth_mismatch' ? 'OAuth mismatch' : evidence.method === 'device_match' ? m.x8_secverif_notif_device({}, { locale }) : m.x8_secverif_notif_ip({}, { locale }) }, { locale }),
    severity: autoLinked ? 'SUCCESS' : 'WARNING',
    link: '/double-accounts',
    groupKey: 'security.alt_detected',
    dm: false,
  });
}

export async function handleVerificationStaffAction(interaction: Interaction): Promise<void> {
  if (!interaction.isButton()) return;
  const locale = await getEffectiveLocale(interaction);

  const parts = interaction.customId.split(':');
  const action = parts[0];
  const userId1 = parts[1];
  const userId2 = parts[2];

  if (action === 'secverif_validate') {
    await altAccountService.linkAccounts({
      guildId: interaction.guildId!,
      user1Id: userId1,
      user2Id: userId2,
      type: LinkedAccountType.AUTOMATIC,
      status: LinkedAccountStatus.VALIDATED,
      reason: m.x8_secverif_validated_reason({}, { locale }),
      linkedByUserId: interaction.user.id,
    });

    await interaction.update({
      content: m.x8_secverif_linked_done({ userId1, userId2, staffId: interaction.user.id }, { locale }),
      embeds: [],
      components: [],
    });
  } else if (action === 'secverif_reject') {
    // Mark the verification as not a duplicate
    await prisma.securityVerification.updateMany({
      where: {
        guildId: interaction.guildId!,
        userId: userId1,
        duplicateUserId: userId2,
        status: VerificationStatus.FLAGGED,
      },
      data: {
        status: VerificationStatus.VERIFIED,
        duplicateDetected: false,
        duplicateUserId: null,
      },
    });

    // Grant verification role since it was a false positive
    const guildConfig = await prisma.guild.findUnique({
      where: { id: interaction.guildId! },
      select: { verificationRoleId: true },
    });

    if (guildConfig?.verificationRoleId) {
      const guild = interaction.guild;
      if (guild) {
        const member = await guild.members.fetch(userId1).catch(() => null);
        if (member && isAutoGrantableRoleId(guild, guildConfig.verificationRoleId)) {
          await member.roles.add(guildConfig.verificationRoleId).catch(() => null);
        }
      }
    }

    await interaction.update({
      content: m.x8_secverif_false_positive({ staffId: interaction.user.id }, { locale }),
      embeds: [],
      components: [],
    });
  }
}

export async function cleanupExpiredVerifications(): Promise<number> {
  const result = await prisma.securityVerification.updateMany({
    where: {
      status: VerificationStatus.PENDING,
      expiresAt: { lt: new Date() },
    },
    data: { status: VerificationStatus.EXPIRED },
  });
  return result.count;
}
