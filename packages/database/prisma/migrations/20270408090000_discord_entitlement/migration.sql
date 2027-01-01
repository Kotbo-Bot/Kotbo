-- Rejouable.
-- Abonnement Plus acheté sur Discord. NULL : aucun achat Discord en cours.

ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "discordEntitlementId" TEXT;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "discordEntitlementEndsAt" TIMESTAMP(3);
