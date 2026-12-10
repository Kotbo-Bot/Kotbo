/**
 * Serveurs proposés dans l'espace membre (`/me`). Un serveur n'y apparaît que si le
 * module concerné y tourne et si la personne en est encore membre : l'identifiant vient
 * de l'URL ou de la base, il ne vaut pas preuve d'appartenance.
 */
import { Routes, type Client } from 'discord.js';
import { isModuleEnabled } from './moduleGate.js';
import { isDomainOnlyElsewhere, isOutOfDomainScope } from '../system/customDomain.js';

export interface MemberSpaceGuild {
  guildId: string;
  guildName: string;
  guildIconUrl: string | null;
}

/** `null` : ce serveur n'est pas proposé à cette personne pour ce module. */
export async function resolveMemberSpaceGuild(client: Client, userId: string, guildId: string, moduleKey: string): Promise<MemberSpaceGuild | null> {
  if (!/^\d{17,20}$/.test(guildId) || isOutOfDomainScope(guildId) || isDomainOnlyElsewhere(guildId)) return null;
  if (!(await isModuleEnabled(guildId, moduleKey))) return null;

  try {
    const local = client.guilds.cache.get(guildId);
    if (local) {
      await local.members.fetch(userId);
      return { guildId, guildName: local.name, guildIconUrl: local.iconURL({ size: 64, extension: 'png' }) };
    }
    // Serveur d'un autre fragment : Discord répond par REST.
    await client.rest.get(Routes.guildMember(guildId, userId));
    const remote = (await client.rest.get(Routes.guild(guildId))) as { name: string; icon: string | null };
    return { guildId, guildName: remote.name, guildIconUrl: remote.icon ? client.rest.cdn.icon(guildId, remote.icon, { size: 64, extension: 'png' }) : null };
  } catch {
    return null;
  }
}
