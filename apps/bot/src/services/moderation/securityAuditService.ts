/**
 * securityAuditService.ts - Audit de sécurité complet d'un serveur.
 *
 * L'audit parcourt huit familles de contrôles (DISCORD, PERMISSIONS, BOTS,
 * WEBHOOKS, INVITES, MODULES, BOT_PERMS, HYGIENE) et produit :
 *   - un score global 0-100 et une note A-F ;
 *   - un sous-score par catégorie (pour la vue radar du dashboard) ;
 *   - des constats typés, avec les entités concernées (rôles, salons, membres) ;
 *   - quand c'est possible, un descripteur de correctif applicable en un clic.
 *
 * Chaque contrôle est isolé : une permission manquante côté bot dégrade le
 * contrôle concerné (listé dans `degraded`) sans faire échouer l'audit entier.
 */

import {
  type Guild,
  type GuildMember,
  type Role,
  GuildVerificationLevel,
  GuildExplicitContentFilter,
  GuildMFALevel,
  GuildDefaultMessageNotifications,
  AutoModerationRuleTriggerType,
  PermissionFlagsBits,
  ChannelType,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { getCachedGuild } from '../../utils/cache.js';
import { getRaidProtectionConfig } from './raidProtectionService.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';

// ─── Types ──────────────────────────────────────────────────────────────────────

export type AuditSeverity = 'CRITICAL' | 'WARNING' | 'INFO' | 'OK';

export type AuditCategory =
  | 'DISCORD'
  | 'PERMISSIONS'
  | 'BOTS'
  | 'WEBHOOKS'
  | 'INVITES'
  | 'MODULES'
  | 'BOT_PERMS'
  | 'HYGIENE';

export type AuditEntityType = 'role' | 'channel' | 'member' | 'bot' | 'webhook' | 'invite';

export type AuditEntity = { id: string; name: string; type: AuditEntityType; detail?: string };

/**
 * Correctif applicable automatiquement. `risky` marque les correctifs qui
 * modifient des permissions existantes : le dashboard demande confirmation.
 */
export type AuditFix = {
  action:
    | 'enable_raid_module'
    | 'enable_automod_module'
    | 'enable_guild_module'
    | 'discord_setting'
    | 'strip_everyone_permissions'
    | 'unmention_roles'
    | 'disable_widget';
  label: string;
  payload?: Record<string, unknown>;
  risky?: boolean;
};

/**
 * Renvoi vers la page qui permet de traiter le constat a la main. Sert aux
 * constats qui demandent une decision humaine plutot qu'un correctif : les
 * annoncer sans donner le chemin obligeait a chercher la page soi-meme.
 * `href` est une route interne du dashboard, jamais une URL externe.
 */
export type AuditLink = {
  href: string;
  label: string;
};

export type AuditFinding = {
  /** Identifiant stable, utilisé par l'UI pour cibler un correctif. */
  id: string;
  category: AuditCategory;
  severity: AuditSeverity;
  title: string;
  detail: string;
  recommendation?: string;
  /** Points retirés du score global (0 pour les constats OK). */
  weight: number;
  entities?: AuditEntity[];
  fix?: AuditFix;
  link?: AuditLink;
};

export type AuditCategoryScore = {
  category: AuditCategory;
  label: string;
  score: number;
  lost: number;
  max: number;
  counts: { critical: number; warning: number; info: number; ok: number };
};

export type SecurityAuditResult = {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
  categories: AuditCategoryScore[];
  findings: AuditFinding[];
  /** Contrôles qui n'ont pas pu tourner (permission manquante, serveur trop gros…). */
  degraded: string[];
  stats: {
    memberCount: number;
    roleCount: number;
    channelCount: number;
    botCount: number;
    webhookCount: number | null;
    inviteCount: number | null;
    adminMemberCount: number;
    nativeAutoModRules: number | null;
  };
  generatedAt: string;
  durationMs: number;
};

export type AuditOptions = {
  /**
   * Contrôles nécessitant la liste complète des membres (admins dormants,
   * admins hors staff…). Coûteux sur les gros serveurs.
   */
  deep?: boolean;
  /** Langue des constats ; par défaut celle du serveur. */
  locale?: BotLocale;
};

export const CATEGORY_LABELS = {
  DISCORD: m.y1_audit_cat_discord,
  PERMISSIONS: m.y1_audit_cat_permissions,
  BOTS: m.y1_audit_cat_bots,
  WEBHOOKS: m.y1_audit_cat_webhooks,
  INVITES: m.y1_audit_cat_invites,
  MODULES: m.y1_audit_cat_modules,
  BOT_PERMS: m.y1_audit_perm_bot,
  HYGIENE: m.y1_audit_cat_hygiene,
} satisfies Record<AuditCategory, (inputs: object, options: { locale: BotLocale }) => string>;

/** Budget de points par catégorie (sert au sous-score). */
const CATEGORY_MAX: Record<AuditCategory, number> = {
  DISCORD: 45,
  PERMISSIONS: 60,
  BOTS: 30,
  WEBHOOKS: 20,
  INVITES: 20,
  MODULES: 55,
  BOT_PERMS: 30,
  HYGIENE: 15,
};

/** Au-delà de ce nombre de membres, les contrôles « deep » sont désactivés. */
const DEEP_MEMBER_LIMIT = 25_000;
/** Un admin sans aucune activité depuis ce délai est considéré comme dormant. */
const DORMANT_ADMIN_DAYS = 90;

const DANGEROUS_PERMISSIONS = [
  { flag: PermissionFlagsBits.Administrator, label: m.y1_audit_perm_administrator, critical: true },
  { flag: PermissionFlagsBits.ManageGuild, label: m.y1_audit_perm_manage_guild, critical: true },
  { flag: PermissionFlagsBits.ManageRoles, label: m.y1_audit_perm_manage_roles, critical: true },
  { flag: PermissionFlagsBits.ManageChannels, label: m.y1_audit_perm_manage_channels, critical: true },
  { flag: PermissionFlagsBits.ManageWebhooks, label: m.y1_audit_perm_manage_webhooks, critical: true },
  { flag: PermissionFlagsBits.ManageGuildExpressions, label: m.y1_audit_perm_manage_expressions, critical: false },
  { flag: PermissionFlagsBits.BanMembers, label: m.y1_audit_perm_ban_members, critical: true },
  { flag: PermissionFlagsBits.KickMembers, label: m.y1_audit_perm_kick_members, critical: true },
  { flag: PermissionFlagsBits.ModerateMembers, label: m.y1_audit_perm_moderate_members, critical: false },
  { flag: PermissionFlagsBits.ManageMessages, label: m.y1_audit_perm_manage_messages, critical: false },
  { flag: PermissionFlagsBits.ManageThreads, label: m.y1_audit_perm_manage_threads, critical: false },
  { flag: PermissionFlagsBits.MentionEveryone, label: m.y1_audit_perm_mention_everyone, critical: false },
  { flag: PermissionFlagsBits.ManageEvents, label: m.y1_audit_perm_manage_events, critical: false },
  { flag: PermissionFlagsBits.MoveMembers, label: m.y1_audit_perm_move_members, critical: false },
] as const;

// ─── Collecteur ─────────────────────────────────────────────────────────────────

class AuditCollector {
  readonly findings: AuditFinding[] = [];
  readonly degraded: string[] = [];

  constructor(readonly locale: BotLocale) {}

  add(finding: AuditFinding): void {
    this.findings.push(finding);
  }

  /** Constat conforme : poids 0, sert à afficher ce qui va bien. */
  ok(id: string, category: AuditCategory, title: string, detail: string): void {
    this.findings.push({ id, category, severity: 'OK', title, detail, weight: 0 });
  }

  skip(label: string): void {
    this.degraded.push(label);
  }
}

function grade(score: number): SecurityAuditResult['grade'] {
  if (score >= 90) return 'A';
  if (score >= 78) return 'B';
  if (score >= 64) return 'C';
  if (score >= 50) return 'D';
  if (score >= 35) return 'E';
  return 'F';
}

function entityFromRole(role: Role): AuditEntity {
  return { id: role.id, name: role.name, type: 'role' };
}

function listNames(names: string[], max = 6): string {
  const shown = names.slice(0, max).join(', ');
  return names.length > max ? `${shown} … (+${names.length - max})` : shown;
}

// ─── DISCORD : configuration native du serveur ─────────────────────────────────

async function checkDiscordSettings(guild: Guild, c: AuditCollector): Promise<number | null> {
  const { locale } = c;
  // Niveau de vérification
  if (guild.verificationLevel <= GuildVerificationLevel.Low) {
    c.add({
      id: 'discord.verification_level',
      category: 'DISCORD',
      severity: 'CRITICAL',
      title: m.y1_audit_verif_title({}, { locale }),
      detail: m.y1_audit_verif_detail({ level: GuildVerificationLevel[guild.verificationLevel] }, { locale }),
      recommendation: m.y1_audit_verif_reco({}, { locale }),
      weight: 10,
      fix: { action: 'discord_setting', label: m.y1_audit_verif_fix({}, { locale }), payload: { setting: 'verificationLevel', value: GuildVerificationLevel.Medium } },
    });
  } else {
    c.ok('discord.verification_level', 'DISCORD', m.y1_audit_verif_ok_title({}, { locale }), m.y1_audit_verif_ok_detail({ level: GuildVerificationLevel[guild.verificationLevel] }, { locale }));
  }

  // 2FA modération
  if (guild.mfaLevel === GuildMFALevel.None) {
    c.add({
      id: 'discord.mfa',
      category: 'DISCORD',
      severity: 'CRITICAL',
      title: m.y1_audit_mfa_title({}, { locale }),
      detail: m.y1_audit_mfa_detail({}, { locale }),
      recommendation: m.y1_audit_mfa_reco({}, { locale }),
      weight: 10,
    });
  } else {
    c.ok('discord.mfa', 'DISCORD', m.y1_audit_mfa_ok_title({}, { locale }), m.y1_audit_mfa_ok_detail({}, { locale }));
  }

  // Filtre de contenu explicite
  if (guild.explicitContentFilter !== GuildExplicitContentFilter.AllMembers) {
    c.add({
      id: 'discord.explicit_filter',
      category: 'DISCORD',
      severity: 'WARNING',
      title: m.y1_audit_explicit_title({}, { locale }),
      detail: m.y1_audit_explicit_detail({ setting: GuildExplicitContentFilter[guild.explicitContentFilter] }, { locale }),
      recommendation: m.y1_audit_explicit_reco({}, { locale }),
      weight: 4,
      fix: { action: 'discord_setting', label: m.y1_audit_explicit_fix({}, { locale }), payload: { setting: 'explicitContentFilter', value: GuildExplicitContentFilter.AllMembers } },
    });
  } else {
    c.ok('discord.explicit_filter', 'DISCORD', m.y1_audit_explicit_ok_title({}, { locale }), m.y1_audit_explicit_ok_detail({}, { locale }));
  }

  // Notifications par défaut : ALL_MESSAGES amplifie tout spam
  if (guild.defaultMessageNotifications === GuildDefaultMessageNotifications.AllMessages) {
    c.add({
      id: 'discord.default_notifications',
      category: 'DISCORD',
      severity: 'INFO',
      title: m.y1_audit_notif_title({}, { locale }),
      detail: m.y1_audit_notif_detail({}, { locale }),
      recommendation: m.y1_audit_notif_reco({}, { locale }),
      weight: 2,
      fix: { action: 'discord_setting', label: m.y1_audit_notif_fix({}, { locale }), payload: { setting: 'defaultMessageNotifications', value: GuildDefaultMessageNotifications.OnlyMentions } },
    });
  }

  // Widget : expose membres en ligne + invitation instantanée
  if (guild.widgetEnabled) {
    c.add({
      id: 'discord.widget',
      category: 'DISCORD',
      severity: 'INFO',
      title: m.y1_audit_widget_title({}, { locale }),
      detail: m.y1_audit_widget_detail({}, { locale }),
      recommendation: m.y1_audit_widget_reco({}, { locale }),
      weight: 3,
      fix: { action: 'disable_widget', label: m.y1_audit_widget_fix({}, { locale }) },
    });
  }

  // Vanity URL : cible classique de détournement
  if (guild.vanityURLCode) {
    c.add({
      id: 'discord.vanity_url',
      category: 'DISCORD',
      severity: 'INFO',
      title: m.y1_audit_vanity_title({}, { locale }),
      detail: m.y1_audit_vanity_detail({ code: guild.vanityURLCode }, { locale }),
      recommendation: m.y1_audit_vanity_reco({}, { locale }),
      weight: 1,
    });
  }

  // Écran d'accueil / règles
  if (guild.features.includes('COMMUNITY') && !guild.rulesChannelId) {
    c.add({
      id: 'discord.rules_channel',
      category: 'DISCORD',
      severity: 'INFO',
      title: m.y1_audit_rules_title({}, { locale }),
      detail: m.y1_audit_rules_detail({}, { locale }),
      recommendation: m.y1_audit_rules_reco({}, { locale }),
      weight: 2,
    });
  }

  // AutoMod natif de Discord
  let nativeRuleCount: number | null = null;
  try {
    const rules = await guild.autoModerationRules.fetch();
    nativeRuleCount = rules.size;
    const enabled = rules.filter((r) => r.enabled);

    if (enabled.size === 0) {
      c.add({
        id: 'discord.automod_rules',
        category: 'DISCORD',
        severity: 'WARNING',
        title: m.y1_audit_automod_none_title({}, { locale }),
        detail: m.y1_audit_automod_none_detail({}, { locale }),
        recommendation: m.y1_audit_automod_none_reco({}, { locale }),
        weight: 6,
        fix: { action: 'enable_automod_module', label: m.y1_audit_fix_profanity({}, { locale }), payload: { field: 'profanityEnabled' } },
      });
    } else {
      c.ok('discord.automod_rules', 'DISCORD', m.y1_audit_automod_ok_title({}, { locale }), m.y1_audit_automod_ok_detail({ enabled: enabled.size, total: rules.size }, { locale }));
    }

    const hasMentionSpam = enabled.some((r) => r.triggerType === AutoModerationRuleTriggerType.MentionSpam);
    if (!hasMentionSpam) {
      c.add({
        id: 'discord.automod_mention_raid',
        category: 'DISCORD',
        severity: 'WARNING',
        title: m.y1_audit_mention_raid_title({}, { locale }),
        detail: m.y1_audit_mention_raid_detail({}, { locale }),
        recommendation: m.y1_audit_mention_raid_reco({}, { locale }),
        weight: 5,
        fix: { action: 'enable_automod_module', label: m.y1_audit_fix_mentions({}, { locale }), payload: { field: 'mentionsEnabled' } },
      });
    }
  } catch {
    c.skip(m.y1_audit_skip_automod_rules({}, { locale }));
  }

  return nativeRuleCount;
}

// ─── PERMISSIONS : rôles, @everyone, overwrites ────────────────────────────────

function checkPermissions(guild: Guild, c: AuditCollector): { adminRoles: Role[] } {
  const { locale } = c;
  const everyone = guild.roles.everyone;

  // @everyone : permissions dangereuses
  const everyoneDangerous = DANGEROUS_PERMISSIONS.filter((p) => everyone.permissions.has(p.flag));
  if (everyoneDangerous.length > 0) {
    const hasCritical = everyoneDangerous.some((p) => p.critical);
    c.add({
      id: 'permissions.everyone_dangerous',
      category: 'PERMISSIONS',
      severity: hasCritical ? 'CRITICAL' : 'WARNING',
      title: m.y1_audit_everyone_title({}, { locale }),
      detail: m.y1_audit_everyone_detail({ permissions: everyoneDangerous.map((p) => `**${p.label({}, { locale })}**`).join(', ') }, { locale }),
      recommendation: m.y1_audit_everyone_reco({}, { locale }),
      weight: hasCritical ? 18 : 6,
      fix: {
        action: 'strip_everyone_permissions',
        label: m.y1_audit_everyone_fix({}, { locale }),
        payload: { permissions: everyoneDangerous.map((p) => p.label({}, { locale })) },
        risky: true,
      },
    });
  } else {
    c.ok('permissions.everyone_dangerous', 'PERMISSIONS', m.y1_audit_everyone_ok_title({}, { locale }), m.y1_audit_everyone_ok_detail({}, { locale }));
  }

  // Rôles Administrateur
  const adminRoles = [...guild.roles.cache.values()].filter(
    (r) => r.permissions.has(PermissionFlagsBits.Administrator) && !r.managed && r.id !== guild.id
  );
  const adminHolders = new Set(adminRoles.flatMap((r) => [...r.members.keys()]));

  if (adminRoles.length > 3) {
    c.add({
      id: 'permissions.admin_roles',
      category: 'PERMISSIONS',
      severity: 'WARNING',
      title: m.y1_audit_admin_roles_title({}, { locale }),
      detail: m.y1_audit_admin_roles_detail({ count: adminRoles.length, holders: adminHolders.size }, { locale }),
      recommendation: m.y1_audit_admin_roles_reco({}, { locale }),
      weight: 8,
      entities: adminRoles.map(entityFromRole),
    });
  } else {
    c.ok('permissions.admin_roles', 'PERMISSIONS', m.y1_audit_admin_roles_ok_title({}, { locale }), m.y1_audit_admin_roles_ok_detail({ count: adminRoles.length, holders: adminHolders.size }, { locale }));
  }

  // Rôles sensibles mentionnables par tous
  const mentionableDangerous = [...guild.roles.cache.values()].filter(
    (r) => r.mentionable && r.id !== guild.id && DANGEROUS_PERMISSIONS.some((p) => p.critical && r.permissions.has(p.flag))
  );
  if (mentionableDangerous.length > 0) {
    // Le correctif ne propose que les rôles que Kotbo peut réellement modifier :
    // un rôle géré par une intégration ou placé au-dessus du sien ferait échouer
    // le correctif sans rien changer.
    const editable = mentionableDangerous.filter((r) => r.editable);
    const outOfReach = mentionableDangerous.filter((r) => !r.editable);
    const reachNote = outOfReach.length > 0
      ? m.y1_audit_reach_note({ names: listNames(outOfReach.map((r) => r.name)) }, { locale })
      : '';
    c.add({
      id: 'permissions.mentionable_privileged',
      category: 'PERMISSIONS',
      severity: 'WARNING',
      title: m.y1_audit_mentionable_title({}, { locale }),
      detail: m.y1_audit_mentionable_detail({ names: listNames(mentionableDangerous.map((r) => r.name)), note: reachNote }, { locale }),
      recommendation: m.y1_audit_mentionable_reco({}, { locale }),
      weight: 4,
      entities: mentionableDangerous.map(entityFromRole),
      fix: editable.length > 0
        ? { action: 'unmention_roles', label: m.y1_audit_mentionable_fix({}, { locale }), payload: { roleIds: editable.map((r) => r.id) } }
        : undefined,
    });
  }

  // Rôles privilégiés sans aucun détenteur : surface d'attaque dormante
  const orphanPrivileged = [...guild.roles.cache.values()].filter(
    (r) =>
      !r.managed &&
      r.id !== guild.id &&
      r.members.size === 0 &&
      DANGEROUS_PERMISSIONS.some((p) => p.critical && r.permissions.has(p.flag))
  );
  if (orphanPrivileged.length > 0) {
    c.add({
      id: 'permissions.orphan_privileged_roles',
      category: 'PERMISSIONS',
      severity: 'INFO',
      title: m.y1_audit_orphan_title({}, { locale }),
      detail: m.y1_audit_orphan_detail({ names: listNames(orphanPrivileged.map((r) => r.name)) }, { locale }),
      recommendation: m.y1_audit_orphan_reco({}, { locale }),
      weight: 3,
      entities: orphanPrivileged.map(entityFromRole),
    });
  }

  // Overwrites de salon accordant des permissions dangereuses à @everyone
  const leakyChannels: AuditEntity[] = [];
  for (const channel of guild.channels.cache.values()) {
    // Les fils héritent des permissions de leur salon parent : pas d'overwrites propres.
    if (!('permissionOverwrites' in channel)) continue;
    const overwrite = channel.permissionOverwrites.cache.get(guild.id);
    if (!overwrite) continue;
    const granted = DANGEROUS_PERMISSIONS.filter((p) => p.critical && overwrite.allow.has(p.flag));
    if (granted.length > 0) {
      leakyChannels.push({
        id: channel.id,
        name: channel.name,
        type: 'channel',
        detail: granted.map((p) => p.label({}, { locale })).join(', '),
      });
    }
  }
  if (leakyChannels.length > 0) {
    c.add({
      id: 'permissions.channel_overwrites',
      category: 'PERMISSIONS',
      severity: 'CRITICAL',
      title: m.y1_audit_overwrites_title({}, { locale }),
      detail: m.y1_audit_overwrites_detail({ count: leakyChannels.length, names: listNames(leakyChannels.map((e) => `#${e.name} (${e.detail})`), 4) }, { locale }),
      recommendation: m.y1_audit_overwrites_reco({}, { locale }),
      weight: 12,
      entities: leakyChannels,
    });
  } else {
    c.ok('permissions.channel_overwrites', 'PERMISSIONS', m.y1_audit_overwrites_ok_title({}, { locale }), m.y1_audit_overwrites_ok_detail({}, { locale }));
  }

  // Hiérarchie du bot
  const me = guild.members.me;
  if (me) {
    const botPosition = me.roles.highest.position;
    const rolesAbove = [...guild.roles.cache.values()].filter((r) => r.position > botPosition && r.id !== guild.id && !r.managed);
    const membersUnreachable = new Set(rolesAbove.flatMap((r) => [...r.members.keys()])).size;
    if (rolesAbove.length > 5) {
      c.add({
        id: 'permissions.bot_hierarchy',
        category: 'PERMISSIONS',
        severity: membersUnreachable > 0 ? 'WARNING' : 'INFO',
        title: m.y1_audit_hierarchy_title({}, { locale }),
        detail: m.y1_audit_hierarchy_detail({ count: rolesAbove.length, members: membersUnreachable }, { locale }),
        recommendation: m.y1_audit_hierarchy_reco({}, { locale }),
        weight: membersUnreachable > 0 ? 6 : 2,
        entities: rolesAbove.slice(0, 10).map(entityFromRole),
      });
    } else {
      c.ok('permissions.bot_hierarchy', 'PERMISSIONS', m.y1_audit_hierarchy_ok_title({}, { locale }), m.y1_audit_hierarchy_ok_detail({}, { locale }));
    }
  }

  return { adminRoles };
}

// ─── PERMISSIONS (deep) : membres admin ────────────────────────────────────────

async function checkAdminMembers(
  guild: Guild,
  members: Map<string, GuildMember>,
  c: AuditCollector
): Promise<number> {
  const { locale } = c;
  const admins = [...members.values()].filter((member) => !member.user.bot && member.permissions.has(PermissionFlagsBits.Administrator));
  if (admins.length === 0) return 0;

  // Admins hors staff déclaré dans Kotbo
  const guildConfig = (await getCachedGuild(guild.id)) as
    | { moderatorRoleId?: string | null; baseStaffRoleId?: string | null; testStaffRoleId?: string | null }
    | null;
  const staffRoleIds = [guildConfig?.moderatorRoleId, guildConfig?.baseStaffRoleId, guildConfig?.testStaffRoleId].filter(
    (id): id is string => Boolean(id)
  );

  if (staffRoleIds.length > 0) {
    const unknownAdmins = admins.filter(
      (member) => member.id !== guild.ownerId && !staffRoleIds.some((roleId) => member.roles.cache.has(roleId))
    );
    if (unknownAdmins.length > 0) {
      c.add({
        id: 'permissions.admins_outside_staff',
        category: 'PERMISSIONS',
        severity: 'WARNING',
        title: m.y1_audit_outside_staff_title({}, { locale }),
        detail: m.y1_audit_outside_staff_detail({ count: unknownAdmins.length, names: listNames(unknownAdmins.map((member) => member.user.username), 5) }, { locale }),
        recommendation: m.y1_audit_outside_staff_reco({}, { locale }),
        weight: 6,
        entities: unknownAdmins.slice(0, 10).map((member) => ({ id: member.id, name: member.user.username, type: 'member' as const })),
      });
    }
  }

  // Admins dormants : compte privilégié inutilisé = compte à voler
  try {
    const cutoff = new Date(Date.now() - DORMANT_ADMIN_DAYS * 24 * 60 * 60 * 1000);
    const profiles = await prisma.memberProfile.findMany({
      where: { guildId: guild.id, userId: { in: admins.map((member) => member.id) } },
      select: { userId: true, lastMessageAt: true, lastSeenAt: true },
    });
    const profileByUser = new Map(profiles.map((p) => [p.userId, p]));
    const dormant = admins.filter((member) => {
      if (member.id === guild.ownerId) return false;
      const p = profileByUser.get(member.id);
      if (!p) return false;
      const last = p.lastMessageAt ?? p.lastSeenAt;
      return last != null && last < cutoff;
    });

    if (dormant.length > 0) {
      c.add({
        id: 'permissions.dormant_admins',
        category: 'PERMISSIONS',
        severity: 'WARNING',
        title: m.y1_audit_dormant_title({}, { locale }),
        detail: m.y1_audit_dormant_detail({ count: dormant.length, days: DORMANT_ADMIN_DAYS, names: listNames(dormant.map((member) => member.user.username), 5) }, { locale }),
        recommendation: m.y1_audit_dormant_reco({}, { locale }),
        weight: 6,
        entities: dormant.slice(0, 10).map((member) => ({ id: member.id, name: member.user.username, type: 'member' as const })),
      });
    } else {
      c.ok('permissions.dormant_admins', 'PERMISSIONS', m.y1_audit_dormant_ok_title({}, { locale }), m.y1_audit_dormant_ok_detail({}, { locale }));
    }
  } catch (err) {
    logger.debug('SecurityAudit', `Contrôle des admins dormants impossible: ${String(err)}`);
    c.skip(m.y1_audit_skip_dormant({}, { locale }));
  }

  return admins.length;
}

// ─── BOTS ───────────────────────────────────────────────────────────────────────

function checkBots(guild: Guild, members: Map<string, GuildMember> | null, c: AuditCollector, antiBotEnabled: boolean): number {
  const { locale } = c;
  const bots = members
    ? [...members.values()].filter((member) => member.user.bot)
    : [...guild.members.cache.values()].filter((member) => member.user.bot);

  const adminBots = bots.filter((b) => b.id !== guild.members.me?.id && b.permissions.has(PermissionFlagsBits.Administrator));
  if (adminBots.length > 0) {
    c.add({
      id: 'bots.admin_bots',
      category: 'BOTS',
      severity: 'CRITICAL',
      title: m.y1_audit_admin_bots_title({}, { locale }),
      detail: m.y1_audit_admin_bots_detail({ count: adminBots.length, names: listNames(adminBots.map((b) => b.user.username), 5) }, { locale }),
      recommendation: m.y1_audit_admin_bots_reco({}, { locale }),
      weight: 12,
      entities: adminBots.map((b) => ({ id: b.id, name: b.user.username, type: 'bot' as const })),
    });
  } else {
    c.ok('bots.admin_bots', 'BOTS', m.y1_audit_admin_bots_ok_title({}, { locale }), m.y1_audit_admin_bots_ok_detail({}, { locale }));
  }

  const dangerousBots = bots.filter(
    (b) =>
      b.id !== guild.members.me?.id &&
      !b.permissions.has(PermissionFlagsBits.Administrator) &&
      (b.permissions.has(PermissionFlagsBits.ManageGuild) ||
        b.permissions.has(PermissionFlagsBits.ManageWebhooks) ||
        b.permissions.has(PermissionFlagsBits.ManageRoles))
  );
  if (dangerousBots.length > 0) {
    c.add({
      id: 'bots.privileged_bots',
      category: 'BOTS',
      severity: 'WARNING',
      title: m.y1_audit_privileged_bots_title({}, { locale }),
      detail: m.y1_audit_privileged_bots_detail({ count: dangerousBots.length, names: listNames(dangerousBots.map((b) => b.user.username), 5) }, { locale }),
      recommendation: m.y1_audit_privileged_bots_reco({}, { locale }),
      weight: 5,
      entities: dangerousBots.map((b) => ({ id: b.id, name: b.user.username, type: 'bot' as const })),
    });
  }

  if (bots.length > 15) {
    c.add({
      id: 'bots.count',
      category: 'BOTS',
      severity: 'INFO',
      title: m.y1_audit_bot_count_title({}, { locale }),
      detail: m.y1_audit_bot_count_detail({ count: bots.length }, { locale }),
      recommendation: m.y1_audit_bot_count_reco({}, { locale }),
      weight: 3,
    });
  }

  if (!antiBotEnabled) {
    c.add({
      id: 'bots.antibot_disabled',
      category: 'BOTS',
      severity: 'WARNING',
      title: m.y1_audit_antibot_title({}, { locale }),
      detail: m.y1_audit_antibot_detail({}, { locale }),
      recommendation: m.y1_audit_antibot_reco({}, { locale }),
      weight: 6,
      fix: { action: 'enable_automod_module', label: m.y1_audit_antibot_fix({}, { locale }), payload: { field: 'antiBotEnabled' } },
    });
  } else {
    c.ok('bots.antibot_disabled', 'BOTS', m.y1_audit_antibot_ok_title({}, { locale }), m.y1_audit_antibot_ok_detail({}, { locale }));
  }

  return bots.length;
}

// ─── WEBHOOKS ───────────────────────────────────────────────────────────────────

async function checkWebhooks(guild: Guild, c: AuditCollector, inviteGuardEnabled: boolean): Promise<number | null> {
  const { locale } = c;
  try {
    const webhooks = await guild.fetchWebhooks();
    const count = webhooks.size;

    if (count === 0) {
      c.ok('webhooks.count', 'WEBHOOKS', m.y1_audit_cat_webhooks({}, { locale }), m.y1_audit_webhooks_none({}, { locale }));
      return 0;
    }

    // Un webhook contourne intégralement l'AutoMod : il poste sans passer par un compte.
    if (count > 10) {
      c.add({
        id: 'webhooks.count',
        category: 'WEBHOOKS',
        severity: 'WARNING',
        title: m.y1_audit_webhooks_many_title({}, { locale }),
        detail: m.y1_audit_webhooks_many_detail({ count }, { locale }),
        recommendation: m.y1_audit_webhooks_many_reco({}, { locale }),
        weight: 6,
      });
    } else {
      c.ok('webhooks.count', 'WEBHOOKS', m.y1_audit_cat_webhooks({}, { locale }), m.y1_audit_webhooks_count({ count }, { locale }));
    }

    // Webhooks dans des salons visibles de @everyone
    const publicWebhooks = webhooks.filter((w) => {
      const channel = w.channelId ? guild.channels.cache.get(w.channelId) : null;
      if (!channel || channel.type !== ChannelType.GuildText) return false;
      return channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel) ?? false;
    });
    if (publicWebhooks.size > 0) {
      c.add({
        id: 'webhooks.public_channels',
        category: 'WEBHOOKS',
        severity: 'INFO',
        title: m.y1_audit_webhooks_public_title({}, { locale }),
        detail: m.y1_audit_webhooks_public_detail({ count: publicWebhooks.size }, { locale }),
        recommendation: m.y1_audit_webhooks_public_reco({}, { locale }),
        weight: 3,
        entities: publicWebhooks.map((w) => ({ id: w.id, name: w.name, type: 'webhook' as const })),
      });
    }

    if (!inviteGuardEnabled) {
      c.add({
        id: 'webhooks.no_guard',
        category: 'WEBHOOKS',
        severity: 'INFO',
        title: m.y1_audit_webhooks_guard_title({}, { locale }),
        detail: m.y1_audit_webhooks_guard_detail({}, { locale }),
        recommendation: m.y1_audit_webhooks_guard_reco({}, { locale }),
        weight: 3,
        fix: { action: 'enable_raid_module', label: m.y1_audit_fix_invite_guard({}, { locale }), payload: { field: 'inviteGuardEnabled' } },
      });
    }

    return count;
  } catch {
    c.skip(m.y1_audit_skip_webhooks({}, { locale }));
    return null;
  }
}

