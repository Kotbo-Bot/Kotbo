/**
 * Sanctions de groupe sur les comptes liés.
 *
 * Une sanction prononcée sur un compte est recopiée sur ses comptes liés. Les
 * copies portent `groupId` = id de la sanction d'origine, qui le porte aussi :
 * le groupe se lit, se lève, s'archive et se supprime d'un coup.
 *
 * Garde-fous contre les boucles : une copie est enregistrée avec `isSync`, qui
 * coupe toute nouvelle propagation, et chaque compte ne reçoit qu'une copie par
 * groupe. La levée d'un groupe ne touche que ce qui est encore actif, et un
 * verrou mémoire évite qu'elle se relance sur ses propres effets (débannir une
 * copie redéclenche l'événement de débannissement).
 */

import { SanctionStatus, SanctionType, type Sanction } from '@prisma/client';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  PermissionFlagsBits,
  type Client,
  type Guild,
  type GuildMember,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { cache } from '../../utils/cache.js';
import { logger } from '../../utils/logger.js';
import { resolveEventLogChannel } from '../../utils/logDispatch.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { broadcastDashboardStateChange } from '../../api/shared/sharding.js';
import * as altAccountService from './altAccountService.js';
import * as sanctionService from './sanctionService.js';
import { getActiveJail, isJailConfigured } from './jailService.js';
import { liftOnDiscord } from './sanctionLift.js';
import { parseLinkedSanctionSettings, pickPrimary, propagationKeyOf, type LinkedSanctionSettings } from './linkedSanctionSettings.js';

const SETTINGS_TTL_S = 60;
/** Sanctions qui durent : un compte lié qui arrive ou écrit pendant ce temps est en évasion. */
const ONGOING_TYPES: SanctionType[] = [SanctionType.TIMEOUT, SanctionType.JAIL, SanctionType.TEMP_BAN];

export async function getLinkedSanctionSettings(guildId: string): Promise<LinkedSanctionSettings> {
  return cache.wrap(`guild:${guildId}:linked_sanction_settings`, SETTINGS_TTL_S, async () => {
    const row = await prisma.dashboardFeatureConfig.findUnique({
      where: { guildId_featureKey: { guildId, featureKey: 'double_accounts' } },
      select: { metadata: true },
    }).catch(() => null);
    return parseLinkedSanctionSettings(row?.metadata ?? null);
  });
}

/** Comptes engagés dans au moins une liaison validée : filtre bon marché avant toute requête par message. */
async function linkedUserIdsOf(guildId: string): Promise<Set<string>> {
  const ids = await cache.wrap(`guild:${guildId}:linked_user_ids`, SETTINGS_TTL_S, async () => {
    const links = await prisma.linkedAccount.findMany({
      where: { guildId, status: 'VALIDATED' },
      select: { user1Id: true, user2Id: true },
    });
    return [...new Set(links.flatMap((l) => [l.user1Id, l.user2Id]))];
  });
  return new Set(ids);
}

export async function invalidateLinkedCaches(guildId: string): Promise<void> {
  await Promise.all([
    cache.delete(`guild:${guildId}:linked_user_ids`),
    cache.delete(`guild:${guildId}:linked_sanction_settings`),
  ]).catch(() => null);
}

// ── Groupe et compte principal ──────────────────────────────────────────────

export async function getLinkedGroup(guildId: string, userId: string): Promise<{ ids: string[]; primaryId: string }> {
  const ids = await altAccountService.getAllLinkedUserIds(guildId, userId);
  const chosen = await prisma.linkedAccountPrimary.findMany({
    where: { guildId, userId: { in: ids } },
    select: { userId: true },
  });
  return { ids, primaryId: pickPrimary(ids, chosen.map((c) => c.userId)) };
}

