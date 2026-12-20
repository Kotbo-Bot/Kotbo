/**
 * shieldService.ts - Shield, le niveau d'alerte du serveur.
 *
 * Cinq niveaux, du 5 (« Tout va bien ») au 1 (« Catastrophe »). Chaque niveau
 * applique un ensemble de mesures, cumulatives en descendant :
 *
 *   5  vérification Discord moyenne
 *   4  captcha activé s'il est configuré, sinon vérification élevée
 *   3  vérification maximale, captcha pour tous les arrivants, MP fermés
 *   2  + captcha gelé (les arrivants attendent) ; sans captcha, mode raid
 *   1  + verrouillage du serveur (@everyone ne peut plus écrire ni parler)
 *
 * Le niveau ne change jamais seul. Shield mémorise ce qu'il a lui-même activé
 * (shieldState) : remonter vers 5 ne défait que ça, jamais ce que le staff
 * avait activé à la main avant l'alerte.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  GuildVerificationLevel,
  PermissionFlagsBits,
  PermissionsBitField,
  type Guild,
  type GuildBasedChannel,
  type GuildTextBasedChannel,
} from 'discord.js';
import { Prisma, type RaidProtectionConfig } from '@prisma/client';
import { logger } from '../../utils/logger.js';
import {
  activateRaidMode,
  deactivateRaidMode,
  disableDmLock,
  enableDmLock,
  getRaidProtectionConfig,
  upsertRaidProtectionConfig,
} from './raidProtectionService.js';
import { releaseFrozenCaptchas } from './captchaService.js';
import { resolveEventLogChannel } from '../../utils/logDispatch.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';

export type ShieldLevel = 1 | 2 | 3 | 4 | 5;

type ShieldLevelMeta = { name: string; emoji: string; color: number; summary: string };

/** Nom, emoji, couleur et résumé d'un niveau Shield dans la langue demandée. */
export function shieldLevelMeta(level: ShieldLevel, locale: BotLocale): ShieldLevelMeta {
  switch (level) {
    case 5: return { name: m.x8_shield_l5_name({}, { locale }), emoji: '🔵', color: 0x3b82f6, summary: m.x8_shield_l5_summary({}, { locale }) };
    case 4: return { name: m.x8_shield_l4_name({}, { locale }), emoji: '🟢', color: 0x22c55e, summary: m.x8_shield_l4_summary({}, { locale }) };
    case 3: return { name: m.x8_shield_l3_name({}, { locale }), emoji: '🟡', color: 0xeab308, summary: m.x8_shield_l3_summary({}, { locale }) };
    case 2: return { name: m.x8_shield_l2_name({}, { locale }), emoji: '🔴', color: 0xef4444, summary: m.x8_shield_l2_summary({}, { locale }) };
    case 1: return { name: m.x8_shield_l1_name({}, { locale }), emoji: '⚪', color: 0xf5f5f5, summary: m.x8_shield_l1_summary({}, { locale }) };
  }
}

/** Version française, conservée pour les appelants qui n'ont pas encore de langue. */
export const SHIELD_LEVELS: Record<ShieldLevel, ShieldLevelMeta> = {
  5: shieldLevelMeta(5, 'fr'),
  4: shieldLevelMeta(4, 'fr'),
  3: shieldLevelMeta(3, 'fr'),
  2: shieldLevelMeta(2, 'fr'),
  1: shieldLevelMeta(1, 'fr'),
};

/** Permissions retirées à @everyone au niveau 1. */
const LOCK_BITS = [
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.AddReactions,
  PermissionFlagsBits.CreatePublicThreads,
  PermissionFlagsBits.CreatePrivateThreads,
  PermissionFlagsBits.SendVoiceMessages,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.Speak,
  PermissionFlagsBits.UseApplicationCommands,
];

type ShieldState = {
  /** Niveau de vérification avant la première alerte. */
  verificationBefore?: GuildVerificationLevel;
  captchaEnabled?: boolean;
  dmLock?: boolean;
  raidMode?: boolean;
  /** Permissions retirées à @everyone (bitfield en chaîne). */
  lockedBits?: string;
};

export function isShieldLevel(value: unknown): value is ShieldLevel {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5;
}

export function captchaConfigured(config: RaidProtectionConfig | null): boolean {
  return Boolean(config?.captchaChannelId && config?.captchaUnverifiedRoleId);
}

/** Le captcha est-il gelé (arrivants retenus derrière la porte) ? */
export function isCaptchaFrozen(config: RaidProtectionConfig | null): boolean {
  return Boolean(config && config.shieldLevel <= 2 && captchaConfigured(config));
}

