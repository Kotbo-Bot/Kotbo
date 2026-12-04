/**
 * Anniversaire saisi depuis l'espace membre (`/me`). Un serveur n'y apparaît que
 * si le module y tourne et si la personne en est encore membre : l'identifiant
 * vient de l'URL, il ne vaut pas preuve d'appartenance.
 */
import { Routes, type Client } from 'discord.js';
import prisma from '../../utils/db.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { isDomainOnlyElsewhere, isOutOfDomainScope } from '../system/customDomain.js';
import { BIRTHDAY_MODULE, getBirthday } from './birthdayService.js';

export interface BirthdayGuild {
  guildId: string;
  guildName: string;
  guildIconUrl: string | null;
}

export interface MemberBirthdayEntry extends BirthdayGuild {
  birthday: { day: number; month: number; showInCalendar: boolean } | null;
}

/** `null` : ce serveur n'est pas proposé à cette personne. */
export async function resolveBirthdayGuild(client: Client, userId: string, guildId: string): Promise<BirthdayGuild | null> {
  if (!/^\d{17,20}$/.test(guildId) || isOutOfDomainScope(guildId) || isDomainOnlyElsewhere(guildId)) return null;
  if (!(await isModuleEnabled(guildId, BIRTHDAY_MODULE))) return null;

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

export async function listMemberBirthdays(client: Client, userId: string): Promise<MemberBirthdayEntry[]> {
  const profiles = await prisma.memberProfile.findMany({
    where: { userId, guildLeftAt: null },
    select: { guildId: true },
  });
  const entries = await Promise.all(profiles.map(async ({ guildId }) => {
    const guild = await resolveBirthdayGuild(client, userId, guildId);
    return guild ? { ...guild, birthday: await getBirthday(guildId, userId) } : null;
  }));
  return entries
    .filter((entry): entry is MemberBirthdayEntry => entry !== null)
    .sort((a, b) => a.guildName.localeCompare(b.guildName, 'fr'));
}
