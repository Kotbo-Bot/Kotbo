import type { BotRoleAccess } from '@kotbo/contracts';

export interface ClanRole { id: string; name: string; position?: number }
export interface ClanChannel { id: string; name: string; type?: string }

/** Un forum ou un salon média ne reçoit pas de simple message : le bot ne peut rien y publier. */
export const channelOptions = (channels: ClanChannel[]) => channels
  .filter((channel) => channel.type !== 'forum' && channel.type !== 'media')
  .map((channel) => ({ id: channel.id, name: `#${channel.name}` }));

export const roleOptions = (roles: ClanRole[]) => roles.map((role) => ({ id: role.id, name: `@${role.name}` }));

/** Ce que les onglets savent du serveur Discord. */
export interface ClanDiscord {
  roles: ClanRole[];
  channels: ClanChannel[];
  botRoleAccess: BotRoleAccess | null;
}