// ─── INVITES ────────────────────────────────────────────────────────────────────

async function checkInvites(guild: Guild, c: AuditCollector, config: { inviteGuardEnabled?: boolean; inviteRequireUnitary?: boolean } | null): Promise<number | null> {
  const { locale } = c;
  try {
    const invites = await guild.invites.fetch();
    const count = invites.size;

    const permanent = invites.filter((i) => i.maxAge === 0);
    const unlimited = invites.filter((i) => i.maxUses === 0);

    if (permanent.size > 0) {
      c.add({
        id: 'invites.permanent',
        category: 'INVITES',
        severity: 'WARNING',
        title: m.y1_audit_invites_permanent_title({}, { locale }),
        detail: m.y1_audit_invites_permanent_detail({ count: permanent.size }, { locale }),
        recommendation: m.y1_audit_invites_permanent_reco({}, { locale }),
        weight: 7,
        entities: permanent.first(10).map((i) => ({ id: i.code, name: i.code, type: 'invite' as const, detail: i.inviter?.username })),
      });
    } else {
      c.ok('invites.permanent', 'INVITES', m.y1_audit_invites_ok_title({}, { locale }), m.y1_audit_invites_ok_detail({}, { locale }));
    }

    if (unlimited.size > 3) {
      c.add({
        id: 'invites.unlimited_uses',
        category: 'INVITES',
        severity: 'INFO',
        title: m.y1_audit_invites_unlimited_title({}, { locale }),
        detail: m.y1_audit_invites_unlimited_detail({ count: unlimited.size }, { locale }),
        // Constat purement informatif : pas de poids, pas de correctif.
        // Exiger des invitations unitaires casse le partage ordinaire d'un lien
        // entre membres - le cout pour les utilisateurs depasse le gain de
        // tracabilite, donc on signale sans recommander ni proposer
        // d'activation en un clic.
        weight: 0,
      });
    }

    if (count > 50) {
      c.add({
        id: 'invites.count',
        category: 'INVITES',
        severity: 'INFO',
        title: m.y1_audit_invites_many_title({}, { locale }),
        detail: m.y1_audit_invites_many_detail({ count }, { locale }),
        recommendation: m.y1_audit_invites_many_reco({}, { locale }),
        weight: 2,
      });
    }

    if (!config?.inviteGuardEnabled) {
      c.add({
        id: 'invites.guard_disabled',
        category: 'INVITES',
        severity: 'WARNING',
        title: m.y1_audit_guard_off_title({}, { locale }),
        detail: m.y1_audit_guard_off_detail({}, { locale }),
        recommendation: m.y1_audit_guard_off_reco({}, { locale }),
        weight: 7,
        fix: { action: 'enable_raid_module', label: m.y1_audit_fix_invite_guard({}, { locale }), payload: { field: 'inviteGuardEnabled' } },
      });
    } else {
      c.ok('invites.guard_disabled', 'INVITES', m.y1_audit_guard_ok_title({}, { locale }), m.y1_audit_guard_ok_detail({}, { locale }));
    }

    return count;
  } catch {
    c.skip(m.y1_audit_skip_invites({}, { locale }));
    return null;
  }
}

