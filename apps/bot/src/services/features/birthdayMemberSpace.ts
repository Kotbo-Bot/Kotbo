/**
 * Anniversaire saisi depuis l'espace membre (`/me`), sur les serveurs que
 * `resolveMemberSpaceGuild` y propose.
 */
import type { Client } from 'discord.js';
import prisma from '../../utils/db.js';
import { resolveMemberSpaceGuild, type MemberSpaceGuild } from '../core/memberSpaceGuild.js';
import { BIRTHDAY_MODULE, getBirthday } from './birthdayService.js';

export type BirthdayGuild = MemberSpaceGuild;

export interface MemberBirthdayEntry extends BirthdayGuild {
  birthday: { day: number; month: number; showInCalendar: boolean } | null;
}

/** `null` : ce serveur n'est pas proposé à cette personne. */
export function resolveBirthdayGuild(client: Client, userId: string, guildId: string): Promise<BirthdayGuild | null> {
  return resolveMemberSpaceGuild(client, userId, guildId, BIRTHDAY_MODULE);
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