/** Fait de `userId` le principal de son groupe. Retourne false s'il n'a aucun compte lié. */
export async function setPrimaryAccount(guildId: string, userId: string, setByUserId: string): Promise<boolean> {
  const { ids } = await getLinkedGroup(guildId, userId);
  if (ids.length < 2) return false;
  await prisma.$transaction([
    prisma.linkedAccountPrimary.deleteMany({ where: { guildId, userId: { in: ids } } }),
    prisma.linkedAccountPrimary.create({ data: { guildId, userId, setByUserId } }),
  ]);
  return true;
}

/**
 * Complète une sélection de sanctions avec toutes celles de leur groupe : une
 * sanction de groupe s'archive, se verrouille ou se supprime pour tous les
 * comptes d'un coup.
 */
export async function expandSanctionGroups(guildId: string, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return ids;
  const picked = await prisma.sanction.findMany({ where: { guildId, id: { in: ids } }, select: { groupId: true } });
  const groupIds = [...new Set(picked.map((s) => s.groupId).filter((g): g is string => !!g))];
  if (groupIds.length === 0) return ids;
  const siblings = await prisma.sanction.findMany({ where: { guildId, groupId: { in: groupIds } }, select: { id: true } });
  return [...new Set([...ids, ...siblings.map((s) => s.id)])];
}

// ── Application d'une copie ─────────────────────────────────────────────────

type Actor = { id: string; tag: string };

/** Marque la sanction comme origine de son groupe et rend la clé. */
async function ensureGroupKey(lead: Sanction): Promise<string> {
  const key = lead.groupId ?? lead.id;
  if (!lead.groupId) {
    await prisma.sanction.update({ where: { id: lead.id }, data: { groupId: key } }).catch((error) => {
      logger.warn('LinkedSanctions', `Clé de groupe non posée sur ${lead.id}: ${String(error)}`);
    });
  }
  return key;
}

function remainingMs(lead: Sanction): number | null {
  if (!lead.expiresAt) return null;
  return lead.expiresAt.getTime() - Date.now();
}

/**
 * Recopie `lead` sur `userId`, une seule fois par groupe. Rend la copie, ou
 * null si rien n'a été appliqué (déjà sanctionné dans ce groupe, membre absent
 * pour une sanction qui le demande, sanction déjà échue).
 */
export async function applyGroupSanction(params: {
  guild: Guild;
  lead: Sanction;
  userId: string;
  reason: string;
  moderator?: Actor;
  evidenceLinks?: string[];
}): Promise<Sanction | null> {
  const { guild, lead, userId } = params;
  if (userId === lead.targetUserId) return null;

  const groupId = await ensureGroupKey(lead);
  const already = await prisma.sanction.findFirst({
    where: { guildId: guild.id, targetUserId: userId, groupId },
    select: { id: true },
  });
  if (already) return null;

  const member = await guild.members.fetch(userId).catch(() => null);
  const target = { id: userId, tag: member?.user.tag ?? `Utilisateur inconnu (${userId})` };
  const moderator = params.moderator ?? { id: lead.moderatorUserId, tag: lead.moderatorTag ?? lead.moderatorUserId };
  const common = { guildId: guild.id, target, moderator, reason: params.reason, evidenceLinks: params.evidenceLinks, isSync: true, groupId };
  const left = remainingMs(lead);
  if (left !== null && left <= 0) return null;

  // On ne sanctionne pas plus haut que soi : Discord refuserait de toute façon.
  if (member && (member.permissions.has(PermissionFlagsBits.Administrator) || member.id === guild.ownerId)) return null;

  switch (lead.type) {
    case SanctionType.WARN:
      return sanctionService.registerWarnSanction({ ...common, weight: lead.weight });

    case SanctionType.KICK:
      if (!member) return null;
      await member.kick(params.reason).catch(() => null);
      return sanctionService.registerKickSanction(common);

    case SanctionType.BAN:
    case SanctionType.TEMP_BAN:
      // Un compte absent se bannit aussi par son id : il ne pourra pas revenir.
      await guild.members.ban(userId, { reason: params.reason }).catch(() => null);
      return sanctionService.registerBanSanction({ ...common, temporaryDurationMs: lead.type === SanctionType.TEMP_BAN ? left ?? undefined : undefined });

    case SanctionType.SOFTBAN:
      if (!member) return null;
      await guild.members.ban(userId, { deleteMessageSeconds: 7 * 24 * 3600, reason: params.reason }).catch(() => null);
      await guild.members.unban(userId, params.reason).catch(() => null);
      return sanctionService.registerSoftbanSanction(common);

    case SanctionType.TIMEOUT:
      // Absent : la copie sera posée à son arrivée (sanctionOnJoin / mode Piège).
      if (!member || !left) return null;
      return sanctionService.registerTimeoutSanction({ ...common, durationMs: left, member });

    case SanctionType.JAIL:
      if (!member || !(await isJailConfigured(guild))) return null;
      return sanctionService.registerJailSanction({ ...common, durationMs: left, member, source: 'LINKED_ACCOUNT' });
  }
  return null;
}

