import { type Client, type Guild, type GuildMember, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, type TextChannel, PermissionFlagsBits } from 'discord.js';
import prisma from '../../utils/db.js';
import { cache } from '../../utils/cache.js';
import { notifyJoinBlocked } from '../notifications/notifyService.js';
import { logger } from '../../utils/logger.js';
import { withLock } from '../../utils/keyedLock.js';
import { COLORS } from '../../utils/embeds.js';
import type { Prisma, RaidProtectionConfig } from '@prisma/client';
import { syncRaidLog } from './raidLogService.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

// Fenêtre max des incident actions Discord (invites/DMs pause) : 24h.
// On renouvelle par cron tant que le lock est actif.
const INCIDENT_ACTION_MAX_MS = 24 * 60 * 60 * 1000;

// ── Config (cache 60s, même pattern que getCachedGuild) ───────────────────────

export async function getRaidProtectionConfig(guildId: string): Promise<RaidProtectionConfig | null> {
  const cacheKey = `guild:${guildId}:raidprotection`;
  let config = await cache.get<RaidProtectionConfig>(cacheKey);
  if (!config) {
    config = await prisma.raidProtectionConfig.findUnique({ where: { guildId } });
    if (config) await cache.set(cacheKey, config, 60);
  }
  return config;
}

// La colonne JSON de Shield ne se type pas comme les autres : Prisma veut une
// valeur JSON en écriture, ou Prisma.DbNull pour la vider.
type RaidProtectionPatch = Partial<Omit<RaidProtectionConfig, 'guildId' | 'createdAt' | 'updatedAt' | 'shieldState'>> & {
  shieldState?: Prisma.InputJsonValue | typeof Prisma.DbNull;
};

export async function upsertRaidProtectionConfig(guildId: string, data: RaidProtectionPatch): Promise<RaidProtectionConfig> {
  const config = await prisma.raidProtectionConfig.upsert({
    where: { guildId },
    create: { guildId, ...data } as Prisma.RaidProtectionConfigUncheckedCreateInput,
    update: data as Prisma.RaidProtectionConfigUncheckedUpdateInput,
  });
  await cache.delete(`guild:${guildId}:raidprotection`);
  // Toute écriture du mode raid ou du niveau Shield passe ici.
  if ('raidModeActive' in data || 'shieldLevel' in data) await syncRaidLog(config);
  return config;
}

// ── Anti-raid : suivi des arrivées (fenêtre glissante en mémoire) ─────────────

const recentJoins = new Map<string, number[]>(); // guildId -> timestamps

/**
 * Enregistre une arrivée et déclenche le raid mode si le seuil est franchi.
 * Retourne true si un raid vient d'être détecté.
 */
export async function trackJoinAndDetectRaid(member: GuildMember, config: RaidProtectionConfig): Promise<boolean> {
  if (!config.antiRaidEnabled) return false;

  const now = Date.now();
  const windowMs = config.antiRaidJoinWindowSec * 1000;
  const timestamps = recentJoins.get(member.guild.id) ?? [];
  const pruned = timestamps.filter((t) => now - t < windowMs);
  pruned.push(now);
  recentJoins.set(member.guild.id, pruned);

  if (config.raidModeActive) return false; // Déjà en raid mode
  if (pruned.length < config.antiRaidJoinThreshold) return false;

  // `config` date d'avant la vague : relue sous verrou, une seule arrivée déclenche l'alerte.
  return withLock(`raidmode:${member.guild.id}`, async () => {
    if ((await getRaidProtectionConfig(member.guild.id))?.raidModeActive) return false;
    await activateRaidMode(member.guild, config, false);
    return true;
  });
}

export async function activateRaidMode(guild: Guild, config: RaidProtectionConfig, manual: boolean, activatedBy?: string): Promise<void> {
  await upsertRaidProtectionConfig(guild.id, {
    raidModeActive: true,
    raidModeActivatedAt: new Date(),
    raidModeManual: manual,
  });

  // Action automatique selon la config, sans poser joinLockEnabled (réservé au
  // lock manuel) : le blocage se dérive du raid mode actif et tombe avec lui.
  if (config.antiRaidAction === 'LOCK') {
    await syncIncidentActions(guild).catch((err) =>
      logger.error('RaidProtection', `Impossible d'activer le join lock pour ${guild.id}`, err)
    );
  }

  logger.warn('RaidProtection', `Raid mode activé sur ${guild.name} (${guild.id}) - ${manual ? 'manuel' : 'automatique'}`);
  await sendRaidAlert(guild, config, manual, activatedBy);
}

