/**
 * Annulation ciblée : lit le journal d'audit à la demande (rien n'est stocké),
 * complète les suppressions depuis la dernière sauvegarde et applique les actions
 * de revertPlan une par une.
 */
import { AuditLogEvent, DiscordAPIError, PermissionFlagsBits, Routes, type Guild, type GuildAuditLogsEntry } from 'discord.js';
import { REVERT_WINDOW_DAYS, type RecentChange, type RevertJob, type RevertPreview } from '@kotbo/contracts';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { pushAudit } from '../../api/shared.js';
import { getGuildPlan } from './planService.js';
import { lockGuildRestore } from './restoreService.js';
import { isAdminLockBypassed } from '../moderation/adminLockService.js';
import { getOrCreateAutoModConfig } from '../moderation/autoModService.js';
import type { BackupData } from './backupService.js';
import {
  KINDS, blockReason, isRevertible, planRevert, previewLines, rolesIn,
  type AuditEntry, type Overwrite, type Requester, type RevertAction,
} from './revertPlan.js';

/** shortcut : 1000 entrées lues par type d'action ; paginer côté client si un serveur dépasse. */
const MAX_PAGES = 10;
const MAX_FAILURES = 100;

type LoadedEntry = AuditEntry & { view: RecentChange };

export async function revertWindowDays(guildId: string): Promise<number> {
  return (await getGuildPlan(guildId)) === 'FREE' ? REVERT_WINDOW_DAYS.free : REVERT_WINDOW_DAYS.paid;
}

function load(guild: Guild, entry: GuildAuditLogsEntry): LoadedEntry {
  const changes = entry.changes as AuditEntry['changes'];
  const targetId = String(entry.targetId);
  const rawExtra = entry.extra as unknown as { id?: string; type?: unknown; name?: string; displayName?: string; user?: unknown } | null;
  const isOverwrite = entry.action === AuditLogEvent.ChannelOverwriteCreate
    || entry.action === AuditLogEvent.ChannelOverwriteUpdate
    || entry.action === AuditLogEvent.ChannelOverwriteDelete;
  const extra = isOverwrite && rawExtra?.id
    ? { id: rawExtra.id, type: (Number(rawExtra.type) === 1 || rawExtra.user ? 1 : 0) as 0 | 1 }
    : undefined;
  const base: AuditEntry = { id: entry.id, action: entry.action, targetId, changes, extra };

  const loggedName = changes.find((c) => c.key === 'name');
  const target = entry.target as unknown as { username?: string; name?: string } | null;
  const targetName = guild.channels.cache.get(targetId)?.name
    ?? guild.roles.cache.get(targetId)?.name
    ?? target?.username
    ?? String(loggedName?.new ?? loggedName?.old ?? target?.name ?? targetId);
  const detail = extra
    ? [rawExtra?.displayName ?? rawExtra?.name ?? guild.roles.cache.get(extra.id)?.name ?? extra.id]
    : [...rolesIn(base, '$add').map((r) => `+${r.name}`), ...rolesIn(base, '$remove').map((r) => `-${r.name}`)];

  return {
    ...base,
    view: {
      id: entry.id,
      kind: KINDS[entry.action]!,
      at: new Date(entry.createdTimestamp).toISOString(),
      authorId: entry.executorId,
      targetName,
      detail,
    },
  };
}