// ─── MODULES KOTBO ──────────────────────────────────────────────────────────────

type ModuleCheck = {
  id: string;
  enabled: boolean;
  severity: Exclude<AuditSeverity, 'OK'>;
  title: string;
  detail: string;
  recommendation: string;
  weight: number;
  fix?: AuditFix;
  okDetail: string;
};

async function checkKotboModules(guild: Guild, c: AuditCollector): Promise<void> {
  const { locale } = c;
  const [guildConfig, protection, autoMod] = await Promise.all([
    getCachedGuild(guild.id) as Promise<Record<string, unknown> | null>,
    getRaidProtectionConfig(guild.id),
    prisma.autoModConfig.findUnique({ where: { guildId: guild.id } }).catch(() => null),
  ]);

  const raidFix = (field: string, label: string): AuditFix => ({ action: 'enable_raid_module', label, payload: { field } });
  const autoModFix = (field: string, label: string): AuditFix => ({ action: 'enable_automod_module', label, payload: { field } });
  const guildFix = (field: string, label: string): AuditFix => ({ action: 'enable_guild_module', label, payload: { field } });

  const checks: ModuleCheck[] = [
    {
      id: 'modules.antiraid',
      enabled: Boolean(protection?.antiRaidEnabled),
      severity: 'CRITICAL',
      title: m.y1_audit_antiraid_title({}, { locale }),
      detail: m.y1_audit_antiraid_detail({}, { locale }),
      recommendation: m.y1_audit_antiraid_reco({}, { locale }),
      weight: 10,
      fix: raidFix('antiRaidEnabled', m.y1_audit_antiraid_fix({}, { locale })),
      okDetail: m.y1_audit_antiraid_ok({ joins: protection?.antiRaidJoinThreshold ?? '?', seconds: protection?.antiRaidJoinWindowSec ?? '?' }, { locale }),
    },
    {
      id: 'modules.captcha',
      enabled: Boolean(protection?.captchaEnabled),
      severity: 'WARNING',
      title: m.y1_audit_captcha_title({}, { locale }),
      detail: m.y1_audit_captcha_detail({}, { locale }),
      recommendation: m.y1_audit_captcha_reco({}, { locale }),
      weight: 6,
      fix: raidFix('captchaEnabled', m.y1_audit_captcha_fix({}, { locale })),
      okDetail: m.y1_audit_captcha_ok({ mode: protection?.captchaMode ?? 'IMAGE' }, { locale }),
    },
    {
      id: 'modules.scam_filter',
      enabled: Boolean(protection?.scamFilterEnabled),
      severity: 'WARNING',
      title: m.y1_audit_scam_title({}, { locale }),
      detail: m.y1_audit_scam_detail({}, { locale }),
      recommendation: m.y1_audit_scam_reco({}, { locale }),
      weight: 7,
      fix: raidFix('scamFilterEnabled', m.y1_audit_scam_fix({}, { locale })),
      okDetail: m.y1_audit_scam_ok({ action: protection?.scamFilterAction ?? '-' }, { locale }),
    },
    {
      id: 'modules.scam_images',
      // Kotbo Vision est actif par défaut : un serveur sans configuration est protégé.
      enabled: protection ? protection.visionEnabled : true,
      severity: 'WARNING',
      title: m.y1_audit_vision_title({}, { locale }),
      detail: m.y1_audit_vision_detail({}, { locale }),
      recommendation: m.y1_audit_vision_reco({}, { locale }),
      weight: 5,
      fix: raidFix('visionEnabled', m.y1_audit_vision_fix({}, { locale })),
      okDetail: m.y1_audit_vision_ok({}, { locale }),
    },
    {
      id: 'modules.scam_qr',
      enabled: Boolean(protection?.scamQrFilterEnabled),
      severity: 'WARNING',
      title: m.y1_audit_qr_title({}, { locale }),
      detail:
        m.y1_audit_qr_detail({}, { locale }),
      recommendation: m.y1_audit_qr_reco({}, { locale }),
      weight: 5,
      fix: raidFix('scamQrFilterEnabled', m.y1_audit_qr_fix({}, { locale })),
      okDetail: m.y1_audit_qr_ok({}, { locale }),
    },
    {
      id: 'modules.honeypot',
      enabled: Boolean(guildConfig?.honeypotEnabled),
      severity: 'WARNING',
      title: m.y1_audit_honeypot_title({}, { locale }),
      detail: m.y1_audit_honeypot_detail({}, { locale }),
      recommendation: m.y1_audit_honeypot_reco({}, { locale }),
      weight: 5,
      fix: guildFix('honeypotEnabled', m.y1_audit_honeypot_fix({}, { locale })),
      okDetail: m.y1_audit_honeypot_ok({}, { locale }),
    },
    {
      id: 'modules.admin_lock',
      enabled: Boolean(autoMod?.adminLockEnabled),
      severity: 'CRITICAL',
      title: m.y1_audit_admin_lock_title({}, { locale }),
      detail: m.y1_audit_admin_lock_detail({}, { locale }),
      recommendation: m.y1_audit_admin_lock_reco({}, { locale }),
      weight: 9,
      fix: autoModFix('adminLockEnabled', m.y1_audit_admin_lock_fix({}, { locale })),
      okDetail: m.y1_audit_admin_lock_ok({}, { locale }),
    },
    {
      id: 'modules.burst_suspend',
      enabled: Boolean(autoMod?.burstSuspendEnabled),
      severity: 'WARNING',
      title: m.y1_audit_burst_title({}, { locale }),
      detail: m.y1_audit_burst_detail({}, { locale }),
      recommendation: m.y1_audit_burst_reco({}, { locale }),
      weight: 7,
      fix: autoModFix('burstSuspendEnabled', m.y1_audit_burst_fix({}, { locale })),
      okDetail: m.y1_audit_burst_ok({ actions: autoMod?.burstSuspendFastLimit ?? '?', seconds: autoMod?.burstSuspendFastWindowSec ?? '?' }, { locale }),
    },
    {
      id: 'modules.automod_spam',
      enabled: Boolean(autoMod?.spamEnabled),
      severity: 'WARNING',
      title: m.y1_audit_spam_title({}, { locale }),
      detail: m.y1_audit_spam_detail({}, { locale }),
      recommendation: m.y1_audit_spam_reco({}, { locale }),
      weight: 6,
      fix: autoModFix('spamEnabled', m.y1_audit_spam_fix({}, { locale })),
      okDetail: m.y1_audit_spam_ok({ limit: autoMod?.spamLimit ?? '?', seconds: autoMod?.spamIntervalSeconds ?? '?' }, { locale }),
    },
    {
      id: 'modules.automod_mentions',
      enabled: Boolean(autoMod?.mentionsEnabled),
      severity: 'WARNING',
      title: m.y1_audit_mentions_title({}, { locale }),
      detail: m.y1_audit_mentions_detail({}, { locale }),
      recommendation: m.y1_audit_mentions_reco({}, { locale }),
      weight: 4,
      fix: autoModFix('mentionsEnabled', m.y1_audit_fix_mentions({}, { locale })),
      okDetail: m.y1_audit_mentions_ok({ limit: autoMod?.mentionsLimit ?? '?' }, { locale }),
    },
    {
      id: 'modules.automod_invites',
      enabled: Boolean(autoMod?.inviteFilterEnabled || autoMod?.linksEnabled),
      severity: 'INFO',
      title: m.y1_audit_invfilter_title({}, { locale }),
      detail: m.y1_audit_invfilter_detail({}, { locale }),
      recommendation: m.y1_audit_invfilter_reco({}, { locale }),
      weight: 3,
      fix: autoModFix('inviteFilterEnabled', m.y1_audit_invfilter_fix({}, { locale })),
      okDetail: m.y1_audit_invfilter_ok({}, { locale }),
    },
    {
      id: 'modules.profanity',
      enabled: Boolean(autoMod?.profanityEnabled || autoMod?.customWordsEnabled),
      severity: 'INFO',
      title: m.y1_audit_words_title({}, { locale }),
      detail: m.y1_audit_words_detail({}, { locale }),
      recommendation: m.y1_audit_words_reco({}, { locale }),
      weight: 3,
      fix: autoModFix('profanityEnabled', m.y1_audit_fix_profanity({}, { locale })),
      okDetail: m.y1_audit_words_ok({}, { locale }),
    },
    {
      id: 'modules.nickname',
      enabled: Boolean(guildConfig?.autoNicknameModerationEnabled),
      severity: 'INFO',
      title: m.y1_audit_nick_title({}, { locale }),
      detail: m.y1_audit_nick_detail({}, { locale }),
      recommendation: m.y1_audit_nick_reco({}, { locale }),
      weight: 2,
      fix: guildFix('autoNicknameModerationEnabled', m.y1_audit_nick_fix({}, { locale })),
      okDetail: m.y1_audit_nick_ok({}, { locale }),
    },
    {
      id: 'modules.reports',
      enabled: Boolean(protection?.reportsEnabled),
      severity: 'INFO',
      title: m.y1_audit_reports_title({}, { locale }),
      detail: m.y1_audit_reports_detail({}, { locale }),
      recommendation: m.y1_audit_reports_reco({}, { locale }),
      weight: 3,
      fix: raidFix('reportsEnabled', m.y1_audit_reports_fix({}, { locale })),
      okDetail: m.y1_audit_reports_ok({}, { locale }),
    },
  ];

  for (const check of checks) {
    if (check.enabled) {
      c.ok(check.id, 'MODULES', check.title.replace(/ (désactivée?|disabled)$/, '').replace(/^Aucun/, 'Filtre').replace(/^No w/, 'W'), check.okDetail);
    } else {
      c.add({
        id: check.id,
        category: 'MODULES',
        severity: check.severity,
        title: check.title,
        detail: check.detail,
        recommendation: check.recommendation,
        weight: check.weight,
        fix: check.fix,
      });
    }
  }

  // Salon de logs : sans lui, tout le reste est aveugle
  const logChannelId = guildConfig?.logChannelId as string | undefined;
  if (!logChannelId) {
    c.add({
      id: 'modules.log_channel',
      category: 'MODULES',
      severity: 'CRITICAL',
      title: m.y1_audit_logs_none_title({}, { locale }),
      detail: m.y1_audit_logs_none_detail({}, { locale }),
      recommendation: m.y1_audit_logs_none_reco({}, { locale }),
      weight: 8,
    });
  } else {
    const channel = guild.channels.cache.get(logChannelId);
    if (!channel) {
      c.add({
        id: 'modules.log_channel',
        category: 'MODULES',
        severity: 'CRITICAL',
        title: m.y1_audit_logs_missing_title({}, { locale }),
        detail: m.y1_audit_logs_missing_detail({ channelId: logChannelId }, { locale }),
        recommendation: m.y1_audit_logs_missing_reco({}, { locale }),
        weight: 8,
      });
    } else {
      const me = guild.members.me;
      const perms = me ? channel.permissionsFor(me) : null;
      if (perms && !perms.has(PermissionFlagsBits.SendMessages)) {
        c.add({
          id: 'modules.log_channel',
          category: 'MODULES',
          severity: 'CRITICAL',
          title: m.y1_audit_logs_perm_title({}, { locale }),
          detail: m.y1_audit_logs_perm_detail({ channelId: logChannelId }, { locale }),
          recommendation: m.y1_audit_logs_perm_reco({}, { locale }),
          weight: 8,
          entities: [{ id: channel.id, name: channel.name, type: 'channel' }],
        });
      } else {
        c.ok('modules.log_channel', 'MODULES', m.y1_audit_logs_ok_title({}, { locale }), m.y1_audit_logs_ok_detail({ channel: channel.name }, { locale }));
      }
    }
  }

  // Salon d'alerte anti-raid distinct
  if (protection?.antiRaidEnabled && !protection.antiRaidAlertChannelId) {
    c.add({
      id: 'modules.raid_alert_channel',
      category: 'MODULES',
      severity: 'WARNING',
      title: m.y1_audit_raid_alert_title({}, { locale }),
      detail: m.y1_audit_raid_alert_detail({}, { locale }),
      recommendation: m.y1_audit_raid_alert_reco({}, { locale }),
      weight: 5,
    });
  }
}