function targetVerification(level: ShieldLevel, hasCaptcha: boolean): GuildVerificationLevel {
  if (level <= 3) return GuildVerificationLevel.VeryHigh;
  if (level === 4 && !hasCaptcha) return GuildVerificationLevel.High;
  return GuildVerificationLevel.Medium;
}

export type ShieldResult = { previous: ShieldLevel; level: ShieldLevel; warnings: string[] };

/**
 * Applique un niveau. Chaque mesure est tentée indépendamment : une permission
 * manquante pour l'une ne bloque pas les autres, elle remonte en avertissement.
 */
export async function setShieldLevel(guild: Guild, level: ShieldLevel, actorId: string): Promise<ShieldResult> {
  const config = (await getRaidProtectionConfig(guild.id)) ?? (await upsertRaidProtectionConfig(guild.id, {}));
  const previous = (isShieldLevel(config.shieldLevel) ? config.shieldLevel : 5) as ShieldLevel;
  const state: ShieldState = { ...((config.shieldState as ShieldState | null) ?? {}) };
  const warnings: string[] = [];
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const me = guild.members.me;
  const hasCaptcha = captchaConfigured(config);

  // ── Vérification Discord ──────────────────────────────────────────────
  if (me?.permissions.has(PermissionFlagsBits.ManageGuild)) {
    if (state.verificationBefore === undefined && level < 5) state.verificationBefore = guild.verificationLevel;
    const target =
      level === 5 ? state.verificationBefore ?? GuildVerificationLevel.Medium : targetVerification(level, hasCaptcha);
    if (guild.verificationLevel !== target) {
      await guild.setVerificationLevel(target, m.x8_shield_verification_reason({ level }, { locale })).catch((err) => {
        warnings.push(m.x8_shield_warn_verification({}, { locale }));
        logger.warn('Shield', `Vérification non modifiée sur ${guild.id}: ${String(err)}`);
      });
    }
    if (level === 5) delete state.verificationBefore;
  } else {
    warnings.push(m.x8_shield_warn_manage_guild({}, { locale }));
  }

  // ── Captcha ───────────────────────────────────────────────────────────
  const wantCaptcha = level <= 4 && hasCaptcha;
  if (wantCaptcha && !config.captchaEnabled) {
    await upsertRaidProtectionConfig(guild.id, { captchaEnabled: true });
    state.captchaEnabled = true;
  } else if (!wantCaptcha && state.captchaEnabled) {
    await upsertRaidProtectionConfig(guild.id, { captchaEnabled: false });
    delete state.captchaEnabled;
  }
  if (level <= 3 && !hasCaptcha) {
    warnings.push(m.x8_shield_warn_no_captcha({}, { locale }));
  }

  // ── Fermeture des MP ──────────────────────────────────────────────────
  const wantDmLock = level <= 3;
  if (wantDmLock && !config.dmLockEnabled) {
    if (!guild.features.includes('COMMUNITY')) {
      warnings.push(m.x8_shield_warn_community({}, { locale }));
    } else {
      await enableDmLock(guild, null).catch(() => warnings.push(m.x8_shield_warn_dm_lock({}, { locale })));
      state.dmLock = true;
    }
  } else if (!wantDmLock && state.dmLock) {
    await disableDmLock(guild).catch(() => null);
    delete state.dmLock;
  }

  // ── Mode raid (seulement sans captcha) ───────────────────────────────
  const wantRaid = level <= 2 && !hasCaptcha;
  const fresh = await getRaidProtectionConfig(guild.id);
  if (wantRaid && !fresh?.raidModeActive) {
    await activateRaidMode(guild, fresh ?? config, true, actorId);
    state.raidMode = true;
  } else if (!wantRaid && state.raidMode) {
    await deactivateRaidMode(guild).catch(() => null);
    delete state.raidMode;
  }

  // ── Verrouillage du serveur ───────────────────────────────────────────
  const everyone = guild.roles.everyone;
  if (level === 1 && !state.lockedBits) {
    if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
      warnings.push(m.x8_shield_warn_manage_roles({}, { locale }));
    } else {
      const removed = new PermissionsBitField(LOCK_BITS).bitfield & everyone.permissions.bitfield;
      await everyone
        .setPermissions(everyone.permissions.remove(LOCK_BITS), m.x8_shield_lock_reason({}, { locale }))
        .then(() => (state.lockedBits = removed.toString()))
        .catch((err) => {
          warnings.push(m.x8_shield_warn_lock_failed({}, { locale }));
          logger.warn('Shield', `Verrouillage impossible sur ${guild.id}: ${String(err)}`);
        });
      const leaks = rolesThatCanStillTalk(guild);
      if (leaks.length > 0) warnings.push(m.x8_shield_warn_leaks({ roles: leaks.map((r) => `<@&${r}>`).join(', ') }, { locale }));
    }
  } else if (level > 1 && state.lockedBits) {
    // On ne rend que ce que Shield a retiré : une permission retirée à la
    // main pendant l'alerte reste retirée.
    await everyone
      .setPermissions(everyone.permissions.add(BigInt(state.lockedBits)), m.x8_shield_unlock_reason({ level }, { locale }))
      .then(() => delete state.lockedBits)
      .catch(() => warnings.push(m.x8_shield_warn_unlock_failed({}, { locale })));
  }

  await upsertRaidProtectionConfig(guild.id, {
    shieldLevel: level,
    // Prisma refuse null pour une colonne JSON : DbNull vide la colonne.
    shieldState: (Object.keys(state).length > 0 ? state : Prisma.DbNull) as never,
    shieldChangedAt: new Date(),
    shieldChangedBy: actorId,
  });

  // Le captcha dégèle en quittant les niveaux 2 et 1 : les arrivants retenus
  // reçoivent leur défi.
  if (previous <= 2 && level > 2 && hasCaptcha) {
    void releaseFrozenCaptchas(guild).catch((err) => logger.warn('Shield', `Dégel du captcha incomplet (${guild.id}): ${String(err)}`));
  }

  if (previous !== level) {
    await logLevelChange(guild, previous, level, actorId);
    void refreshShieldDisplays(guild).catch(() => null);
  }
  logger.warn('Shield', `${guild.id} : Shield ${previous} → ${level} par ${actorId}${warnings.length ? ` (${warnings.length} avertissement(s))` : ''}`);
  return { previous, level, warnings };
}

