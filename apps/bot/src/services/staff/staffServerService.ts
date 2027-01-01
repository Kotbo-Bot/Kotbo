import {
  type Client,
  type GuildMember,
  type ButtonInteraction,
  type InteractionUpdateOptions,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  TextChannel,
} from 'discord.js';
import prisma from '../../utils/db.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { logger } from '../../utils/logger.js';
import { isAutoGrantableRole } from '../../utils/adminLockPermissions.js';
import { resolveLogChannel } from '../../utils/logChannel.js';
import { COLORS } from '../../utils/embeds.js';
import { contentWithoutRows, freezeMessage, messageEstV2 } from '../../utils/patchV2.js';
import { cache } from '../../utils/cache.js';
import { syncStaffGuildPlan } from '../../utils/activation.js';
import { canManageGuild } from '../../utils/guildAdmin.js';
import { fetchAllMembers } from '../../utils/discord.js';
import { INVITE_SOURCE, recordBotInvite } from '../analytics/inviteService.js';
import type { StaffServerLink, StaffServerRoleMapping } from '@prisma/client';

const TAG = 'StaffServer';

type StaffServerLinkWithMappings = StaffServerLink & {
  roleMappings: StaffServerRoleMapping[];
};

// ── Cache ───────────────────────────────────────────────────

function staffLinksCacheKey(guildId: string) {
  return `staffserverlinks:${guildId}`;
}

export async function getStaffLinksForGuild(guildId: string): Promise<StaffServerLinkWithMappings[]> {
  const key = staffLinksCacheKey(guildId);
  const cached = await cache.get<StaffServerLinkWithMappings[]>(key);
  if (cached) return cached;

  const links = await prisma.staffServerLink.findMany({
    where: {
      enabled: true,
      OR: [{ mainGuildId: guildId }, { staffGuildId: guildId }],
    },
    include: { roleMappings: true },
  });

  if (links.length > 0) {
    await cache.set(key, links, 120);
  }
  return links;
}

export async function invalidateStaffLinkCache(link: StaffServerLink) {
  await cache.delete(staffLinksCacheKey(link.mainGuildId));
  await cache.delete(staffLinksCacheKey(link.staffGuildId));
}

// ── Link management ─────────────────────────────────────────

const ssLocale = (guild: { id: string; preferredLocale?: string | null } | null | undefined, id?: string) =>
  resolveGuildLocale(guild?.id ?? id, guild?.preferredLocale);

export async function createStaffServerLink(opts: {
  mainGuildId: string;
  staffGuildId: string;
  syncMode: 'MAIN_TO_STAFF' | 'STAFF_TO_MAIN' | 'BIDIRECTIONAL';
  hierarchyId?: string;
  simpleStaffRoleId?: string;
  mainLogChannelId?: string;
  staffLogChannelId?: string;
  createdByUserId: string;
  client: Client;
}): Promise<StaffServerLink | { error: string }> {
  const locale = await ssLocale(opts.client.guilds.cache.get(opts.mainGuildId), opts.mainGuildId);
  if (opts.mainGuildId === opts.staffGuildId) {
    return { error: m.x9_ss_err_same({}, { locale }) };
  }

  // Le serveur staff reçoit des rôles et en perd : son admin doit être celui qui crée le lien.
  if (!(await canManageGuild(opts.client, opts.staffGuildId, opts.createdByUserId))) {
    return { error: m.x9_ss_err_admin({}, { locale }) };
  }

  // Un lien posé à l'envers (depuis le serveur staff) faisait passer le serveur
  // principal pour un serveur staff : un serveur ne tient qu'un seul des deux rôles.
  const reversed = await prisma.staffServerLink.findFirst({
    where: { OR: [{ staffGuildId: opts.mainGuildId }, { mainGuildId: opts.staffGuildId }] },
    select: { staffGuildId: true },
  });
  if (reversed) {
    return {
      error: reversed.staffGuildId === opts.mainGuildId
        ? m.x9_ss_err_is_staff({}, { locale })
        : m.x9_ss_err_is_main({}, { locale }),
    };
  }

  if (opts.hierarchyId) {
    const hierarchy = await prisma.staffHierarchy.findFirst({
      where: { id: opts.hierarchyId, guildId: opts.mainGuildId },
      select: { id: true },
    });
    if (!hierarchy) return { error: m.x9_ss_err_hierarchy({}, { locale }) };
  }

  const existing = await prisma.staffServerLink.findFirst({
    where: {
      mainGuildId: opts.mainGuildId,
      staffGuildId: opts.staffGuildId,
      hierarchyId: opts.hierarchyId ?? null,
    },
  });

  if (existing) {
    return { error: m.x9_ss_err_exists({}, { locale }) };
  }

  const link = await prisma.staffServerLink.create({
    data: {
      mainGuildId: opts.mainGuildId,
      staffGuildId: opts.staffGuildId,
      syncMode: opts.syncMode,
      hierarchyId: opts.hierarchyId,
      simpleStaffRoleId: opts.simpleStaffRoleId,
      mainLogChannelId: opts.mainLogChannelId,
      staffLogChannelId: opts.staffLogChannelId,
      createdByUserId: opts.createdByUserId,
    },
  });

  await syncStaffGuildPlan(opts.staffGuildId);

  return link;
}

