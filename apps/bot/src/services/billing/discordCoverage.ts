/**
 * Abonnement Plus acheté sur Discord : couvre-t-il encore le serveur ?
 *
 * Séparé de la synchronisation (discordEntitlements.ts) parce que les accès et
 * Stripe en dépendent, et que la synchronisation dépend d'eux.
 */
import type { PlanKey } from '@kotbo/contracts';
import prisma from '../../utils/db.js';
import { runningGift } from './runningGift.js';

export const DISCORD_COVERAGE_SELECT = { discordEntitlementId: true, discordEntitlementEndsAt: true } as const;

type DiscordCoverage = { discordEntitlementId?: string | null; discordEntitlementEndsAt?: Date | null };

/** Discord ne donne pas de date de fin tant que l'abonnement se renouvelle. */
export function hasDiscordCoverage(guild: DiscordCoverage | null | undefined): boolean {
  if (!guild?.discordEntitlementId) return false;
  return !guild.discordEntitlementEndsAt || guild.discordEntitlementEndsAt.getTime() > Date.now();
}

/**
 * Ce qui couvre encore un serveur dont l'abonnement Stripe s'arrête : l'achat
 * Discord, sinon un cadeau en cours. `expiresAt` null : sans échéance connue.
 */
export async function remainingCoverage(guildId: string): Promise<{ plan: PlanKey; expiresAt: Date | null } | null> {
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: DISCORD_COVERAGE_SELECT });
  if (hasDiscordCoverage(guild)) return { plan: 'PLUS', expiresAt: guild!.discordEntitlementEndsAt ?? null };
  return runningGift(guildId);
}