// ─── BOT_PERMS : le bot peut-il faire ce qu'on lui demande ? ───────────────────

async function checkBotCapabilities(guild: Guild, c: AuditCollector): Promise<void> {
  const { locale } = c;
  const me = guild.members.me;
  if (!me) {
    c.skip(m.y1_audit_skip_bot_perms({}, { locale }));
    return;
  }

  const [guildConfig, protection, autoMod] = await Promise.all([
    getCachedGuild(guild.id) as Promise<Record<string, unknown> | null>,
    getRaidProtectionConfig(guild.id),
    prisma.autoModConfig.findUnique({ where: { guildId: guild.id } }).catch(() => null),
  ]);

  // Chaque entrée : permission requise, module qui en dépend, gravité si absente.
  const requirements: { perm: bigint; label: typeof m.y1_audit_perm_manage_guild; needed: boolean; reason: string; weight: number }[] = [
    {
      perm: PermissionFlagsBits.ManageGuild,
      label: m.y1_audit_perm_manage_guild,
      needed: Boolean(autoMod?.discordAutoModEnabled),
      reason: m.y1_audit_why_automod({}, { locale }),
      weight: 8,
    },
    {
      perm: PermissionFlagsBits.ModerateMembers,
      label: m.y1_audit_perm_moderate_members,
      needed:
        autoMod?.spamAction === 'TIMEOUT' ||
        protection?.scamFilterAction === 'DELETE_AND_TIMEOUT' ||
        Boolean(guildConfig?.honeypotEnabled),
      reason: m.y1_audit_why_timeout({}, { locale }),
      weight: 7,
    },
    {
      perm: PermissionFlagsBits.ManageMessages,
      label: m.y1_audit_perm_manage_messages,
      needed: Boolean(autoMod?.spamEnabled || protection?.scamFilterEnabled || guildConfig?.honeypotEnabled),
      reason: m.y1_audit_why_messages({}, { locale }),
      weight: 7,
    },
    {
      perm: PermissionFlagsBits.ManageRoles,
      label: m.y1_audit_perm_manage_roles,
      needed: Boolean(protection?.captchaEnabled || protection?.tagRoleEnabled),
      reason: m.y1_audit_why_roles({}, { locale }),
      weight: 6,
    },
    {
      perm: PermissionFlagsBits.KickMembers,
      label: m.y1_audit_perm_kick_members,
      needed: Boolean(protection?.captchaEnabled || protection?.joinLockKick || protection?.antiRaidAction === 'KICK'),
      reason: m.y1_audit_why_kick({}, { locale }),
      weight: 6,
    },
    {
      perm: PermissionFlagsBits.BanMembers,
      label: m.y1_audit_perm_ban_members,
      needed: true,
      reason: m.y1_audit_why_ban({}, { locale }),
      weight: 5,
    },
    {
      perm: PermissionFlagsBits.ManageNicknames,
      label: m.y1_audit_perm_manage_nicknames,
      needed: Boolean(guildConfig?.autoNicknameModerationEnabled),
      reason: m.y1_audit_why_nicknames({}, { locale }),
      weight: 4,
    },
    {
      perm: PermissionFlagsBits.ViewAuditLog,
      label: m.y1_audit_perm_view_audit_log,
      needed: true,
      reason: m.y1_audit_why_audit_log({}, { locale }),
      weight: 5,
    },
    {
      perm: PermissionFlagsBits.ManageWebhooks,
      label: m.y1_audit_perm_manage_webhooks,
      needed: Boolean(protection?.inviteGuardEnabled),
      reason: m.y1_audit_why_webhooks({}, { locale }),
      weight: 3,
    },
  ];

  const missing = requirements.filter((r) => r.needed && !me.permissions.has(r.perm));

  if (missing.length === 0) {
    c.ok('bot_perms.all', 'BOT_PERMS', m.y1_audit_perm_bot({}, { locale }), m.y1_audit_bot_perms_ok({}, { locale }));
    return;
  }

  for (const req of missing) {
    const permission = req.label({}, { locale });
    c.add({
      id: `bot_perms.${req.label({}, { locale: 'fr' }).toLowerCase().replace(/[^a-z]+/g, '_')}`,
      category: 'BOT_PERMS',
      severity: req.weight >= 6 ? 'CRITICAL' : 'WARNING',
      title: m.y1_audit_missing_perm_title({ permission }, { locale }),
      detail: m.y1_audit_missing_perm_detail({ reason: req.reason }, { locale }),
      recommendation: m.y1_audit_missing_perm_reco({ permission }, { locale }),
      weight: req.weight,
    });
  }
}