/** Rôles autres que @everyone qui gardent l'écriture pendant un verrouillage. */
function rolesThatCanStillTalk(guild: Guild): string[] {
  return guild.roles.cache
    .filter((r) => r.id !== guild.id && !r.managed && r.permissions.has(PermissionFlagsBits.SendMessages) && !r.permissions.has(PermissionFlagsBits.ManageMessages) && r.members.size > 0)
    .map((r) => r.id)
    .slice(0, 10);
}

async function logLevelChange(guild: Guild, previous: ShieldLevel, level: ShieldLevel, actorId: string): Promise<void> {
  const channel = await resolveEventLogChannel(guild, 'security_shield', 'Shield');
  if (!channel) return;
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const meta = shieldLevelMeta(level, locale);
  const description = level < previous
    ? m.x8_shield_log_raised({ previous, level, actorId, summary: meta.summary }, { locale })
    : m.x8_shield_log_lowered({ previous, level, actorId, summary: meta.summary }, { locale });
  const embed = new EmbedBuilder()
    .setColor(meta.color)
    .setTitle(m.x8_shield_log_title({ emoji: meta.emoji, level, name: meta.name }, { locale }))
    .setDescription(description)
    .setTimestamp();
  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
}

// ── Panneau et salon de statut ──────────────────────────────────────────────

export function buildShieldPanel(level: ShieldLevel, locale: BotLocale) {
  const meta = shieldLevelMeta(level, locale);
  const legend = ([5, 4, 3, 2, 1] as ShieldLevel[])
    .map((l) => {
      const lm = shieldLevelMeta(l, locale);
      return `${lm.emoji} **Shield ${l}** · ${lm.name}${l === level ? ' ◀' : ''}\n${lm.summary}`;
    })
    .join('\n\n');
  const embed = new EmbedBuilder()
    .setColor(meta.color)
    .setTitle(m.x8_shield_panel_title({ emoji: meta.emoji, level, name: meta.name }, { locale }))
    .setDescription(m.x8_shield_panel_desc({ legend }, { locale }))
    .setFooter({ text: m.x8_shield_panel_footer({}, { locale }) });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ([5, 4, 3, 2, 1] as ShieldLevel[]).map((l) =>
      new ButtonBuilder()
        .setCustomId(`shield:set:${l}`)
        .setLabel(`${l}`)
        .setEmoji(shieldLevelMeta(l, locale).emoji)
        .setStyle(l === level ? ButtonStyle.Primary : l <= 2 ? ButtonStyle.Danger : ButtonStyle.Secondary)
        .setDisabled(l === level)
    )
  );
  return { embeds: [embed], components: [row] };
}

/** Un salon de panneau ne doit pas être visible de tout le serveur. */
export function isStaffOnlyChannel(channel: GuildBasedChannel): boolean {
  return !channel.permissionsFor(channel.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel);
}

