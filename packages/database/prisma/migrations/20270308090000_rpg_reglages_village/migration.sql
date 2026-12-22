-- Rejouable.
-- Réglages du village de guilde par serveur : ouverture, coût des paliers, plafonds des avantages.
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "villageEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "guildBuildingCostPct" INTEGER NOT NULL DEFAULT 100;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "guildShopDiscountCapPct" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "guildForgeSuccessCapPct" INTEGER NOT NULL DEFAULT 15;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "guildXpBonusCapPct" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "guildCoinBonusCapPct" INTEGER NOT NULL DEFAULT 50;