// ─── HYGIENE ────────────────────────────────────────────────────────────────────

async function checkHygiene(guild: Guild, c: AuditCollector): Promise<void> {
  const { locale } = c;
  // Sanctions sans motif : impossible de justifier une décision en appel
  try {
    const [total, withoutReason] = await Promise.all([
      prisma.sanction.count({ where: { guildId: guild.id } }),
      prisma.sanction.count({ where: { guildId: guild.id, OR: [{ reason: '' }, { reason: { equals: 'Aucune raison fournie' } }] } }),
    ]);
    if (total > 20 && withoutReason / total > 0.25) {
      c.add({
        id: 'hygiene.sanctions_without_reason',
        category: 'HYGIENE',
        severity: 'INFO',
        title: m.y1_audit_reasonless_title({}, { locale }),
        detail: m.y1_audit_reasonless_detail({ percent: Math.round((withoutReason / total) * 100) }, { locale }),
        recommendation: m.y1_audit_reasonless_reco({}, { locale }),
        weight: 3,
      });
    } else if (total > 0) {
      c.ok('hygiene.sanctions_without_reason', 'HYGIENE', m.y1_audit_reasonless_ok_title({}, { locale }), m.y1_audit_reasonless_ok_detail({}, { locale }));
    }
  } catch {
    c.skip(m.y1_audit_skip_reasonless({}, { locale }));
  }

  // Détection de doubles comptes en attente de décision : la boucle
  // d'apprentissage ne progresse pas tant que le staff ne tranche pas.
  try {
    const pending = await prisma.dcDetectionSample.count({ where: { guildId: guild.id, label: null } });
    if (pending > 25) {
      c.add({
        id: 'hygiene.pending_dc_samples',
        category: 'HYGIENE',
        severity: 'INFO',
        title: m.y1_audit_dc_title({}, { locale }),
        detail: m.y1_audit_dc_detail({ count: pending }, { locale }),
        recommendation: m.y1_audit_dc_reco({}, { locale }),
        weight: 3,
        link: { href: '/security/accounts/detections', label: m.y1_audit_dc_link({}, { locale }) },
      });
    }
  } catch {
    /* module optionnel */
  }

  // Signalements en souffrance
  try {
    const pendingReports = await prisma.memberReport.count({ where: { guildId: guild.id, status: 'PENDING' } });
    if (pendingReports > 10) {
      c.add({
        id: 'hygiene.pending_reports',
        category: 'HYGIENE',
        severity: 'WARNING',
        title: m.y1_audit_pending_reports_title({}, { locale }),
        detail: m.y1_audit_pending_reports_detail({ count: pendingReports }, { locale }),
        recommendation: m.y1_audit_pending_reports_reco({}, { locale }),
        weight: 4,
      });
    }
  } catch {
    /* module optionnel */
  }

  // Rôles non gérés en excès : complexité = erreurs de permission
  const roleCount = guild.roles.cache.size;
  if (roleCount > 150) {
    c.add({
      id: 'hygiene.role_count',
      category: 'HYGIENE',
      severity: 'INFO',
      title: m.y1_audit_role_count_title({}, { locale }),
      detail: m.y1_audit_role_count_detail({ count: roleCount }, { locale }),
      recommendation: m.y1_audit_role_count_reco({}, { locale }),
      weight: 2,
    });
  }
}