export async function deactivateRaidMode(guild: Guild, config?: RaidProtectionConfig | null): Promise<void> {
  const cfg = config ?? (await getRaidProtectionConfig(guild.id));
  await upsertRaidProtectionConfig(guild.id, {
    raidModeActive: false,
    raidModeActivatedAt: null,
    raidModeManual: false,
  });

  // Si le join lock a été posé par le raid mode (pas explicitement demandé), on le lève
  if (cfg && cfg.antiRaidAction === 'LOCK' && !cfg.joinLockEnabled) {
    await disableJoinLock(guild).catch(() => null);
  }
  recentJoins.delete(guild.id);
  logger.info('RaidProtection', `Raid mode désactivé sur ${guild.name} (${guild.id})`);
}

async function sendRaidAlert(guild: Guild, config: RaidProtectionConfig, manual: boolean, activatedBy?: string): Promise<void> {
  const channelId = config.antiRaidAlertChannelId;
  if (!channelId) return;

  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased()) return;

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const actionLabel: Record<string, string> = {
    LOCK: m.y2_rp_action_lock({}, { locale }),
    CAPTCHA: m.y2_rp_action_captcha({}, { locale }),
    KICK: m.y2_rp_action_kick({}, { locale }),
  };

  const embed = new EmbedBuilder()
    .setColor(COLORS.danger)
    .setTitle(m.y2_rp_title({}, { locale }))
    .setDescription(
      manual
        ? activatedBy
          ? m.y2_rp_manual_by({ userId: activatedBy }, { locale })
          : m.y2_rp_manual({}, { locale })
        : m.y2_rp_threshold({ count: config.antiRaidJoinThreshold, seconds: config.antiRaidJoinWindowSec }, { locale })
    )
    .addFields(
      { name: m.y2_rp_applied({}, { locale }), value: actionLabel[config.antiRaidAction] ?? config.antiRaidAction, inline: false },
      {
        name: m.y2_rp_disable_field({}, { locale }),
        value: manual
          ? m.y2_rp_disable_manual({}, { locale })
          : m.y2_rp_disable_auto({ minutes: config.antiRaidAutoDisableMinutes }, { locale }),
        inline: false,
      }
    )
    .setTimestamp();

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`rprot:raidmode_off:${guild.id}`)
      .setLabel(m.y2_rp_button_off({}, { locale }))
      .setStyle(ButtonStyle.Danger)
      .setEmoji('🛑')
  );

  await (channel as TextChannel).send({ embeds: [embed], components: [row] }).catch(() => null);
}

/** Cron : désactive les raid modes automatiques expirés. */
export async function autoDisableExpiredRaidModes(client: Client): Promise<void> {
  const actives = await prisma.raidProtectionConfig.findMany({
    where: { raidModeActive: true, raidModeManual: false, raidModeActivatedAt: { not: null } },
  });

  for (const config of actives) {
    const activatedAt = config.raidModeActivatedAt;
    if (!activatedAt) continue;
    const expiresAt = activatedAt.getTime() + config.antiRaidAutoDisableMinutes * 60 * 1000;
    if (Date.now() < expiresAt) continue;

    const guild = client.guilds.cache.get(config.guildId);
    if (!guild) continue;
    await deactivateRaidMode(guild, config).catch((err) =>
      logger.error('RaidProtection', `Auto-disable raid mode échoué pour ${config.guildId}`, err)
    );
  }
}

// ── Join Lock / DM Lock (incident actions Discord, renouvelées par cron) ──────

type IncidentActionsEditable = Guild & {
  setIncidentActions?: (options: { invitesDisabledUntil?: Date | null; dmsDisabledUntil?: Date | null }) => Promise<unknown>;
};

async function applyIncidentActions(guild: Guild, invites: boolean, dms: boolean): Promise<void> {
  const editable = guild as IncidentActionsEditable;
  if (typeof editable.setIncidentActions !== 'function') {
    logger.warn('RaidProtection', 'setIncidentActions indisponible dans cette version de discord.js');
    return;
  }
  const until = new Date(Date.now() + INCIDENT_ACTION_MAX_MS);
  await editable.setIncidentActions({
    invitesDisabledUntil: invites ? until : null,
    dmsDisabledUntil: dms ? until : null,
  });
}

async function syncIncidentActions(guild: Guild): Promise<void> {
  const config = await getRaidProtectionConfig(guild.id);
  const invites = Boolean(config?.joinLockEnabled || (config?.raidModeActive && config?.antiRaidAction === 'LOCK'));
  const dms = Boolean(config?.dmLockEnabled);
  await applyIncidentActions(guild, invites, dms);
}

