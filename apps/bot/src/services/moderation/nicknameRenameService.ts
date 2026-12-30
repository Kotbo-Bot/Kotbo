/**
 * Renommage des pseudos non conformes : à l'arrivée ou au changement (AUTO),
 * depuis un scan (SCAN), et retour en arrière depuis l'historique.
 */
import { EmbedBuilder, PermissionFlagsBits, type Guild, type GuildMember } from 'discord.js';
import prisma from '../../utils/db.js';
import { cache, getCachedGuild } from '../../utils/cache.js';
import { fetchAllMembers } from '../../utils/discord.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { withLock } from '../../utils/keyedLock.js';
import { resolveEventLogChannel } from '../../utils/logDispatch.js';
import { logger } from '../../utils/logger.js';
import { effectiveMemberName } from '../../utils/memberDisplayName.js';
import * as m from '../../lib/paraglide/messages.js';
import { loadSelectedWords } from './bannedWordsService.js';
import {
  buildRenameReason,
  canModerateNickname,
  nicknameIssue,
  planNicknameRestore,
  safeNickname,
  type NicknameRestoreRefusal,
} from './nicknameModerationService.js';

/** Durée de conservation de l'historique. */
export const RENAME_HISTORY_DAYS = 90;

/** Pause entre deux renommages d'un scan, pour rester sous la limite de Discord. */
const RENAME_PAUSE_MS = 200;

const pause = () => new Promise((resolve) => setTimeout(resolve, RENAME_PAUSE_MS));

// ---------------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------------

export type NicknameRules = {
  enabled: boolean;
  whitelist: string[];
  bypass: string[];
  onJoin: boolean;
  onUpdate: boolean;
  checkInvisible: boolean;
  checkGlobal: boolean;
  checkCustom: boolean;
  disabledCategories: string[];
};

/** Réglages du serveur, `null` s'ils sont illisibles : on ne renomme personne à l'aveugle. */
export async function loadNicknameRules(guildId: string): Promise<NicknameRules | null> {
  const guild = await getCachedGuild(guildId);
  if (!guild) return null;
  return {
    enabled: guild.autoNicknameModerationEnabled,
    whitelist: guild.nicknameModerationWhitelist,
    bypass: guild.nicknameModerationBypass,
    onJoin: guild.nickModOnJoin,
    onUpdate: guild.nickModOnUpdate,
    checkInvisible: guild.nickModCheckInvisible,
    checkGlobal: guild.nickModCheckGlobal,
    checkCustom: guild.nickModCheckCustom,
    // Absent d'une entrée de cache écrite avant l'ajout de la colonne.
    disabledCategories: guild.nickModDisabledCategories ?? [],
  };
}

export async function canManageNicknames(guild: Guild): Promise<boolean> {
  const me = guild.members.me ?? await guild.members.fetchMe().catch(() => null);
  return me?.permissions.has(PermissionFlagsBits.ManageNicknames) ?? false;
}

// ---------------------------------------------------------------------------
// Détection
// ---------------------------------------------------------------------------

export type NicknameFinding = {
  member: GuildMember;
  /** Nom visible jugé non conforme. */
  name: string;
  /** Mot de la liste en cause, `null` pour un pseudo vide à l'œil. */
  word: string | null;
};

function inspectMember(member: GuildMember, rules: NicknameRules, words: readonly string[]): NicknameFinding | null {
  if (!canModerateNickname(member)) return null;
  const name = effectiveMemberName(member);
  const issue = nicknameIssue(name, words, {
    whitelist: rules.whitelist,
    userId: member.id,
    bypassUserIds: rules.bypass,
    checkInvisible: rules.checkInvisible,
  });
  return issue && { member, name, word: issue.word };
}

export type NicknameScan = {
  scannedCount: number;
  skippedCount: number;  // bots, admins, owner, sans permission
  findings: NicknameFinding[];
};

/** Cherche les pseudos non conformes sans rien changer. `null` si la vérification est impossible. */
export async function scanNicknames(guild: Guild): Promise<NicknameScan | null> {
  const rules = await loadNicknameRules(guild.id);
  const members = await fetchAllMembers(guild).catch(() => null);
  if (!rules || !members) return null;

  const words = await loadSelectedWords(guild.id, rules);
  const scan: NicknameScan = { scannedCount: 0, skippedCount: 0, findings: [] };
  for (const member of members.values()) {
    if (!canModerateNickname(member)) { scan.skippedCount++; continue; }
    scan.scannedCount++;
    const finding = inspectMember(member, rules, words);
    if (finding) scan.findings.push(finding);
  }
  return scan;
}

