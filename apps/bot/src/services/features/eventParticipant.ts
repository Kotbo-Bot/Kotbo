import prisma from '../../utils/db.js';
import { upsertRetryingRace } from '../../utils/upsertRetry.js';

export interface EventMember {
  guildId: string;
  userId: string;
  userTag: string;
  username: string;
  displayName: string;
  avatarUrl: string;
}

/**
 * Inscrit un membre à un événement ; `points` s'ajoute à son score.
 *
 * Le profil est aussi créé avec la participation, dans la même requête : un serveur
 * rattaché qui garde ses événements y range la participation chez lui, alors que le
 * profil part chez le principal, et la base exige les deux sous le même serveur.
 */
export async function upsertEventParticipant(eventId: string, who: EventMember, points = 0) {
  const { guildId, userId, ...identity } = who;
  const { userTag, username } = identity;
  const scored = points > 0 ? { lastSolveAt: new Date() } : {};
  await upsertRetryingRace(() => prisma.memberProfile.upsert({
    where: { guildId_userId: { guildId, userId } },
    create: { guildId, userId, ...identity },
    update: identity,
  }));
  return upsertRetryingRace(() => prisma.eventParticipant.upsert({
    where: { eventId_userId: { eventId, userId } },
    create: {
      userTag,
      username,
      score: points,
      ...scored,
      event: { connect: { id: eventId } },
      profile: { connectOrCreate: { where: { guildId_userId: { guildId, userId } }, create: { guildId, userId, ...identity } } },
    },
    update: { userTag, username, ...(points > 0 ? { score: { increment: points } } : {}), ...scored },
  }));
}