export async function removeStaffServerLink(linkId: string): Promise<StaffServerLink | null> {
  const link = await prisma.staffServerLink.findUnique({ where: { id: linkId } });
  if (!link) return null;

  await invalidateStaffLinkCache(link);
  const removed = await prisma.staffServerLink.delete({ where: { id: linkId } });

  await syncStaffGuildPlan(link.staffGuildId);

  return removed;
}

/**
 * Un serveur est considéré "serveur staff" s'il apparaît comme staffGuildId dans au moins
 * un StaffServerLink actif - détection implicite, sans champ de type dédié sur Guild.
 */
export async function isStaffServerGuild(guildId: string): Promise<boolean> {
  const count = await prisma.staffServerLink.count({
    where: { staffGuildId: guildId, enabled: true },
  });
  return count > 0;
}

// ── Notifications cross-serveur vers le serveur staff ──────

export type StaffNotifyKind = 'modlog' | 'sanctionReport' | 'internalReport' | 'recruitment' | 'offboarding' | 'onboardingInvite';

const NOTIFY_KIND_TO_FIELD: Record<StaffNotifyKind, keyof StaffServerLink> = {
  modlog: 'modlogMirrorChannelId',
  sanctionReport: 'sanctionReportChannelId',
  internalReport: 'internalReportChannelId',
  recruitment: 'recruitmentAlertChannelId',
  offboarding: 'offboardingAlertChannelId',
  onboardingInvite: 'onboardingInviteChannelId',
};

/**
 * Partie pure de la résolution : sélectionne le premier lien actif côté serveur principal
 * dont le salon correspondant au kind est configuré. Testable sans Discord.
 */
export function resolveStaffNotifyChannelId(
  links: StaffServerLink[],
  mainGuildId: string,
  kind: StaffNotifyKind,
): { staffGuildId: string; channelId: string } | null {
  const field = NOTIFY_KIND_TO_FIELD[kind];
  for (const link of links) {
    if (!link.enabled || link.mainGuildId !== mainGuildId) continue;
    const channelId = link[field];
    if (typeof channelId === 'string' && channelId) {
      return { staffGuildId: link.staffGuildId, channelId };
    }
  }
  return null;
}

/**
 * Résout le salon texte configuré sur le serveur STAFF lié au serveur principal donné.
 * Retourne null si pas de lien actif, champ non configuré, ou salon introuvable/hors du staff.
 */
export async function getStaffServerNotifyChannel(
  client: Client,
  mainGuildId: string,
  kind: StaffNotifyKind,
): Promise<TextChannel | null> {
  const links = await getStaffLinksForGuild(mainGuildId);
  const resolved = resolveStaffNotifyChannelId(links, mainGuildId, kind);
  if (!resolved) return null;

  const channel = await client.channels.fetch(resolved.channelId).catch(() => null);
  if (!(channel instanceof TextChannel)) return null;
  if (channel.guildId !== resolved.staffGuildId) return null;

  return channel;
}

/**
 * Duplique un embed de modération sur le salon "miroir modlog" du serveur staff lié.
 * Miroir uniquement - l'envoi dans le modlog du serveur principal reste inchangé.
 */
export async function mirrorModlogToStaffServer(
  client: Client,
  mainGuildId: string,
  embed: EmbedBuilder,
): Promise<void> {
  const channel = await getStaffServerNotifyChannel(client, mainGuildId, 'modlog');
  if (!channel) return;

  const mainGuildName = client.guilds.cache.get(mainGuildId)?.name ?? mainGuildId;
  const locale = await ssLocale(client.guilds.cache.get(mainGuildId), mainGuildId);
  const mirrored = EmbedBuilder.from(embed.toJSON()).setFooter({ text: m.x9_ss_from_guild({ name: mainGuildName }, { locale }) });

  await channel.send({ embeds: [mirrored], allowedMentions: { parse: [] } }).catch(() => null);
}

/** Copie un rapport interne sur le salon dédié du serveur staff lié (rien si pas de lien ou de salon). */
export async function mirrorInternalReportToStaffServer(
  client: Client,
  mainGuildId: string,
  report: { title?: string | null; category: string; content: string; targetName: string; authorName: string },
): Promise<void> {
  const channel = await getStaffServerNotifyChannel(client, mainGuildId, 'internalReport');
  if (!channel) return;

  const mainGuildName = client.guilds.cache.get(mainGuildId)?.name ?? mainGuildId;
  const locale = await ssLocale(client.guilds.cache.get(mainGuildId), mainGuildId);
  const embed = new EmbedBuilder()
    .setTitle(m.x9_ss_report_title({ target: report.targetName }, { locale }))
    .setDescription(`${report.title ? `**${report.title}**\n` : ''}${report.content}`.slice(0, 4000))
    .setColor(COLORS.warning)
    .addFields({ name: m.x9_ss_report_category({}, { locale }), value: report.category, inline: true }, { name: m.x9_ss_report_author({}, { locale }), value: report.authorName, inline: true })
    .setFooter({ text: m.x9_ss_from_guild({ name: mainGuildName }, { locale }) })
    .setTimestamp();

  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
}

