-- Rejouable.
-- Marché : réglages par serveur, achat immédiat aux enchères, taxe retenue par vente, messages privés.
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketMaxDurationHours" INTEGER NOT NULL DEFAULT 168;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketMaxListings" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketMinUnitPrice" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketMaxUnitPrice" INTEGER NOT NULL DEFAULT 100000000;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketBlockedItemIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketLockBidAuctions" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketBidStepPercent" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketAntiSnipeMin" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketDmEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketAnnounceChannelId" TEXT;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketAnnounceListings" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "marketBigSalePrice" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "rpg_profiles" ADD COLUMN IF NOT EXISTS "marketDmEnabled" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "marketplace_listings" ADD COLUMN IF NOT EXISTS "buyoutPrice" INTEGER;
ALTER TABLE "marketplace_transactions" ADD COLUMN IF NOT EXISTS "tax" INTEGER;