export async function enableJoinLock(guild: Guild, until: Date | null): Promise<void> {
  await upsertRaidProtectionConfig(guild.id, { joinLockEnabled: true, joinLockUntil: until });
  await syncIncidentActions(guild);
}

export async function disableJoinLock(guild: Guild): Promise<void> {
  await upsertRaidProtectionConfig(guild.id, { joinLockEnabled: false, joinLockUntil: null });
  await syncIncidentActions(guild);
}

export async function enableDmLock(guild: Guild, until: Date | null): Promise<void> {
  await upsertRaidProtectionConfig(guild.id, { dmLockEnabled: true, dmLockUntil: until });
  await syncIncidentActions(guild);
}

export async function disableDmLock(guild: Guild): Promise<void> {
  await upsertRaidProtectionConfig(guild.id, { dmLockEnabled: false, dmLockUntil: null });
  await syncIncidentActions(guild);
}

// Au-dessus du pas du cron (1h) : la pause ne peut pas tomber entre deux passages.
const RENEW_MARGIN_MS = 90 * 60 * 1000;

/** Vrai si une pause voulue est absente ou expire avant le prochain passage. */
function needsRenewal(guild: Guild, config: RaidProtectionConfig): boolean {
  const limit = Date.now() + RENEW_MARGIN_MS;
  const expiring = (until?: Date | null) => !until || until.getTime() <= limit;
  const invites = config.joinLockEnabled || (config.raidModeActive && config.antiRaidAction === 'LOCK');
  return (
    (invites && expiring(guild.incidentsData?.invitesDisabledUntil)) ||
    (config.dmLockEnabled && expiring(guild.incidentsData?.dmsDisabledUntil))
  );
}

/**
 * Cron horaire : lève les locks arrivés à échéance, et ne renouvelle les incident
 * actions (plafonnées à 24h par Discord) qu'en fin de fenêtre, soit une fois par jour.
 */
export async function renewActiveLocks(client: Client): Promise<void> {
  const configs = await prisma.raidProtectionConfig.findMany({
    // Un raid mode LOCK pause les invitations sans poser joinLockEnabled : la
    // pause se renouvelle aussi tant qu'il dure (plafond Discord de 24h).
    where: { OR: [{ joinLockEnabled: true }, { dmLockEnabled: true }, { raidModeActive: true }] },
  });

  const now = Date.now();
  for (const config of configs) {
    const guild = client.guilds.cache.get(config.guildId);
    if (!guild) continue;

    try {
      // Expiration programmée ? Les deux verrous peuvent échoir au même passage.
      let expired = false;
      if (config.joinLockEnabled && config.joinLockUntil && config.joinLockUntil.getTime() <= now) {
        await disableJoinLock(guild);
        expired = true;
      }
      if (config.dmLockEnabled && config.dmLockUntil && config.dmLockUntil.getTime() <= now) {
        await disableDmLock(guild);
        expired = true;
      }
      if (!expired && needsRenewal(guild, config)) await syncIncidentActions(guild);
    } catch (err) {
      logger.error('RaidProtection', `Renouvellement des locks échoué pour ${config.guildId}`, err);
    }
  }
}

/** Kick d'un membre arrivé pendant un join lock (filet de sécurité au-delà de la pause des invitations). */
export async function handleJoinDuringLock(member: GuildMember, config: RaidProtectionConfig): Promise<boolean> {
  const lockActive = config.joinLockEnabled || (config.raidModeActive && config.antiRaidAction === 'LOCK');
  if (!lockActive || !config.joinLockKick) return false;
  if (member.user.bot) return false;

  const me = member.guild.members.me;
  if (!me?.permissions.has(PermissionFlagsBits.KickMembers)) return false;

  await notifyJoinBlocked(member.guild.id, member.id, config.joinLockMessage);
  const locale = await resolveGuildLocale(member.guild.id, member.guild.preferredLocale);
  await member.kick(m.y2_rp_kick_lock({}, { locale })).catch(() => null);
  return true;
}

/** Kick auto pendant un raid mode configuré en action KICK. */
export async function handleJoinDuringRaidKick(member: GuildMember, config: RaidProtectionConfig): Promise<boolean> {
  if (!config.raidModeActive || config.antiRaidAction !== 'KICK') return false;
  if (member.user.bot) return false;

  const locale = await resolveGuildLocale(member.guild.id, member.guild.preferredLocale);
  await notifyJoinBlocked(member.guild.id, member.id, m.y2_rp_blocked({ guild: member.guild.name }, { locale }));
  await member.kick(m.y2_rp_kick_raid({}, { locale })).catch(() => null);
  return true;
}