export async function listStaffServerLinks(guildId: string): Promise<StaffServerLinkWithMappings[]> {
  return prisma.staffServerLink.findMany({
    where: {
      OR: [{ mainGuildId: guildId }, { staffGuildId: guildId }],
    },
    include: { roleMappings: true },
    orderBy: { createdAt: 'desc' },
  });
}

// ── Role mapping management ─────────────────────────────────

export async function addRoleMapping(opts: {
  staffServerLinkId: string;
  staffRoleId?: string;
  mainDiscordRoleId?: string;
  staffDiscordRoleId?: string;
}): Promise<StaffServerRoleMapping> {
  const mapping = await prisma.staffServerRoleMapping.create({
    data: {
      staffServerLinkId: opts.staffServerLinkId,
      staffRoleId: opts.staffRoleId,
      mainDiscordRoleId: opts.mainDiscordRoleId,
      staffDiscordRoleId: opts.staffDiscordRoleId,
    },
  });

  const link = await prisma.staffServerLink.findUnique({ where: { id: opts.staffServerLinkId } });
  if (link) await invalidateStaffLinkCache(link);

  return mapping;
}

export async function removeRoleMapping(mappingId: string): Promise<void> {
  const mapping = await prisma.staffServerRoleMapping.findUnique({
    where: { id: mappingId },
    include: { staffServerLink: true },
  });
  if (!mapping) return;

  await prisma.staffServerRoleMapping.delete({ where: { id: mappingId } });
  await invalidateStaffLinkCache(mapping.staffServerLink);
}

// ── Role sync logic ─────────────────────────────────────────

export async function syncMemberRoles(
  member: GuildMember,
  oldRoles: string[],
  newRoles: string[],
  client: Client,
): Promise<void> {
  const guildId = member.guild.id;
  const links = await getStaffLinksForGuild(guildId);
  if (links.length === 0) return;

  const addedRoles = newRoles.filter((r) => !oldRoles.includes(r));
  const removedRoles = oldRoles.filter((r) => !newRoles.includes(r));

  if (addedRoles.length === 0 && removedRoles.length === 0) return;

  for (const link of links) {
    try {
      const isMainGuild = link.mainGuildId === guildId;
      const isStaffGuild = link.staffGuildId === guildId;
      if (!isMainGuild && !isStaffGuild) continue;

      // Cycle de vie staff : détection AVANT le fetch du membre distant - à l'onboarding,
      // le membre n'est typiquement pas encore présent sur le serveur staff.
      if (isMainGuild) {
        const transition = computeStaffRoleTransition(link, oldRoles, newRoles, true);
        if (transition === 'gained-first') {
          await sendOnboardingInvite(client, link, member).catch((err) =>
            logger.warn(TAG, `Erreur d'onboarding pour ${member.user.tag} sur link ${link.id}`, err),
          );
        } else if (transition === 'lost-all') {
          await sendOffboardingAlert(client, link, member).catch((err) =>
            logger.warn(TAG, `Erreur d'alerte offboarding pour ${member.user.tag} sur link ${link.id}`, err),
          );
        }
      }

      const shouldSync = shouldSyncFromGuild(link.syncMode, isMainGuild);
      if (!shouldSync) continue;

      const otherGuildId = isMainGuild ? link.staffGuildId : link.mainGuildId;
      const otherGuild = client.guilds.cache.get(otherGuildId);
      if (!otherGuild) continue;

      let otherMember: GuildMember | null = null;
      try {
        otherMember = await otherGuild.members.fetch(member.user.id);
      } catch {
        continue;
      }

      if (link.syncMode === 'BIDIRECTIONAL' || hasMappingsForRoles(link, addedRoles, removedRoles, isMainGuild)) {
        await applyRoleSync(link, member, otherMember, addedRoles, removedRoles, isMainGuild, client);
      }
      // En plus des rôles mappés, pas à leur place : ce sont eux qui disent qui est staff.
      if (link.simpleStaffRoleId) {
        await applySimpleStaffRole(link, member, otherMember, addedRoles, removedRoles, isMainGuild);
      }
    } catch (err) {
      logger.error(TAG, `Erreur sync rôles pour ${member.user.tag} sur link ${link.id}`, err);
    }
  }
}

// ── Cycle de vie staff (onboarding / offboarding) ───────────

