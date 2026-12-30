/**
 * Cadeau encore en cours sur un serveur.
 *
 * Un abonnement écrit sa propre échéance par-dessus celle du cadeau. À sa fin,
 * les mois offerts qui restent reprennent, au lieu d'un retour en gratuit.
 */
import { normalizePlanKey, type PlanKey } from '@kotbo/contracts';
import prisma from '../../utils/db.js';

export async function runningGift(guildId: string): Promise<{ plan: PlanKey; expiresAt: Date } | null> {
  const gift = await prisma.billingGift.findFirst({
    where: { redeemedByGuildId: guildId, expiresAt: { gt: new Date() } },
    orderBy: { expiresAt: 'desc' },
    select: { plan: true, expiresAt: true },
  });
  return gift?.expiresAt ? { plan: normalizePlanKey(gift.plan), expiresAt: gift.expiresAt } : null;
}