/**
 * Recopie une sanction qui vient d'être prononcée sur tous les comptes liés de
 * sa cible, si le type est activé. Ne fait rien pour une copie : seule une
 * origine se propage.
 */
export async function propagateToLinkedAccounts(params: {
  client: Client;
  sanction: Sanction;
  evidenceLinks?: string[];
}): Promise<void> {
  const { client, sanction } = params;
  if (sanction.groupId && sanction.groupId !== sanction.id) return;

  const key = propagationKeyOf(sanction.type);
  if (!key) return;
  const settings = await getLinkedSanctionSettings(sanction.guildId);
  if (!settings.propagate[key]) return;

  const linkedIds = await altAccountService.getAllLinkedUserIds(sanction.guildId, sanction.targetUserId);
  const others = linkedIds.filter((id) => id !== sanction.targetUserId);
  if (others.length === 0) return;

  const guild = client.guilds.cache.get(sanction.guildId) ?? (await client.guilds.fetch(sanction.guildId).catch(() => null));
  if (!guild) return;

  const reason = `[Comptes liés] ${sanction.reason}`;
  const touched: string[] = [];
  const pending: string[] = [];
  for (const userId of others) {
    try {
      const copy = await applyGroupSanction({ guild, lead: sanction, userId, reason, evidenceLinks: params.evidenceLinks });
      if (copy) touched.push(userId);
      else pending.push(userId);
    } catch (error) {
      logger.error('LinkedSanctions', `Copie de la sanction ${sanction.id} sur ${userId} impossible:`, error);
      pending.push(userId);
    }
  }

  broadcastDashboardStateChange(sanction.guildId, 'sanctions_updated');
  const tags = await Promise.all(touched.map(async (id) => (await client.users.fetch(id).catch(() => null))?.tag ?? id));
  await sanctionService.notifyStaffOfSyncedSanction(sanction.guildId, sanction, tags).catch((error) => {
    logger.warn('LinkedSanctions', `Alerte du staff impossible (${sanction.id}): ${String(error)}`);
  });
  await postGroupLog(guild, sanction, touched, pending, 'propagated').catch((error) => {
    logger.warn('LinkedSanctions', `Journal de propagation impossible (${sanction.id}): ${String(error)}`);
  });
}

// ── Levée d'un groupe ───────────────────────────────────────────────────────

const lifting = new Set<string>();

/**
 * Lève toutes les sanctions encore actives d'un groupe : débannit, retire les
 * timeouts, sort de Jail. Idempotente : relancée, elle ne trouve plus rien. Un
 * compte dont la levée échoue garde sa sanction active, à reprendre plus tard.
 * Retourne le nombre de comptes dont la sanction a été levée.
 */