/**
 * Détecte la transition de statut staff d'un membre à partir des rôles mappés du lien.
 * Fonction pure - testable sans Discord.
 */
export function computeStaffRoleTransition(
  link: StaffServerLinkWithMappings,
  oldRoles: string[],
  newRoles: string[],
  isMainGuild: boolean,
): 'gained-first' | 'lost-all' | 'none' {
  const roleField = isMainGuild ? 'mainDiscordRoleId' : 'staffDiscordRoleId';
  const staffRoleIds = new Set(
    link.roleMappings.map((m) => m[roleField]).filter(Boolean) as string[],
  );
  if (staffRoleIds.size === 0) return 'none';

  const hadAny = oldRoles.some((r) => staffRoleIds.has(r));
  const hasAny = newRoles.some((r) => staffRoleIds.has(r));

  if (!hadAny && hasAny) return 'gained-first';
  if (hadAny && !hasAny) return 'lost-all';
  return 'none';
}

/**
 * Envoie en DM une invitation au serveur staff au membre qui vient d'obtenir son premier rôle staff.
 */
async function sendOnboardingInvite(
  client: Client,
  link: StaffServerLinkWithMappings,
  member: GuildMember,
): Promise<void> {
  if (!link.onboardingInviteEnabled) return;

  const staffGuild = client.guilds.cache.get(link.staffGuildId);
  if (!staffGuild) return;

  // Déjà membre du serveur staff → rien à faire
  const existing = await staffGuild.members.fetch(member.user.id).catch(() => null);
  if (existing) return;

  // Anti-doublon (Discord peut émettre plusieurs updates de rôles rapprochés)
  const dedupeKey = `staffserver:onboard:${link.id}:${member.user.id}`;
  if (await cache.get(dedupeKey)) return;
  await cache.set(dedupeKey, true, 3600);

  // Salon source de l'invitation : configuré, sinon rules/system, sinon premier salon texte invitable
  let inviteChannel: TextChannel | null = null;
  if (link.onboardingInviteChannelId) {
    const ch = staffGuild.channels.cache.get(link.onboardingInviteChannelId);
    if (ch instanceof TextChannel) inviteChannel = ch;
  }
  if (!inviteChannel) {
    const fallback = staffGuild.rulesChannel
      ?? staffGuild.systemChannel
      ?? staffGuild.channels.cache.find(
        (c): c is TextChannel =>
          c instanceof TextChannel &&
          !!staffGuild.members.me &&
          c.permissionsFor(staffGuild.members.me).has(PermissionFlagsBits.CreateInstantInvite),
      );
    if (fallback instanceof TextChannel) inviteChannel = fallback;
  }
  if (!inviteChannel) {
    logger.warn(TAG, `Onboarding: aucun salon invitable trouvé sur ${staffGuild.name} pour ${member.user.tag}`);
    return;
  }

  const locale = await ssLocale(member.guild);
  const invite = await inviteChannel.createInvite({
    maxAge: 7 * 24 * 60 * 60,
    maxUses: 1,
    unique: true,
    reason: m.x9_ss_invite_reason({}, { locale }),
  }).catch(() => null);
  if (!invite) return;

  // Provenance = le serveur principal d'où vient le staff onboardé.
  await recordBotInvite(invite, INVITE_SOURCE.staffOnboarding(member.guild.name));

  const { notify } = await import('../notifications/notifyService.js');
  const dmSent = await notify({
    guildId: member.guild.id,
    userId: member.id,
    kind: 'staff.staff_server_invite',
    title: m.x9_ss_welcome_title({ guild: member.guild.name }, { locale }),
    message: m.x9_ss_welcome_message({ url: invite.url }, { locale }),
    severity: 'SUCCESS',
    link: invite.url,
  }).then((r) => r.dm === 'sent').catch(() => false);

  const logChannel = await resolveLogChannel(member.guild, link.mainLogChannelId, TAG);
  if (logChannel) {
    await logChannel.send({
      content: dmSent
        ? m.x9_ss_invite_sent({ tag: member.user.tag, id: member.user.id }, { locale })
        : m.x9_ss_invite_failed({ tag: member.user.tag, id: member.user.id, url: invite.url }, { locale }),
      allowedMentions: { parse: [] },
    }).catch(() => null);
  } else if (!dmSent) {
    logger.warn(TAG, `Onboarding: DM fermés pour ${member.user.tag}, invitation non délivrée (${invite.url})`);
  }
}

/**
 * Poste une alerte sur le serveur staff quand un membre perd tous ses rôles staff,
 * avec boutons d'expulsion (jamais d'auto-kick).
 */