export async function postShieldPanel(guild: Guild, channelId: string): Promise<{ ok: true; messageId: string } | { ok: false; reason: string }> {
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased() || !('send' in channel)) return { ok: false, reason: m.x8_shield_post_no_channel({}, { locale }) };
  if (!isStaffOnlyChannel(channel)) return { ok: false, reason: m.x8_shield_post_public_channel({}, { locale }) };
  const config = await getRaidProtectionConfig(guild.id);
  const level = (isShieldLevel(config?.shieldLevel) ? config!.shieldLevel : 5) as ShieldLevel;

  // L'ancien panneau est retiré : deux panneaux se contrediraient.
  if (config?.shieldPanelChannelId && config.shieldPanelMessageId) {
    const old = await guild.channels.fetch(config.shieldPanelChannelId).catch(() => null);
    if (old?.isTextBased()) await old.messages.delete(config.shieldPanelMessageId).catch(() => null);
  }
  const message = await (channel as GuildTextBasedChannel).send(buildShieldPanel(level, locale)).catch(() => null);
  if (!message) return { ok: false, reason: m.x8_shield_post_cannot_write({}, { locale }) };
  await upsertRaidProtectionConfig(guild.id, { shieldPanelChannelId: channel.id, shieldPanelMessageId: message.id });
  return { ok: true, messageId: message.id };
}

/** Crée un salon #shield invisible pour @everyone, à ouvrir ensuite aux rôles de l'équipe. */
export async function createShieldPanelChannel(guild: Guild): Promise<string> {
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const channel = await guild.channels.create({
    name: 'shield',
    type: ChannelType.GuildText,
    topic: m.x8_shield_panel_channel_topic({}, { locale }),
    permissionOverwrites: [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: guild.members.me!.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks] },
    ],
    reason: m.x8_shield_panel_channel_reason({}, { locale }),
  });
  return channel.id;
}

/** Salon vocal de statut, à côté du panneau, avec ses permissions. Personne ne peut s'y connecter. */
export async function createShieldStatusChannel(guild: Guild): Promise<string> {
  const config = await getRaidProtectionConfig(guild.id);
  const panel = config?.shieldPanelChannelId ? guild.channels.cache.get(config.shieldPanelChannelId) : null;
  const level = (isShieldLevel(config?.shieldLevel) ? config!.shieldLevel : 5) as ShieldLevel;
  const overwrites = panel && 'permissionOverwrites' in panel ? [...panel.permissionOverwrites.cache.values()].map((o) => ({ id: o.id, allow: o.allow, deny: o.deny, type: o.type })) : [];
  const channel = await guild.channels.create({
    name: statusName(level),
    type: ChannelType.GuildVoice,
    parent: panel && 'parentId' in panel ? panel.parentId : undefined,
    permissionOverwrites: [
      ...overwrites.filter((o) => o.id !== guild.roles.everyone.id),
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.Connect, ...(overwrites.some((o) => o.id === guild.roles.everyone.id) ? [PermissionFlagsBits.ViewChannel] : [])] },
    ],
    reason: m.x8_shield_status_channel_reason({}, { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) }),
  });
  await upsertRaidProtectionConfig(guild.id, { shieldStatusChannelId: channel.id });
  return channel.id;
}

function statusName(level: ShieldLevel): string {
  return `${shieldLevelMeta(level, 'fr').emoji} Shield ${level}`;
}

/**
 * Met à jour le panneau et le nom du salon de statut. Discord limite le
 * renommage d'un salon à deux fois toutes les dix minutes : le panneau reste
 * la référence, le salon de statut suit quand il peut.
 */
export async function refreshShieldDisplays(guild: Guild): Promise<void> {
  const config = await getRaidProtectionConfig(guild.id);
  if (!config) return;
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const level = (isShieldLevel(config.shieldLevel) ? config.shieldLevel : 5) as ShieldLevel;
  if (config.shieldPanelChannelId && config.shieldPanelMessageId) {
    const channel = await guild.channels.fetch(config.shieldPanelChannelId).catch(() => null);
    if (channel?.isTextBased()) {
      const message = await channel.messages.fetch(config.shieldPanelMessageId).catch(() => null);
      await message?.edit(buildShieldPanel(level, locale)).catch(() => null);
    }
  }
  if (config.shieldStatusChannelId) {
    const status = await guild.channels.fetch(config.shieldStatusChannelId).catch(() => null);
    if (status && 'setName' in status && status.name !== statusName(level)) {
      await Promise.race([status.setName(statusName(level), 'Shield').catch(() => null), new Promise((r) => setTimeout(r, 5_000))]);
    }
  }
}