// ─── Orchestration ──────────────────────────────────────────────────────────────

export async function runSecurityAudit(guild: Guild, options: AuditOptions = {}): Promise<SecurityAuditResult> {
  const startedAt = Date.now();
  const locale = options.locale ?? (await resolveGuildLocale(guild.id, guild.preferredLocale));
  const c = new AuditCollector(locale);

  const nativeAutoModRules = await checkDiscordSettings(guild, c);
  checkPermissions(guild, c);

  // Contrôles nécessitant la liste complète des membres.
  const deepRequested = options.deep !== false;
  const memberCount = guild.memberCount ?? guild.members.cache.size;
  let members: Map<string, GuildMember> | null = null;
  let adminMemberCount = 0;

  if (deepRequested && memberCount <= DEEP_MEMBER_LIMIT) {
    try {
      const fetched = await guild.members.fetch();
      members = new Map(fetched.map((member) => [member.id, member]));
    } catch {
      c.skip(m.y1_audit_skip_members({}, { locale }));
    }
  } else if (deepRequested) {
    c.skip(m.y1_audit_skip_members_large({ count: memberCount, limit: DEEP_MEMBER_LIMIT }, { locale }));
  }

  if (members) {
    adminMemberCount = await checkAdminMembers(guild, members, c);
  }

  const [guildConfigRaw, protection, autoMod] = await Promise.all([
    getCachedGuild(guild.id) as Promise<Record<string, unknown> | null>,
    getRaidProtectionConfig(guild.id),
    prisma.autoModConfig.findUnique({ where: { guildId: guild.id } }).catch(() => null),
  ]);
  void guildConfigRaw;

  const botCount = checkBots(guild, members, c, Boolean(autoMod?.antiBotEnabled));
  const webhookCount = await checkWebhooks(guild, c, Boolean(protection?.inviteGuardEnabled));
  const inviteCount = await checkInvites(guild, c, protection);
  await checkKotboModules(guild, c);
  await checkBotCapabilities(guild, c);
  await checkHygiene(guild, c);

  // ── Agrégation des scores ───────────────────────────────────────────────────
  const categories: AuditCategoryScore[] = (Object.keys(CATEGORY_LABELS) as AuditCategory[]).map((category) => {
    const items = c.findings.filter((f) => f.category === category);
    const lost = Math.min(
      CATEGORY_MAX[category],
      items.reduce((sum, f) => sum + f.weight, 0)
    );
    const max = CATEGORY_MAX[category];
    return {
      category,
      label: CATEGORY_LABELS[category]({}, { locale }),
      score: max === 0 ? 100 : Math.round(((max - lost) / max) * 100),
      lost,
      max,
      counts: {
        critical: items.filter((f) => f.severity === 'CRITICAL').length,
        warning: items.filter((f) => f.severity === 'WARNING').length,
        info: items.filter((f) => f.severity === 'INFO').length,
        ok: items.filter((f) => f.severity === 'OK').length,
      },
    };
  });

  // Score global : moyenne des catégories pondérée par leur budget de points.
  const totalMax = categories.reduce((s, cat) => s + cat.max, 0);
  const totalLost = categories.reduce((s, cat) => s + cat.lost, 0);
  const score = Math.max(0, Math.min(100, Math.round(((totalMax - totalLost) / totalMax) * 100)));

  const severityRank: Record<AuditSeverity, number> = { CRITICAL: 0, WARNING: 1, INFO: 2, OK: 3 };
  const findings = [...c.findings].sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity] || b.weight - a.weight
  );

  return {
    score,
    grade: grade(score),
    categories,
    findings,
    degraded: c.degraded,
    stats: {
      memberCount,
      roleCount: guild.roles.cache.size,
      channelCount: guild.channels.cache.size,
      botCount,
      webhookCount,
      inviteCount,
      adminMemberCount,
      nativeAutoModRules,
    },
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
  };
}