async function sendOffboardingAlert(
  client: Client,
  link: StaffServerLinkWithMappings,
  member: GuildMember,
): Promise<void> {
  const channel = await getStaffServerNotifyChannel(client, link.mainGuildId, 'offboarding');
  if (!channel) return;

  const staffGuild = client.guilds.cache.get(link.staffGuildId);
  if (!staffGuild) return;

  // Si la personne n'est pas sur le serveur staff, aucune action n'est nécessaire
  const staffMember = await staffGuild.members.fetch(member.user.id).catch(() => null);
  if (!staffMember) return;

  const locale = await ssLocale(staffGuild);
  const embed = new EmbedBuilder()
    .setTitle(m.x9_ss_offboard_title({}, { locale }))
    .setDescription(m.x9_ss_offboard_desc({ tag: member.user.tag, id: member.user.id, guild: member.guild.name }, { locale }))
    .setColor(COLORS.warning)
    .setTimestamp();

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`staffserver:kick:${link.id}:${member.user.id}`)
      .setLabel(m.x9_ss_btn_kick({}, { locale }))
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`staffserver:keep:${link.id}:${member.user.id}`)
      .setLabel(m.x9_ss_btn_keep({}, { locale }))
      .setStyle(ButtonStyle.Secondary),
  );

  await channel.send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } }).catch(() => null);
}

/**
 * Gère les boutons `staffserver:*` (offboarding). Confirmation en deux temps, jamais d'auto-kick.
 */
export async function handleStaffServerButton(
  client: Client,
  customId: string,
  interaction: ButtonInteraction,
): Promise<void> {
  const [, action, linkId, userId] = customId.split(':');
  if (!action || !linkId || !userId) return;
  const locale = await ssLocale(interaction.guild, interaction.guildId ?? undefined);

  const link = await prisma.staffServerLink.findUnique({ where: { id: linkId } });
  if (!link) {
    await interaction.reply({ content: m.x9_ss_err_link_not_found({}, { locale }), flags: [MessageFlags.Ephemeral] }).catch(() => null);
    return;
  }

  // Le bouton ne vit que sur le serveur staff
  if (interaction.guildId !== link.staffGuildId) {
    await interaction.reply({ content: m.x9_ss_err_wrong_guild({}, { locale }), flags: [MessageFlags.Ephemeral] }).catch(() => null);
    return;
  }

  if (!interaction.memberPermissions?.has(PermissionFlagsBits.KickMembers)) {
    await interaction.reply({ content: m.x9_ss_err_no_perm({}, { locale }), flags: [MessageFlags.Ephemeral] }).catch(() => null);
    return;
  }

  if (action === 'keep') {
    await interaction.deferUpdate().catch(() => null);
    await freezeMessage(interaction.message, `-# ${m.x9_ss_footer_kept({ tag: interaction.user.tag }, { locale })}`);
    return;
  }

  if (action === 'kick') {
    // Premier clic : demander confirmation sur le message d'origine
    const confirmRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`staffserver:kickconfirm:${linkId}:${userId}`)
        .setLabel(m.x9_ss_btn_kick_confirm({}, { locale }))
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`staffserver:keep:${linkId}:${userId}`)
        .setLabel(m.x9_ss_btn_cancel({}, { locale }))
        .setStyle(ButtonStyle.Secondary),
    );
    // Un message V2 n'est fait que de composants : ne renvoyer que les boutons l'effacerait.
    const payload = messageEstV2(interaction.message)
      ? { components: [...contentWithoutRows(interaction.message), confirmRow.toJSON()], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }
      : { components: [confirmRow] };
    await interaction.update(payload as InteractionUpdateOptions).catch(() => null);
    return;
  }

  if (action === 'kickconfirm') {
    const staffGuild = client.guilds.cache.get(link.staffGuildId);
    if (!staffGuild) {
      await interaction.reply({ content: m.x9_ss_err_staff_guild({}, { locale }), flags: [MessageFlags.Ephemeral] }).catch(() => null);
      return;
    }

    await interaction.deferUpdate().catch(() => null);
    const kicked = await staffGuild.members
      .kick(userId, m.x9_ss_kick_reason({ tag: interaction.user.tag }, { locale }))
      .then(() => true)
      .catch(() => false);

    await freezeMessage(interaction.message, `-# ${kicked
      ? m.x9_ss_footer_kicked({ tag: interaction.user.tag }, { locale })
      : m.x9_ss_footer_kick_failed({ tag: interaction.user.tag }, { locale })}`);
  }
}

function shouldSyncFromGuild(syncMode: string, isMainGuild: boolean): boolean {
  if (syncMode === 'BIDIRECTIONAL') return true;
  if (syncMode === 'MAIN_TO_STAFF' && isMainGuild) return true;
  if (syncMode === 'STAFF_TO_MAIN' && !isMainGuild) return true;
  return false;
}

function hasMappingsForRoles(
  link: StaffServerLinkWithMappings,
  addedRoles: string[],
  removedRoles: string[],
  isMainGuild: boolean,
): boolean {
  const changedRoles = [...addedRoles, ...removedRoles];
  const roleField = isMainGuild ? 'mainDiscordRoleId' : 'staffDiscordRoleId';

  return link.roleMappings.some((m) => {
    const mappedRoleId = m[roleField];
    return mappedRoleId && changedRoles.includes(mappedRoleId);
  });
}

