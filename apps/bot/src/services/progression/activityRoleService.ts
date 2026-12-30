/**
 * Rôles d'activité : un rôle suit les membres qui dépassent un seuil de messages
 * ou de minutes vocales sur les N derniers jours.
 */
import { Events, PermissionFlagsBits, type Client, type Guild, type Role } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { fetchAllMembers } from '../../utils/discord.js';
import { dangerousIn } from '../moderation/dangerousPermissions.js';
import { isAnalyticsCollectionEnabled } from '../analytics/analyticsConsent.js';
import { shiftDateKey } from '../analytics/dateKeys.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { isInstanceBlocked } from '../system/instanceBlock.js';

export type ActivityMetric = 'messages' | 'voice';
export interface ActivityRule {
  roleId: string;
  metric: ActivityMetric;
  threshold: number;
  periodDays: number;
  removeInactive: boolean;
}

export const MAX_ACTIVITY_ROLES = 25;
const INTERVAL_MS = 3 * 60 * 60 * 1000;
// shortcut: 300 changements par rôle et par passage (le reste au suivant) ; une file dédiée si un très grand serveur traîne.
const MAX_CHANGES = 300;

export function diffActivityRole(
  members: { id: string; bot: boolean; hasRole: boolean }[],
  qualified: ReadonlySet<string>,
  canRemove: boolean,
): { add: string[]; remove: string[] } {
  const add: string[] = [];
  const remove: string[] = [];
  for (const member of members) {
    if (member.bot) continue;
    if (qualified.has(member.id)) {
      if (!member.hasRole) add.push(member.id);
    } else if (member.hasRole && canRemove) {
      remove.push(member.id);
    }
  }
  return { add, remove };
}

/** Rôle que le bot peut distribuer tout seul sans risque. */
export function isSafeActivityRole(role: Role): boolean {
  return role.id !== role.guild.id && !role.managed && role.editable && dangerousIn(role.permissions).length === 0;
}

export async function computeActivityRole(guild: Guild, rule: ActivityRule) {
  if (!(await isAnalyticsCollectionEnabled(guild.id))) return { add: [], remove: [] };
  const since = shiftDateKey(-(rule.periodDays - 1));
  const field = rule.metric === 'voice' ? 'voiceMinutes' : 'messagesCount';
  const [totals, oldest, members] = await Promise.all([
    prisma.memberDailyStat.groupBy({
      by: ['userId'],
      where: { guildId: guild.id, dateKey: { gte: since } },
      _sum: { messagesCount: true, voiceMinutes: true },
    }),
    prisma.guildDailyStat.findFirst({ where: { guildId: guild.id }, orderBy: { dateKey: 'asc' }, select: { dateKey: true } }),
    fetchAllMembers(guild),
  ]);
  const qualified = new Set(totals.filter((row) => (row._sum[field] ?? 0) >= rule.threshold).map((row) => row.userId));
  // Retirer exige des données couvrant toute la période : un bot fraîchement ajouté
  // (ou des stats vides) dépouillerait sinon tous les porteurs du rôle.
  const canRemove = rule.removeInactive && totals.length > 0 && Boolean(oldest && oldest.dateKey <= since);
  return diffActivityRole(
    members.map((member) => ({ id: member.id, bot: member.user.bot, hasRole: member.roles.cache.has(rule.roleId) })),
    qualified,
    canRemove,
  );
}

export async function runActivityRoles(guild: Guild): Promise<void> {
  if (!(await isModuleEnabled(guild.id, 'reaction_roles'))) return;
  const rules = await prisma.activityRole.findMany({ where: { guildId: guild.id } });
  if (!rules.length || !guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles)) return;
  for (const rule of rules) {
    const role = guild.roles.cache.get(rule.roleId);
    if (!role || !isSafeActivityRole(role)) continue;
    const { add, remove } = await computeActivityRole(guild, { ...rule, metric: rule.metric as ActivityMetric });
    const changes = [...add.map((id) => ['add', id] as const), ...remove.map((id) => ['remove', id] as const)];
    for (const [action, userId] of changes.slice(0, MAX_CHANGES)) {
      await guild.members[action === 'add' ? 'addRole' : 'removeRole']({ user: userId, role, reason: 'Kotbo : rôle d’activité' })
        .catch((err: unknown) => logger.warn('ActivityRoles', `Rôle ${role.id} non mis à jour pour ${userId} (${guild.id}) :`, err));
    }
  }
}

export function registerActivityRoleScheduler(client: Client): void {
  let running = false;
  const pass = async () => {
    if (running || isInstanceBlocked()) return;
    running = true;
    try {
      const rows = await prisma.activityRole.findMany({ distinct: ['guildId'], select: { guildId: true } });
      for (const { guildId } of rows) {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) continue;
        await runActivityRoles(guild).catch((err) => logger.error('ActivityRoles', `Passage en échec (${guildId}) :`, err));
      }
    } finally {
      running = false;
    }
  };
  const start = () => {
    setInterval(() => void pass().catch((err) => logger.error('ActivityRoles', 'Passage en échec :', err)), INTERVAL_MS).unref();
  };
  // Enregistré pendant `ClientReady`, émis une seule fois : l'attendre ne démarrerait jamais.
  if (client.isReady()) start();
  else client.once(Events.ClientReady, start);
}