export async function liftSanctionGroup(client: Client, guildId: string, groupId: string, note: string): Promise<number> {
  const lockKey = `${guildId}:${groupId}`;
  if (lifting.has(lockKey)) return 0;
  lifting.add(lockKey);
  try {
    const members = await prisma.sanction.findMany({ where: { guildId, groupId } });
    if (members.length === 0) return 0;

    const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));
    let lifted = 0;
    const settled: string[] = [];
    for (const s of members) {
      const isBan = s.type === SanctionType.BAN || s.type === SanctionType.TEMP_BAN;
      try {
        // Un bannissement définitif est clos dès qu'il est posé : on le lève quel que soit son statut.
        if ((isBan || s.status === SanctionStatus.ACTIVE) && await liftOnDiscord(client, guild, s, note)) lifted++;
        settled.push(s.id);
      } catch (error) {
        logger.warn('LinkedSanctions', `Levée de ${s.id} impossible, sanction laissée en l'état: ${String(error)}`);
      }
    }

    await prisma.sanction.updateMany({
      where: { id: { in: settled }, status: SanctionStatus.ACTIVE },
      data: { status: SanctionStatus.RESOLVED, resolvedAt: new Date(), nextActionAt: null, resolutionNote: note },
    });
    broadcastDashboardStateChange(guildId, 'sanctions_updated');
    return lifted;
  } finally {
    lifting.delete(lockKey);
  }
}

/**
 * Une sanction de groupe vient d'être levée sur un compte (débannissement,
 * timeout retiré, sortie de Jail) : on lève les autres.
 */