async function applyRoleSync(
  link: StaffServerLinkWithMappings,
  sourceMember: GuildMember,
  targetMember: GuildMember,
  addedRoles: string[],
  removedRoles: string[],
  sourceIsMain: boolean,
  client: Client,
): Promise<void> {
  const sourceField = sourceIsMain ? 'mainDiscordRoleId' : 'staffDiscordRoleId';
  const targetField = sourceIsMain ? 'staffDiscordRoleId' : 'mainDiscordRoleId';

  const rolesToAdd: string[] = [];
  const rolesToRemove: string[] = [];

  for (const mapping of link.roleMappings) {
    const sourceRoleId = mapping[sourceField];
    const targetRoleId = mapping[targetField];
    if (!sourceRoleId || !targetRoleId) continue;

    if (addedRoles.includes(sourceRoleId)) {
      rolesToAdd.push(targetRoleId);
    }
    if (removedRoles.includes(sourceRoleId)) {
      rolesToRemove.push(targetRoleId);
    }
  }

  const actions: string[] = [];
  const locale = await ssLocale(targetMember.guild);

  for (const roleId of rolesToAdd) {
    const role = targetMember.guild.roles.cache.get(roleId);
    if (role && isAutoGrantableRole(role) && !targetMember.roles.cache.has(roleId)) {
      await targetMember.roles.add(role, m.x9_ss_reason_auto_sync({}, { locale }))
        .then(() => actions.push(m.x9_ss_action_role_added({ name: role.name }, { locale })))
        .catch((err) => logger.warn(TAG, `Impossible d'ajouter le rôle ${roleId} à ${targetMember.user.tag}`, err));
    }
  }

  for (const roleId of rolesToRemove) {
    const role = targetMember.guild.roles.cache.get(roleId);
    if (role && targetMember.roles.cache.has(roleId)) {
      await targetMember.roles.remove(role, m.x9_ss_reason_auto_sync({}, { locale }))
        .then(() => actions.push(m.x9_ss_action_role_removed({ name: role.name }, { locale })))
        .catch((err) => logger.warn(TAG, `Impossible de retirer le rôle ${roleId} à ${targetMember.user.tag}`, err));
    }
  }

  if (actions.length > 0) {
    await sendSyncLog(link, sourceMember, targetMember, actions, sourceIsMain, client);
  }
}

async function applySimpleStaffRole(
  link: StaffServerLinkWithMappings,
  sourceMember: GuildMember,
  targetMember: GuildMember,
  addedRoles: string[],
  removedRoles: string[],
  sourceIsMain: boolean,
): Promise<void> {
  if (!link.simpleStaffRoleId) return;

  const sourceField = sourceIsMain ? 'mainDiscordRoleId' : 'staffDiscordRoleId';

  const staffSourceRoleIds = link.roleMappings
    .map((m) => m[sourceField])
    .filter(Boolean) as string[];

  const hasAnyStaffRole = sourceMember.roles.cache.some((r) => staffSourceRoleIds.includes(r.id));

  const destGuild = targetMember.guild;

  if (sourceIsMain && link.syncMode === 'MAIN_TO_STAFF') {
    const simpleRole = destGuild.roles.cache.get(link.simpleStaffRoleId);
    if (!simpleRole) return;
    const locale = await ssLocale(destGuild);

    if (hasAnyStaffRole && isAutoGrantableRole(simpleRole) && !targetMember.roles.cache.has(simpleRole.id)) {
      await targetMember.roles.add(simpleRole, m.x9_ss_reason_simple_add({}, { locale })).catch(() => null);
    } else if (!hasAnyStaffRole && targetMember.roles.cache.has(simpleRole.id)) {
      await targetMember.roles.remove(simpleRole, m.x9_ss_reason_simple_remove({}, { locale })).catch(() => null);
    }
  }
}

// ── Logging ─────────────────────────────────────────────────

async function sendSyncLog(
  link: StaffServerLinkWithMappings,
  sourceMember: GuildMember,
  targetMember: GuildMember,
  actions: string[],
  sourceIsMain: boolean,
  client: Client,
): Promise<void> {
  const locale = await ssLocale(sourceMember.guild);
  const embed = new EmbedBuilder()
    .setColor(COLORS.info)
    .setAuthor({
      name: m.x9_ss_synclog_author({ name: sourceMember.user.displayName || sourceMember.user.username }, { locale }),
      iconURL: sourceMember.user.displayAvatarURL(),
    })
    .setDescription(
      m.x9_ss_synclog_desc({ tag: sourceMember.user.tag, id: sourceMember.user.id, source: sourceMember.guild.name, target: targetMember.guild.name, actions: actions.join('\n') }, { locale }),
    )
    .setTimestamp()
    .setFooter({ text: `StaffServer Link • ${link.syncMode}` });

  const logChannelIds = [link.mainLogChannelId, link.staffLogChannelId].filter(Boolean) as string[];

  for (const channelId of logChannelIds) {
    try {
      for (const guild of client.guilds.cache.values()) {
        const channel = guild.channels.cache.get(channelId);
        if (channel instanceof TextChannel) {
          await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
          break;
        }
      }
    } catch {
      // Silent - log channel might not be accessible
    }
  }
}