// ---------------------------------------------------------------------------
// Renommage
// ---------------------------------------------------------------------------

type RenameSource = 'AUTO' | 'SCAN';

const SOURCE_TEXTS = {
  AUTO: {
    title: m.nickmod_log_title_auto,
    footer: m.nickmod_log_footer_auto,
    audit: { user: 'Automod', action: 'Renommage automatique de pseudo', eventType: 'Automatique' },
  },
  SCAN: {
    title: m.nickmod_log_title_rescan,
    footer: m.nickmod_log_footer_rescan,
    audit: { user: 'Automod (Rescan)', action: 'Renommage automatique de pseudo (rescan)', eventType: 'Manuel' },
  },
} as const;

/** Pose le pseudo de remplacement, l'inscrit dans l'historique et le journalise. */
async function renameMember({ member, name, word }: NicknameFinding, source: RenameSource): Promise<boolean> {
  const { guild } = member;
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const safe = safeNickname(locale);
  // Lu avant le renommage, qui met à jour l'objet membre.
  const originalNickname = member.nickname;

  try {
    await member.setNickname(safe, buildRenameReason(name, locale));
  } catch (error) {
    logger.error('NicknameAutomod', `Impossible de renommer ${member.user.tag}:`, error);
    return false;
  }
  logger.warn('NicknameAutomod', `Pseudo renommé pour ${member.user.tag} dans "${guild.name}": "${name}" → "${safe}"`);

  await prisma.nicknameRename.create({
    data: { guildId: guild.id, userId: member.id, originalName: name, originalNickname, word, source },
  }).catch((error) => logger.error('NicknameAutomod', 'Historique du renommage non écrit :', error));

  const texts = SOURCE_TEXTS[source];
  const logChannel = await resolveEventLogChannel(guild, 'automod_nickname', 'NicknameAutomod');
  if (logChannel) {
    const embed = new EmbedBuilder()
      .setColor(0xf4a261)
      .setTitle(texts.title({}, { locale }))
      .addFields(
        { name: m.nickmod_log_member({}, { locale }), value: `<@${member.id}> \`${member.user.tag}\``, inline: false },
        { name: m.nickmod_log_original({}, { locale }), value: `\`${name}\``, inline: true },
        { name: m.nickmod_log_applied({}, { locale }), value: `\`${safe}\``, inline: true },
      )
      .setThumbnail(member.displayAvatarURL())
      .setFooter({ text: texts.footer({}, { locale }) })
      .setTimestamp();
    await logChannel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
  }

  const settings = await getCachedGuild(guild.id);
  await prisma.dashboardAuditLog.create({
    data: {
      ...texts.audit,
      guildId: guild.id,
      channelId: settings?.logChannelId ?? null,
      context: guild.name,
      module: 'Modération des pseudos',
      details: `Pseudo "${name}" remplacé par "${safe}" pour ${member.user.tag}`,
      dateIso: new Date(),
    },
  }).catch(() => null);
  return true;
}

/** Vérifie un membre qui arrive ou change de nom, et le renomme si besoin. */
export async function moderateMemberNickname(member: GuildMember, rules: NicknameRules): Promise<void> {
  if (!(await canManageNicknames(member.guild))) return;
  const finding = inspectMember(member, rules, await loadSelectedWords(member.guild.id, rules));
  if (finding) await renameMember(finding, 'AUTO');
}

export type PseudoScanResult = {
  scannedCount: number;
  renamedCount: number;
  skippedCount: number;
  errorCount: number;
  renamed: Array<{ userId: string; original: string }>;
};

/** Scanne tous les membres et renomme aussitôt ceux dont le pseudo est non conforme. */
export async function scanAndModeratePseudos(guild: Guild): Promise<PseudoScanResult> {
  const result: PseudoScanResult = { scannedCount: 0, renamedCount: 0, skippedCount: 0, errorCount: 0, renamed: [] };
  if (!(await canManageNicknames(guild))) {
    logger.warn('NicknameRescan', `Pas la permission ManageNicknames sur "${guild.name}"`);
    return result;
  }
  const scan = await scanNicknames(guild);
  if (!scan) return result;
  result.scannedCount = scan.scannedCount;
  result.skippedCount = scan.skippedCount;

  for (const finding of scan.findings) {
    if (await renameMember(finding, 'SCAN')) {
      result.renamedCount++;
      result.renamed.push({ userId: finding.member.id, original: finding.name });
    } else {
      result.errorCount++;
    }
    await pause();
  }
  return result;
}