// ─── Application des correctifs ─────────────────────────────────────────────────

export type FixOutcome = { ok: boolean; message: string };

/** Champs autorisés par action, pour empêcher toute écriture arbitraire. */
const ALLOWED_RAID_FIELDS = new Set([
  'antiRaidEnabled',
  'captchaEnabled',
  'scamFilterEnabled',
  'scamImageFilterEnabled',
  'visionEnabled',
  'scamQrFilterEnabled',
  'reportsEnabled',
  'inviteGuardEnabled',
  'inviteRequireUnitary',
]);

const ALLOWED_AUTOMOD_FIELDS = new Set([
  'spamEnabled',
  'mentionsEnabled',
  'inviteFilterEnabled',
  'profanityEnabled',
  'antiBotEnabled',
  'adminLockEnabled',
  'burstSuspendEnabled',
]);

const ALLOWED_GUILD_FIELDS = new Set(['honeypotEnabled', 'autoNicknameModerationEnabled']);

/**
 * Applique le correctif associé à un constat d'audit.
 * Refuse toute action non décrite par l'audit courant : le descripteur est
 * revalidé côté serveur, jamais pris tel quel depuis le client.
 */
export async function applyAuditFix(guild: Guild, findingId: string, reason: string, locale?: BotLocale): Promise<FixOutcome> {
  locale ??= await resolveGuildLocale(guild.id, guild.preferredLocale);
  const audit = await runSecurityAudit(guild, { deep: false, locale });
  const finding = audit.findings.find((f) => f.id === findingId);
  if (!finding?.fix) {
    return { ok: false, message: m.y1_audit_outcome_stale({}, { locale }) };
  }
  return executeAuditFix(guild, finding, reason, locale);
}