/** Changements annulables de la fenêtre, du plus récent au plus ancien. */
export async function readRecentChanges(guild: Guild) {
  const windowDays = await revertWindowDays(guild.id);
  const since = Date.now() - windowDays * 86_400_000;
  const entries: LoadedEntry[] = [];
  const authors = new Map<string, string>();
  let truncated = false;

  for (const type of Object.keys(KINDS).map(Number) as AuditLogEvent[]) {
    let before: string | undefined;
    for (let page = 0; ; page++) {
      if (page === MAX_PAGES) { truncated = true; break; }
      const batch = [...(await guild.fetchAuditLogs({ type, limit: 100, before })).entries.values()];
      for (const entry of batch) {
        if (entry.createdTimestamp < since) continue;
        const loaded = load(guild, entry);
        if (!isRevertible(loaded)) continue;
        entries.push(loaded);
        if (entry.executorId) authors.set(entry.executorId, entry.executor?.username ?? entry.executorId);
      }
      const oldest = batch.at(-1);
      if (!oldest || batch.length < 100 || oldest.createdTimestamp < since) break;
      before = oldest.id;
    }
  }

  entries.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? 1 : -1));
  return { entries, authors: [...authors].map(([id, name]) => ({ id, name })), windowDays, truncated };
}

/** Propriétaire ou Administrateur, relu sur Discord : l'accès dashboard ne suffit pas. */
export async function resolveRequester(guild: Guild, userId: string) {
  const member = await guild.members.fetch({ user: userId, force: true }).catch(() => null);
  const isOwner = guild.ownerId === userId;
  if (!member || (!isOwner && !member.permissions.has(PermissionFlagsBits.Administrator))) return null;
  const settings = await prisma.guild.findUnique({ where: { id: guild.id }, select: { revertAdminsAllowed: true } });
  const adminsAllowed = settings?.revertAdminsAllowed ?? false;
  return { member, isOwner, adminsAllowed, canExecute: isOwner || adminsAllowed };
}

/** Relit les entrées demandées et recalcule tout : le client n'envoie que des identifiants. */
async function prepare(guild: Guild, userId: string, entryIds: string[]) {
  const who = await resolveRequester(guild, userId);
  if (!who) return null;
  const wanted = new Set(entryIds);
  const selected = (await readRecentChanges(guild)).entries.filter((e) => wanted.has(e.id));

  // La sauvegarde doit précéder les suppressions : après, elle ne contient plus l'élément.
  const firstDeletion = selected
    .filter((e) => e.action === AuditLogEvent.ChannelDelete || e.action === AuditLogEvent.RoleDelete)
    .at(-1);
  const backup = firstDeletion
    ? await prisma.serverBackup.findFirst({
      where: { guildId: guild.id, isPreset: false, createdAt: { lt: new Date(firstDeletion.view.at) } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, data: true },
    })
    : null;

  const actions = planRevert(selected, {
    backup: backup ? (backup.data as unknown as BackupData) : null,
    channels: new Map(guild.channels.cache.map((c) => [c.id, { name: c.name, type: c.type, parentId: c.parentId }])),
    roles: new Map(guild.roles.cache.map((r) => [r.id, { name: r.name }])),
  });
  const names = new Map(selected.map((e) => [e.targetId, e.view.targetName]));
  for (const action of actions) {
    if (action.verb === 'unban') action.name = names.get(action.userId) ?? action.userId;
  }

  const config = await getOrCreateAutoModConfig(guild.id);
  const requester: Requester = {
    isOwner: who.isOwner,
    permissions: who.member.permissions.bitfield,
    topPosition: who.member.roles.highest.position,
    canGrantAdmin: !config.adminLockEnabled || await isAdminLockBypassed(guild, userId, config.adminLockSecurityRoleIds),
  };
  const guard = {
    roles: new Map(guild.roles.cache.map((r) => [r.id, { position: r.position, permissions: r.permissions.bitfield }])),
    securityRoleIds: new Set(config.adminLockSecurityRoleIds),
    actions,
  };
  return {
    who,
    actions,
    blocked: (action: RevertAction) => blockReason(action, requester, guard),
    backupDate: backup?.createdAt.toISOString() ?? null,
    missing: wanted.size - selected.length,
  };
}

export async function previewRevert(guild: Guild, userId: string, entryIds: string[]): Promise<RevertPreview | null> {
  const plan = await prepare(guild, userId, entryIds);
  return plan && { lines: previewLines(plan.actions, plan.blocked), backupDate: plan.backupDate, missing: plan.missing };
}