/**
 * Renomme les membres choisis dans l'aperçu. Chacun est revérifié : son pseudo
 * ou les réglages ont pu changer depuis. `null` si les réglages sont illisibles.
 */
export async function renameSelectedMembers(
  guild: Guild,
  userIds: readonly string[],
): Promise<{ renamed: number; unchanged: number; failed: number } | null> {
  const rules = await loadNicknameRules(guild.id);
  if (!rules) return null;
  const words = await loadSelectedWords(guild.id, rules);
  const outcome = { renamed: 0, unchanged: 0, failed: 0 };

  for (const userId of userIds) {
    const member = await guild.members.fetch(userId).catch(() => null);
    const finding = member && inspectMember(member, rules, words);
    if (!finding) { outcome.unchanged++; continue; }
    if (await renameMember(finding, 'SCAN')) outcome.renamed++;
    else outcome.failed++;
    await pause();
  }
  return outcome;
}

// ---------------------------------------------------------------------------
// Historique
// ---------------------------------------------------------------------------

export type RestoreRefusal = NicknameRestoreRefusal | 'NOT_FOUND' | 'ALREADY_RESTORED' | 'MEMBER_GONE' | 'UNAVAILABLE' | 'DISCORD_REFUSED';

export type RestoreOutcome =
  | { ok: true; userId: string; name: string; authorized: boolean }
  | { ok: false; reason: RestoreRefusal };

/** Rend son pseudo à un membre renommé, et l'autorise s'il est toujours non conforme. */
export function restoreNickname(guild: Guild, renameId: string, restoredBy: string): Promise<RestoreOutcome> {
  // Deux retours en même temps liraient la même liste de pseudos autorisés.
  return withLock(`nickname-restore:${guild.id}`, () => restoreRename(guild, renameId, restoredBy));
}

async function restoreRename(guild: Guild, renameId: string, restoredBy: string): Promise<RestoreOutcome> {
  const rename = await prisma.nicknameRename.findFirst({ where: { id: renameId, guildId: guild.id } });
  if (!rename) return { ok: false, reason: 'NOT_FOUND' };
  if (rename.restoredAt) return { ok: false, reason: 'ALREADY_RESTORED' };

  const [member, rules] = await Promise.all([
    guild.members.fetch({ user: rename.userId, force: true }).catch(() => null),
    loadNicknameRules(guild.id),
  ]);
  if (!member) return { ok: false, reason: 'MEMBER_GONE' };
  if (!rules) return { ok: false, reason: 'UNAVAILABLE' };
  // Avant toute écriture : rien n'est autorisé si le pseudo ne peut pas être rendu.
  if (!member.manageable || !(await canManageNicknames(guild))) return { ok: false, reason: 'DISCORD_REFUSED' };

  const [words, customWords] = await Promise.all([
    loadSelectedWords(guild.id, rules),
    loadSelectedWords(guild.id, { checkGlobal: false, checkCustom: true, disabledCategories: [] }),
  ]);
  const plan = planNicknameRestore({
    userId: member.id,
    currentNickname: member.nickname,
    profileName: effectiveMemberName({ nickname: null, user: member.user }),
    originalName: rename.originalName,
    originalNickname: rename.originalNickname,
    rules,
    words,
    customWords,
  });
  if (!plan.ok) return plan;

  // Autorisé avant d'être rendu : le changement de pseudo relance la vérification.
  if (plan.authorize !== null) {
    await prisma.guild.update({
      where: { id: guild.id },
      data: { nicknameModerationWhitelist: { push: plan.authorize } },
    });
    await cache.invalidateGuild(guild.id);
  }

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const renamed = await member.setNickname(plan.nickname, m.nickmod_restore_reason({}, { locale })).then(() => true, () => false);
  if (!renamed) return { ok: false, reason: 'DISCORD_REFUSED' };

  await prisma.nicknameRename.update({ where: { id: rename.id }, data: { restoredAt: new Date(), restoredBy } });
  return { ok: true, userId: member.id, name: rename.originalName, authorized: plan.authorize !== null };
}

/** Efface les renommages plus vieux que la durée de conservation. */
export async function purgeNicknameRenames(): Promise<void> {
  const cutoff = new Date(Date.now() - RENAME_HISTORY_DAYS * 24 * 3_600_000);
  await prisma.nicknameRename.deleteMany({ where: { createdAt: { lt: cutoff } } });
}