/**
 * Applique en une passe tous les correctifs sans risque du rapport.
 *
 * Les correctifs `risky` touchent des permissions existantes : ils restent
 * volontairement hors du lot et gardent leur confirmation individuelle - un
 * bouton « tout activer » ne doit pas pouvoir retirer des droits en silence.
 *
 * L'audit n'est lance qu'une fois pour tout le lot : passer par `applyAuditFix`
 * en boucle l'aurait relance a chaque correctif.
 */
export async function applySafeAuditFixes(
  guild: Guild,
  reason: string,
  locale?: BotLocale,
): Promise<{
  applied: { id: string; title: string; message: string }[];
  failed: { id: string; title: string; message: string }[];
}> {
  locale ??= await resolveGuildLocale(guild.id, guild.preferredLocale);
  const audit = await runSecurityAudit(guild, { deep: false, locale });
  const targets = audit.findings.filter((f) => f.severity !== 'OK' && f.fix && !f.fix.risky);

  const applied: { id: string; title: string; message: string }[] = [];
  const failed: { id: string; title: string; message: string }[] = [];

  // En sequence, pas en parallele : plusieurs correctifs ecrivent la meme ligne
  // de configuration (autoModConfig, guild), et deux upserts concurrents sur la
  // meme cle se marchent dessus.
  for (const finding of targets) {
    const outcome = await executeAuditFix(guild, finding, reason, locale);
    const entry = { id: finding.id, title: finding.title, message: outcome.message };
    if (outcome.ok) applied.push(entry);
    else failed.push(entry);
  }

  return { applied, failed };
}

/** Execute le correctif d'un constat deja resolu, sans relancer l'audit. */
async function executeAuditFix(guild: Guild, finding: AuditFinding, reason: string, locale: BotLocale): Promise<FixOutcome> {
  const fix = finding.fix;
  if (!fix) return { ok: false, message: m.y1_audit_outcome_no_fix({}, { locale }) };
  const findingId = finding.id;
  const payload = fix.payload ?? {};

  try {
    switch (fix.action) {
      case 'enable_raid_module': {
        const field = String(payload.field ?? '');
        if (!ALLOWED_RAID_FIELDS.has(field)) return { ok: false, message: m.y1_audit_outcome_field_denied({}, { locale }) };
        const { upsertRaidProtectionConfig } = await import('./raidProtectionService.js');
        await upsertRaidProtectionConfig(guild.id, { [field]: true } as Record<string, boolean>);
        return { ok: true, message: m.y1_audit_outcome_module({ field }, { locale }) };
      }

      case 'enable_automod_module': {
        const field = String(payload.field ?? '');
        if (!ALLOWED_AUTOMOD_FIELDS.has(field)) return { ok: false, message: m.y1_audit_outcome_field_denied({}, { locale }) };
        await prisma.autoModConfig.upsert({
          where: { guildId: guild.id },
          create: { guildId: guild.id, [field]: true },
          update: { [field]: true },
        });
        const { invalidateAutoModCache } = await import('./autoModService.js');
        invalidateAutoModCache(guild.id);
        return { ok: true, message: m.y1_audit_outcome_automod({ field }, { locale }) };
      }

      case 'enable_guild_module': {
        const field = String(payload.field ?? '');
        if (!ALLOWED_GUILD_FIELDS.has(field)) return { ok: false, message: m.y1_audit_outcome_field_denied({}, { locale }) };
        await prisma.guild.update({ where: { id: guild.id }, data: { [field]: true } });
        return { ok: true, message: m.y1_audit_outcome_module({ field }, { locale }) };
      }

      case 'discord_setting': {
        const setting = String(payload.setting ?? '');
        const value = payload.value;
        if (typeof value !== 'number') return { ok: false, message: m.y1_audit_outcome_bad_value({}, { locale }) };
        if (setting === 'verificationLevel') {
          await guild.setVerificationLevel(value as GuildVerificationLevel, reason);
        } else if (setting === 'explicitContentFilter') {
          await guild.setExplicitContentFilter(value as GuildExplicitContentFilter, reason);
        } else if (setting === 'defaultMessageNotifications') {
          await guild.setDefaultMessageNotifications(value as GuildDefaultMessageNotifications, reason);
        } else {
          return { ok: false, message: m.y1_audit_outcome_bad_setting({}, { locale }) };
        }
        return { ok: true, message: m.y1_audit_outcome_setting({}, { locale }) };
      }

      case 'disable_widget': {
        await guild.setWidgetSettings({ enabled: false, channel: null }, reason);
        return { ok: true, message: m.y1_audit_outcome_widget({}, { locale }) };
      }

      case 'unmention_roles': {
        const roleIds = Array.isArray(payload.roleIds) ? (payload.roleIds as string[]) : [];
        let changed = 0;
        const skipped: string[] = [];
        for (const roleId of roleIds) {
          const role = guild.roles.cache.get(roleId);
          if (!role || !role.mentionable) continue;
          if (!role.editable) {
            skipped.push(role.name);
            continue;
          }
          await role.setMentionable(false, reason);
          changed++;
        }
        if (skipped.length > 0) {
          const done = changed > 0 ? `${m.y1_audit_outcome_unmentioned({ count: changed }, { locale })} ` : '';
          return {
            ok: changed > 0,
            message: m.y1_audit_outcome_unmention_blocked({ done, names: listNames(skipped) }, { locale }),
          };
        }
        return { ok: true, message: changed > 0 ? m.y1_audit_outcome_unmentioned({ count: changed }, { locale }) : m.y1_audit_outcome_nothing_change({}, { locale }) };
      }

      case 'strip_everyone_permissions': {
        const everyone = guild.roles.everyone;
        const toRemove = DANGEROUS_PERMISSIONS.filter((p) => everyone.permissions.has(p.flag));
        if (toRemove.length === 0) return { ok: true, message: m.y1_audit_outcome_nothing_remove({}, { locale }) };
        let next = everyone.permissions.bitfield;
        for (const p of toRemove) next &= ~p.flag;
        await everyone.setPermissions(next, reason);
        return { ok: true, message: m.y1_audit_outcome_removed({ count: toRemove.length }, { locale }) };
      }

      default:
        return { ok: false, message: m.y1_audit_outcome_unknown({}, { locale }) };
    }
  } catch (err) {
    logger.error('SecurityAudit', `Correctif ${findingId} échoué sur ${guild.id}`, err);
    return { ok: false, message: publicErrorMessage(err, m.y1_audit_outcome_failed({}, { locale })) };
  }
}