export async function liftGroupOf(client: Client, guildId: string, userId: string, types: SanctionType[], note: string): Promise<number> {
  const latest = await prisma.sanction.findFirst({
    where: { guildId, targetUserId: userId, type: { in: types }, archivedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { groupId: true },
  });
  if (!latest?.groupId) return 0;
  return liftSanctionGroup(client, guildId, latest.groupId, note);
}

// ── Mode Piège, arrivée et un seul compte par personne ──────────────────────

/** Sanction en cours sur un autre compte du groupe, s'il y en a une. */
export async function findOngoingGroupSanction(guild: Guild, userId: string): Promise<Sanction | null> {
  const linked = await altAccountService.getAllLinkedUserIds(guild.id, userId);
  const others = linked.filter((id) => id !== userId);
  if (others.length === 0) return null;

  const active = await prisma.sanction.findFirst({
    where: { guildId: guild.id, targetUserId: { in: others }, status: SanctionStatus.ACTIVE, type: { in: ONGOING_TYPES }, archivedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  return active ?? findStandingBan(guild, others);
}

/** Un bannissement définitif est clos dès qu'il est posé : on regarde si le compte l'est toujours. */
async function findStandingBan(guild: Guild, userIds: string[]): Promise<Sanction | null> {
  const bans = await prisma.sanction.findMany({
    where: { guildId: guild.id, targetUserId: { in: userIds }, type: SanctionType.BAN, archivedAt: null },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });
  for (const ban of bans) {
    const stillBanned = await guild.bans.fetch(ban.targetUserId).then(() => true).catch(() => false);
    if (stillBanned) return ban;
  }
  return null;
}

/**
 * Applique à `member` la sanction en cours de son groupe, si les réglages le
 * demandent. `trigger` : arrivée sur le serveur ou message écrit.
 */
export async function enforceGroupSanction(member: GuildMember, trigger: 'join' | 'message'): Promise<Sanction | null> {
  if (member.user.bot) return null;
  const guildId = member.guild.id;
  if (!(await linkedUserIdsOf(guildId)).has(member.id)) return null;

  const settings = await getLinkedSanctionSettings(guildId);
  if (!settings.trapMode && !(trigger === 'join' && settings.sanctionOnJoin)) return null;

  const ongoing = await findOngoingGroupSanction(member.guild, member.id);
  if (!ongoing) return null;

  const key = propagationKeyOf(ongoing.type);
  // Hors mode Piège, l'arrivée ne recopie que les types que le serveur propage.
  if (!settings.trapMode && (!key || !settings.propagate[key])) return null;

  const locale = await resolveGuildLocale(guildId);
  const reason = settings.trapMode
    ? m.ls_reason_evasion({ reason: ongoing.reason }, { locale })
    : m.ls_reason_join({ reason: ongoing.reason }, { locale });
  const copy = await applyGroupSanction({ guild: member.guild, lead: ongoing, userId: member.id, reason });
  if (copy) await postGroupLog(member.guild, ongoing, [member.id], [], settings.trapMode ? 'evasion' : 'join').catch(() => null);
  return copy;
}

/**
 * « Un seul compte par personne » : un compte secondaire présent sur le
 * serveur est mis en Jail. Sans rôle Jail configuré, rien ne se passe.
 */
export async function enforceOneAccount(member: GuildMember): Promise<boolean> {
  if (member.user.bot) return false;
  const guildId = member.guild.id;
  if (!(await linkedUserIdsOf(guildId)).has(member.id)) return false;
  const settings = await getLinkedSanctionSettings(guildId);
  if (!settings.oneAccountPerPerson) return false;

  const { primaryId } = await getLinkedGroup(guildId, member.id);
  if (primaryId === member.id) return false;
  if (await getActiveJail(guildId, member.id)) return false;
  if (!(await isJailConfigured(member.guild))) return false;
  if (!member.manageable || member.permissions.has(PermissionFlagsBits.Administrator)) return false;

  const locale = await resolveGuildLocale(guildId);
  await sanctionService.registerJailSanction({
    guildId,
    target: { id: member.id, tag: member.user.tag },
    moderator: { id: member.client.user.id, tag: member.client.user.tag },
    reason: m.ls_reason_one_account({ primary: primaryId }, { locale }),
    durationMs: null,
    member,
    source: 'LINKED_ACCOUNT',
    client: member.client,
    isSync: true,
  });
  return true;
}

/** Après une liaison validée : rattrape les sanctions et le réglage « un seul compte ». */
export async function onAccountsLinked(client: Client, guildId: string, userIds: string[]): Promise<void> {
  await invalidateLinkedCaches(guildId);
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;
  const settings = await getLinkedSanctionSettings(guildId);
  await syncOngoingSanctions(guild, userIds, settings).catch((error) => {
    logger.error('LinkedSanctions', `Rattrapage des sanctions impossible (${userIds.join(', ')}):`, error);
  });
  if (!settings.oneAccountPerPerson) return;
  for (const userId of userIds) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member) await enforceOneAccount(member).catch(() => null);
  }
}

/**
 * Recopie les sanctions encore en cours sur tout le groupe, y compris sur les
 * comptes absents (un bannissement se pose par id). Une par nature, et le
 * bannissement définitif l'emporte : une copie temporaire débannirait à échéance.
 */
async function syncOngoingSanctions(guild: Guild, userIds: string[], settings: LinkedSanctionSettings): Promise<void> {
  const ids = [...new Set((await Promise.all(userIds.map((id) => altAccountService.getAllLinkedUserIds(guild.id, id)))).flat())];
  if (ids.length < 2) return;

  const active = await prisma.sanction.findMany({
    where: { guildId: guild.id, targetUserId: { in: ids }, status: SanctionStatus.ACTIVE, type: { in: ONGOING_TYPES }, archivedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  const ban = await findStandingBan(guild, ids);

  const done = new Set<string>();
  for (const lead of ban ? [ban, ...active] : active) {
    const key = propagationKeyOf(lead.type);
    if (!key || done.has(key) || !(settings.trapMode || settings.propagate[key])) continue;
    done.add(key);

    // Un compte qui porte déjà la même sanction n'en reçoit pas un double.
    const covered = new Set(active.filter((s) => s.type === lead.type).map((s) => s.targetUserId));
    const touched: string[] = [];
    for (const userId of ids) {
      if (covered.has(userId)) continue;
      const reason = `[Comptes liés] ${lead.reason.replace('[Comptes liés] ', '')}`;
      const copy = await applyGroupSanction({ guild, lead, userId, reason }).catch((error) => {
        logger.error('LinkedSanctions', `Copie de la sanction ${lead.id} sur ${userId} impossible:`, error);
        return null;
      });
      if (copy) touched.push(userId);
    }
    if (touched.length === 0) continue;
    broadcastDashboardStateChange(guild.id, 'sanctions_updated');
    await postGroupLog(guild, lead, touched, [], 'propagated').catch(() => null);
  }
}

// ── Journal ─────────────────────────────────────────────────────────────────

/** Fiche du groupe : principal en tête, absents signalés. Null si le membre n'a aucun compte lié. */
export async function buildLinkedGroupEmbed(guild: Guild, userId: string, locale: 'fr' | 'en'): Promise<EmbedBuilder | null> {
  const { ids, primaryId } = await getLinkedGroup(guild.id, userId);
  if (ids.length < 2) return null;
  const ordered = [primaryId, ...ids.filter((id) => id !== primaryId)];
  const present = await Promise.all(ordered.map((id) => guild.members.fetch(id).then(() => true).catch(() => false)));
  const lines = ordered.map((id, i) => {
    const marks = [
      id === primaryId ? m.ls_group_primary_marker({}, { locale }) : null,
      present[i] ? null : m.ls_group_absent_marker({}, { locale }),
    ].filter(Boolean);
    return `<@${id}> (${id})${marks.length ? ` · ${marks.join(' · ')}` : ''}`;
  });
  return new EmbedBuilder()
    .setColor(0x6366f1)
    .setTitle(m.ls_group_title({}, { locale }))
    .setDescription(`${m.ls_group_desc({ user: `<@${userId}>`, count: ids.length }, { locale })}\n\n${lines.join('\n')}`.slice(0, 4000));
}

export function linkedAccountsButton(userId: string, label: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`dc_group:${userId}`).setLabel(label).setStyle(ButtonStyle.Secondary),
  );
}

async function postGroupLog(
  guild: Guild,
  lead: Sanction,
  touched: string[],
  pending: string[],
  kind: 'propagated' | 'join' | 'evasion',
): Promise<void> {
  if (touched.length === 0 && pending.length === 0) return;
  const channel = await resolveEventLogChannel(guild, 'alt_sanction', 'LinkedSanctions');
  if (!channel) return;
  const locale = await resolveGuildLocale(guild.id);
  const title = kind === 'evasion'
    ? m.ls_log_title_evasion({}, { locale })
    : kind === 'join'
      ? m.ls_log_title_join({}, { locale })
      : m.ls_log_title_propagated({ type: lead.type }, { locale });

  const embed = new EmbedBuilder()
    .setColor(0x6366f1)
    .setTitle(title)
    .addFields(
      { name: m.ls_log_origin({}, { locale }), value: `<@${lead.targetUserId}> (${lead.targetUserId})`, inline: false },
      { name: m.ls_log_reason({}, { locale }), value: lead.reason.slice(0, 1000) || '-', inline: false },
    )
    .setTimestamp();
  if (touched.length) {
    embed.addFields({ name: m.ls_log_sanctioned({}, { locale }), value: touched.map((id) => `<@${id}> (${id})`).join('\n').slice(0, 1024) });
  }
  if (pending.length) {
    embed.addFields({ name: m.ls_log_pending({}, { locale }), value: pending.map((id) => `<@${id}> (${id})`).join('\n').slice(0, 1024) });
  }

  await channel.send({
    embeds: [embed],
    components: [linkedAccountsButton(lead.targetUserId, m.ls_btn_linked_accounts({}, { locale }))],
    allowedMentions: { parse: [] },
  }).catch(() => null);
}
