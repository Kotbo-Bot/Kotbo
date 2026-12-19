/**
 * Serveur de support de Kotbo (`/api/admin/support-server`).
 *
 * L'accès administrateur bot est vérifié en amont par `handleAdminRoutes`.
 * Salons et rôles sont lus par l'API REST : le serveur peut vivre sur un autre shard.
 */
import { ChannelType, PermissionsBitField, Routes, type APIChannel, type APIGuildMember, type APIRole, type Client } from 'discord.js';
import type { Context } from 'hono';
import type { AuthClaims } from '../../shared.js';
import { fail, readBody, requestIp, send } from '../../hono/dashboard/kit.js';
import { recordAdminAudit } from '../../../services/system/adminAuditService.js';
import { parseSupportServerSettings } from '../../../services/system/supportServer.js';
import { loadSupportServer, premiumOwnerIds, saveSupportServer, syncSupportServer } from '../../../services/system/supportServerService.js';
import { roleGrantsAdministrator } from '../../../utils/adminLockPermissions.js';

const reply = (c: Context, status: number, data: unknown) => send(c, data, status);
/** Noms résolus au plus par liste, pour ne pas marteler Discord à chaque affichage. */
const MAX_NAMES = 200;

async function guildChoices(client: Client, guildId: string) {
  const [channels, roles, me] = (await Promise.all([
    client.rest.get(Routes.guildChannels(guildId)),
    client.rest.get(Routes.guildRoles(guildId)),
    client.rest.get(Routes.guildMember(guildId, client.user!.id)),
  ])) as [APIChannel[], APIRole[], APIGuildMember];

  const mine = roles.filter((role) => role.id === guildId || me.roles.includes(role.id));
  const highest = Math.max(0, ...mine.map((role) => role.position));
  const permissions = new PermissionsBitField(mine.reduce((bits, role) => bits | BigInt(role.permissions), 0n));
  const canManageRoles = permissions.has(PermissionsBitField.Flags.ManageRoles);

  return {
    channels: channels
      .filter((channel) => channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement)
      .map((channel) => ({ id: channel.id, name: channel.name ?? channel.id })),
    roles: roles
      .filter((role) => role.id !== guildId && !role.managed)
      .sort((a, b) => b.position - a.position)
      .map((role) => ({
        id: role.id,
        name: role.name,
        assignable: canManageRoles && role.position < highest && !roleGrantsAdministrator(BigInt(role.permissions)),
      })),
  };
}

async function named(client: Client, ids: string[]) {
  return Promise.all(
    ids.slice(0, MAX_NAMES).map(async (id) => ({
      id,
      name: await client.users.fetch(id).then((user) => user.username).catch(() => null),
    })),
  );
}

export async function handleAdminSupportServerRoutes(
  c: Context,
  parts: string[],
  url: URL,
  client: Client,
  user: AuthClaims,
): Promise<Response | null> {
  if (parts.length !== 3) return null;
  try {
    if (c.req.method === 'GET') {
      const settings = await loadSupportServer();
      const guildId = url.searchParams.get('guildId') || settings.guildId;
      const validGuild = guildId && /^\d{17,20}$/.test(guildId) ? guildId : null;
      const [choices, betaUsers, premiumOwners] = await Promise.all([
        validGuild ? guildChoices(client, validGuild).catch(() => null) : null,
        named(client, settings.betaUserIds),
        premiumOwnerIds(client).then((ids) => named(client, ids)).catch(() => null),
      ]);
      return reply(c, 200, {
        settings,
        channels: choices?.channels ?? [],
        roles: choices?.roles ?? [],
        unreachable: Boolean(validGuild) && !choices,
        betaUsers,
        premiumOwners,
      });
    }

    if (c.req.method === 'PUT') {
      const settings = parseSupportServerSettings(await readBody<unknown>(c));
      if (!settings) return reply(c, 400, { error: 'Réglage invalide : les identifiants Discord comptent 17 à 20 chiffres.' });
      if (settings.guildId) {
        const choices = await guildChoices(client, settings.guildId).catch(() => null);
        if (!choices) return reply(c, 400, { error: 'Kotbo n’a pas accès à ce serveur.' });
        if (settings.statusChannelId && !choices.channels.some((channel) => channel.id === settings.statusChannelId)) {
          return reply(c, 400, { error: 'Le salon de statut n’est pas un salon textuel de ce serveur.' });
        }
        for (const roleId of [settings.betaRoleId, settings.premiumRoleId]) {
          if (roleId && !choices.roles.some((role) => role.id === roleId && role.assignable)) {
            return reply(c, 400, {
              error: 'Kotbo ne peut pas donner ce rôle : il lui faut « Gérer les rôles », être placé au-dessus, et le rôle ne doit pas être administrateur.',
            });
          }
        }
      }
      await saveSupportServer(settings);
      await recordAdminAudit({
        action: 'support_server.update',
        summary: `Serveur de support modifié (${settings.betaUserIds.length} bêta-testeurs, ${settings.premiumUserIds.length} premium manuels)`,
        actorId: user.userId,
        ip: requestIp(c),
      });
      // Effet immédiat si ce processus porte le serveur, sinon au prochain tour.
      void syncSupportServer(client);
      return reply(c, 200, settings);
    }
    return null;
  } catch (err) {
    return fail(c, err, 'Impossible de gérer le serveur de support. Réessaie.', 'AdminAPI');
  }
}
