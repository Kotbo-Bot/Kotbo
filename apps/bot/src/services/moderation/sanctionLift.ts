/**
 * Levée d'une sanction côté Discord.
 *
 * Seul un « déjà levé » certain passe pour un succès : toute autre erreur
 * remonte, pour que l'appelant ne close pas une sanction encore en place.
 */
import { SanctionType, type Sanction } from '@prisma/client';
import { DiscordAPIError, RESTJSONErrorCodes, type Client, type Guild, type GuildMember } from 'discord.js';
import { getActiveJail, releaseJail } from './jailService.js';

const hasCode = (err: unknown, ...codes: number[]): boolean =>
  err instanceof DiscordAPIError && codes.includes(Number(err.code));

/** Le membre, ou `null` s'il a quitté le serveur. Une panne lève : elle ne prouve pas son absence. */
export async function fetchPresentMember(guild: Guild, userId: string): Promise<GuildMember | null> {
  try {
    return await guild.members.fetch(userId);
  } catch (err) {
    if (hasCode(err, RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownUser)) return null;
    throw err;
  }
}

async function isBanned(guild: Guild, userId: string): Promise<boolean> {
  try {
    await guild.bans.fetch(userId);
    return true;
  } catch (err) {
    if (hasCode(err, RESTJSONErrorCodes.UnknownBan)) return false;
    throw err;
  }
}

export async function liftBan(guild: Guild, userId: string, reason: string): Promise<void> {
  try {
    await guild.members.unban(userId, reason);
  } catch (err) {
    if (!hasCode(err, RESTJSONErrorCodes.UnknownBan)) throw err;
  }
}

/** Lève la sanction sur Discord. Rend `false` quand il n'y avait rien à lever. */
export async function liftOnDiscord(
  client: Client,
  guild: Guild,
  sanction: Pick<Sanction, 'id' | 'type' | 'targetUserId'>,
  note: string,
): Promise<boolean> {
  const { id, type, targetUserId } = sanction;
  switch (type) {
    case SanctionType.BAN:
    case SanctionType.TEMP_BAN:
      if (!(await isBanned(guild, targetUserId))) return false;
      await liftBan(guild, targetUserId, note);
      return true;

    case SanctionType.TIMEOUT: {
      const member = await fetchPresentMember(guild, targetUserId);
      if (member?.isCommunicationDisabled()) await member.timeout(null, note);
      return true;
    }

    case SanctionType.JAIL: {
      const jail = await getActiveJail(guild.id, targetUserId);
      if (jail && (!jail.sanctionId || jail.sanctionId === id)) {
        await releaseJail(client, guild.id, targetUserId, { note, auditReason: note });
      }
      return true;
    }

    default:
      return false;
  }
}