const jobs = new Map<string, RevertJob>();
export const revertJob = (guildId: string): RevertJob | null => jobs.get(guildId) ?? null;

// Discord répond « introuvable » quand il n'y a plus rien à défaire.
const ALREADY_GONE = new Set([10003, 10009, 10011, 10014, 10015, 10026]);
const UNKNOWN_MEMBER = 10007;

function alreadyDone(action: RevertAction, error: unknown): boolean {
  if (!(error instanceof DiscordAPIError)) return false;
  const code = Number(error.code);
  if (code === UNKNOWN_MEMBER) return action.verb === 'add_role' || action.verb === 'remove_role';
  const removes = action.verb === 'unban' || action.verb === 'remove_role' || action.verb.startsWith('delete_')
    || (action.verb === 'permissions' && !action.state);
  return removes && ALREADY_GONE.has(code);
}

const compact = (body: Record<string, unknown>) => Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null && v !== undefined));

/** Applique une action ; `idMap` suit les identifiants des rôles et salons recréés. */
async function apply(guild: Guild, action: RevertAction, idMap: Map<string, string>, reason: string, warn: (error: unknown) => void): Promise<void> {
  const rest = guild.client.rest;
  const remap = (id: string) => idMap.get(id) ?? id;
  const created = (id: string) => [...idMap.values()].includes(id);
  // La position se règle à part : refusée, elle ne doit pas faire échouer le rôle.
  const moveRole = async (id: string, position: unknown) => {
    if (typeof position !== 'number') return;
    await rest.patch(Routes.guildRoles(guild.id), { body: [{ id, position }], reason }).catch(warn);
  };

  switch (action.verb) {
    case 'unban':
      await rest.delete(Routes.guildBan(guild.id, action.userId), { reason });
      return;
    case 'delete_channel':
      await rest.delete(Routes.channel(action.id), { reason });
      return;
    case 'delete_role':
      await rest.delete(Routes.guildRole(guild.id, action.id), { reason });
      return;
    case 'delete_webhook':
      await rest.delete(Routes.webhook(action.id), { reason });
      return;
    case 'delete_emoji':
      await rest.delete(Routes.guildEmoji(guild.id, action.id), { reason });
      return;
    case 'create_role': {
      const { position, ...body } = action.body;
      const role = await rest.post(Routes.guildRoles(guild.id), { body: compact(body), reason }) as { id: string };
      idMap.set(action.oldId, role.id);
      await moveRole(role.id, position);
      return;
    }
    case 'update_role': {
      const { position, ...body } = action.patch;
      if (Object.keys(body).length > 0) await rest.patch(Routes.guildRole(guild.id, action.id), { body, reason });
      await moveRole(action.id, position);
      return;
    }
    case 'create_channel': {
      const body = compact(action.body);
      const parent = typeof body.parent_id === 'string' ? remap(body.parent_id) : null;
      // Catégorie disparue et non recréée : le salon revient hors catégorie.
      body.parent_id = parent && (guild.channels.cache.has(parent) || created(parent)) ? parent : null;
      body.permission_overwrites = (action.body.permission_overwrites as Overwrite[])
        .map((o) => ({ ...o, id: remap(o.id) }))
        .filter((o) => o.type === 1 || guild.roles.cache.has(o.id) || created(o.id));
      const channel = await rest.post(Routes.guildChannels(guild.id), { body, reason }) as { id: string };
      idMap.set(action.oldId, channel.id);
      return;
    }
    case 'update_channel':
    case 'move_channel': {
      // Rattaché ailleurs entre-temps : on ne le déplace plus.
      if (action.verb === 'move_channel' && guild.channels.cache.get(action.id)?.parentId) return;
      const body = { ...action.patch };
      if (typeof body.parent_id === 'string') body.parent_id = remap(body.parent_id);
      await rest.patch(Routes.channel(action.id), { body, reason });
      return;
    }
    case 'permissions': {
      const channelId = remap(action.channelId);
      const targetId = remap(action.targetId);
      if (!action.state) {
        await rest.delete(Routes.channelPermission(channelId, targetId), { reason });
        return;
      }
      const channel = guild.channels.cache.get(channelId);
      const current = channel && 'permissionOverwrites' in channel ? channel.permissionOverwrites.cache.get(targetId) : undefined;
      await rest.put(Routes.channelPermission(channelId, targetId), {
        body: {
          type: action.targetType,
          allow: action.state.allow ?? current?.allow.bitfield.toString() ?? '0',
          deny: action.state.deny ?? current?.deny.bitfield.toString() ?? '0',
        },
        reason,
      });
      return;
    }
    case 'add_role':
      await rest.put(Routes.guildMemberRole(guild.id, action.userId, remap(action.roleId)), { reason });
      return;
    case 'remove_role':
      await rest.delete(Routes.guildMemberRole(guild.id, action.userId, remap(action.roleId)), { reason });
  }
}