// ── Auto-setup role mappings on link creation ──────────────

export async function autoSetupRoleMappings(
  link: StaffServerLink,
  client: Client,
): Promise<{ created: number; matched: number; failed: number }> {
  const mainGuild = client.guilds.cache.get(link.mainGuildId);
  const staffGuild = client.guilds.cache.get(link.staffGuildId);
  if (!mainGuild || !staffGuild) return { created: 0, matched: 0, failed: 0 };

  const staffRoles = await prisma.staffRole.findMany({
    where: {
      guildId: link.mainGuildId,
      enabled: true,
      ...(link.hierarchyId ? { hierarchyId: link.hierarchyId } : {}),
    },
    orderBy: { sortOrder: 'asc' },
  });

  let created = 0;
  let matched = 0;
  let failed = 0;

  for (const staffRole of staffRoles) {
    if (!staffRole.discordRoleId) continue;

    const mainDiscordRole = mainGuild.roles.cache.get(staffRole.discordRoleId);
    if (!mainDiscordRole) continue;

    try {
      let targetDiscordRoleId: string;

      const existingRole = staffGuild.roles.cache.find(
        (r) => r.name.toLowerCase() === mainDiscordRole.name.toLowerCase() && !r.managed,
      );

      if (existingRole) {
        targetDiscordRoleId = existingRole.id;
        matched++;
      } else {
        const newRole = await staffGuild.roles.create({
          name: mainDiscordRole.name,
          color: mainDiscordRole.color,
          hoist: mainDiscordRole.hoist,
          mentionable: mainDiscordRole.mentionable,
          reason: m.x9_ss_reason_autocreate({}, { locale: await ssLocale(staffGuild) }),
        });
        targetDiscordRoleId = newRole.id;
        created++;
      }

      const existingMapping = await prisma.staffServerRoleMapping.findFirst({
        where: {
          staffServerLinkId: link.id,
          staffRoleId: staffRole.id,
        },
      });

      if (!existingMapping) {
        await prisma.staffServerRoleMapping.create({
          data: {
            staffServerLinkId: link.id,
            staffRoleId: staffRole.id,
            mainDiscordRoleId: staffRole.discordRoleId,
            staffDiscordRoleId: targetDiscordRoleId,
          },
        });
      }
    } catch (err) {
      logger.warn(TAG, `Impossible de mapper le rôle "${mainDiscordRole.name}" sur ${staffGuild.name}`, err);
      failed++;
    }
  }

  await invalidateStaffLinkCache(link);
  return { created, matched, failed };
}

// ── Member join sync ───────────────────────────────────────

export async function syncMemberOnJoin(
  member: GuildMember,
  client: Client,
): Promise<void> {
  const guildId = member.guild.id;
  const links = await getStaffLinksForGuild(guildId);
  if (links.length === 0) return;

  for (const link of links) {
    try {
      const isMainGuild = link.mainGuildId === guildId;
      const isStaffGuild = link.staffGuildId === guildId;
      if (!isMainGuild && !isStaffGuild) continue;

      const otherGuildId = isMainGuild ? link.staffGuildId : link.mainGuildId;
      const otherGuild = client.guilds.cache.get(otherGuildId);
      if (!otherGuild) continue;

      let otherMember: GuildMember | null = null;
      try {
        otherMember = await otherGuild.members.fetch(member.user.id);
      } catch {
        continue;
      }

      const sourceField = isMainGuild ? 'staffDiscordRoleId' : 'mainDiscordRoleId';
      const targetField = isMainGuild ? 'mainDiscordRoleId' : 'staffDiscordRoleId';

      if (!shouldSyncFromGuild(link.syncMode, !isMainGuild)) continue;

      for (const mapping of link.roleMappings) {
        const sourceRoleId = mapping[sourceField];
        const targetRoleId = mapping[targetField];
        if (!sourceRoleId || !targetRoleId) continue;

        if (otherMember.roles.cache.has(sourceRoleId)) {
          const role = member.guild.roles.cache.get(targetRoleId);
          if (role && isAutoGrantableRole(role) && !member.roles.cache.has(targetRoleId)) {
            await member.roles.add(role, m.x9_ss_reason_sync_join({}, { locale: await ssLocale(member.guild) })).catch((err) =>
              logger.warn(TAG, `Impossible d'ajouter le rôle ${targetRoleId} à ${member.user.tag} à l'arrivée`, err),
            );
          }
        }
      }

      if (link.simpleStaffRoleId && link.syncMode !== 'BIDIRECTIONAL') {
        const otherRoleIds = link.roleMappings
          .map((m) => m[sourceField])
          .filter(Boolean) as string[];
        const hasAnyStaffRole = otherMember.roles.cache.some((r) => otherRoleIds.includes(r.id));

        if (hasAnyStaffRole) {
          const simpleRole = member.guild.roles.cache.get(link.simpleStaffRoleId);
          if (simpleRole && isAutoGrantableRole(simpleRole) && !member.roles.cache.has(simpleRole.id)) {
            await member.roles.add(simpleRole, m.x9_ss_reason_simple_join({}, { locale: await ssLocale(member.guild) })).catch(() => null);
          }
        }
      }
    } catch (err) {
      logger.error(TAG, `Erreur sync à l'arrivée pour ${member.user.tag} sur link ${link.id}`, err);
    }
  }
}

// ── Full sync (manual trigger) ──────────────────────────────

const runningFullSyncs = new Map<string, Promise<{ synced: number; errors: number }>>();

/** Un second clic (après un timeout côté dashboard) rejoint la synchro en cours au lieu d'en lancer une autre. */
export function fullSyncStaffRoles(linkId: string, client: Client): Promise<{ synced: number; errors: number }> {
  let running = runningFullSyncs.get(linkId);
  if (!running) {
    running = runFullSync(linkId, client).finally(() => runningFullSyncs.delete(linkId));
    runningFullSyncs.set(linkId, running);
  }
  return running;
}

async function runFullSync(linkId: string, client: Client): Promise<{ synced: number; errors: number }> {
  const link = await prisma.staffServerLink.findUnique({
    where: { id: linkId },
    include: { roleMappings: true },
  });

  if (!link) return { synced: 0, errors: 0 };

  const mainGuild = client.guilds.cache.get(link.mainGuildId);
  const staffGuild = client.guilds.cache.get(link.staffGuildId);
  if (!mainGuild || !staffGuild) return { synced: 0, errors: 0 };

  const sourceGuild = link.syncMode === 'STAFF_TO_MAIN' ? staffGuild : mainGuild;
  const targetGuild = link.syncMode === 'STAFF_TO_MAIN' ? mainGuild : staffGuild;
  const sourceIsMain = link.syncMode !== 'STAFF_TO_MAIN';

  const sourceField = sourceIsMain ? 'mainDiscordRoleId' : 'staffDiscordRoleId';
  const targetField = sourceIsMain ? 'staffDiscordRoleId' : 'mainDiscordRoleId';

  let synced = 0;
  let errors = 0;
  const fullSyncReason = m.x9_ss_reason_full_sync({}, { locale: await ssLocale(targetGuild) });

  // Une seule requête par serveur : un fetch par membre dépassait le délai du dashboard.
  const sourceMembers = await fetchAllMembers(sourceGuild);
  const targetMembers = await fetchAllMembers(targetGuild);

  for (const [userId, sourceMember] of sourceMembers) {
    if (sourceMember.user.bot) continue;

    try {
      const targetMember = targetMembers.get(userId);
      if (!targetMember) continue;

      for (const mapping of link.roleMappings) {
        const sourceRoleId = mapping[sourceField];
        const targetRoleId = mapping[targetField];
        if (!sourceRoleId || !targetRoleId) continue;

        const hasSourceRole = sourceMember.roles.cache.has(sourceRoleId);
        const hasTargetRole = targetMember.roles.cache.has(targetRoleId);

        if (hasSourceRole && !hasTargetRole) {
          const role = targetGuild.roles.cache.get(targetRoleId);
          if (role && isAutoGrantableRole(role)) {
            await targetMember.roles.add(role, fullSyncReason);
            synced++;
          }
        } else if (!hasSourceRole && hasTargetRole) {
          const role = targetGuild.roles.cache.get(targetRoleId);
          if (role) {
            await targetMember.roles.remove(role, fullSyncReason);
            synced++;
          }
        }
      }

      if (link.simpleStaffRoleId && link.syncMode !== 'BIDIRECTIONAL') {
        const staffRoleIds = link.roleMappings.map((m) => m[sourceField]).filter(Boolean) as string[];
        const hasAnyStaffRole = sourceMember.roles.cache.some((r) => staffRoleIds.includes(r.id));
        const simpleRole = targetGuild.roles.cache.get(link.simpleStaffRoleId);

        if (simpleRole) {
          if (hasAnyStaffRole && isAutoGrantableRole(simpleRole) && !targetMember.roles.cache.has(simpleRole.id)) {
            await targetMember.roles.add(simpleRole, fullSyncReason);
            synced++;
          } else if (!hasAnyStaffRole && targetMember.roles.cache.has(simpleRole.id)) {
            await targetMember.roles.remove(simpleRole, fullSyncReason);
            synced++;
          }
        }
      }
    } catch (err) {
      errors++;
      logger.warn(TAG, `Erreur sync complète pour ${userId}`, err);
    }
  }

  return { synced, errors };
}