export type StartResult = 'started' | 'forbidden' | 'busy' | 'empty';

/**
 * Lance l'annulation en arrière-plan : elle peut durer des minutes. Les appels se
 * suivent un à un, discord.js attend de lui-même les limites de l'API.
 */
export async function startRevert(guild: Guild, user: { userId: string; username?: string | null }, entryIds: string[]): Promise<StartResult> {
  // Pris avant tout `await` : un double clic ne lance pas deux annulations.
  const release = lockGuildRestore(guild.id);
  if (!release) return 'busy';
  let running = false;
  try {
    const plan = await prepare(guild, user.userId, entryIds);
    if (!plan?.who.canExecute) return 'forbidden';
    if (plan.actions.length === 0) return 'empty';

    const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
    const author = user.username || user.userId;
    const job: RevertJob = { running: true, total: plan.actions.length, done: 0, failures: [] };
    jobs.set(guild.id, job);
    const journal = (context: string, details: string) => pushAudit(guild.id, {
      channelId: null, user: author, action: 'Annulation de changements', context, module: 'Sauvegardes', eventType: 'Settings', details,
    }).catch((err) => logger.error('Revert', 'Journalisation impossible :', err));
    await journal(`${plan.actions.length} action(s)`, `${user.userId} : ${plan.actions.map((a) => `${a.verb} ${a.name}`).join(', ')}`.slice(0, 1800));

    const fail = (action: RevertAction, message: string) => {
      if (job.failures.length < MAX_FAILURES) job.failures.push({ verb: action.verb, name: action.name, message });
    };
    const blockedMessage = {
      hierarchy: () => m.revert_blocked_hierarchy({}, { locale }),
      permissions: () => m.revert_blocked_permissions({}, { locale }),
      adminLock: () => m.revert_blocked_admin_lock({}, { locale }),
    };

    running = true;
    void (async () => {
      const idMap = new Map<string, string>();
      const reason = m.revert_audit_reason({ user: author }, { locale }).slice(0, 500);
      let failed = 0;
      for (const action of plan.actions) {
        const report = (error: unknown) => fail(action, publicErrorMessage(error, m.revert_failed({}, { locale }), 'Revert'));
        const blocked = plan.blocked(action);
        try {
          if (blocked) { failed++; fail(action, blockedMessage[blocked]()); }
          else await apply(guild, action, idMap, reason, report);
        } catch (error) {
          if (!alreadyDone(action, error)) { failed++; report(error); }
        }
        job.done++;
      }
      await journal(`${job.total - failed}/${job.total}`, `${user.userId} : ${job.failures.map((f) => `${f.verb} ${f.name} (${f.message})`).join(', ')}`.slice(0, 1800));
    })()
      .catch((error) => logger.error('Revert', `Annulation interrompue sur ${guild.id} :`, error))
      .finally(() => { job.running = false; release(); });
    return 'started';
  } finally {
    if (!running) release();
  }
}
