-- Rejouable.
-- Règles du RPG réglées par serveur : bonus quotidiens, donjons, raids, chances de pêche, campagne.
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "dailyStreakEarlyStepPct" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "dailyStreakEarlyDays" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "dailyStreakLateStepPct" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "dailyStreakMaxBonusPct" INTEGER NOT NULL DEFAULT 100;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "firstWinBonusPct" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "dungeonIdleTimeoutMin" INTEGER NOT NULL DEFAULT 60;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "dungeonsPerGuildMax" INTEGER NOT NULL DEFAULT 20;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "raidEqualSharePct" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "fishWeightCommon" INTEGER NOT NULL DEFAULT 60;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "fishWeightUncommon" INTEGER NOT NULL DEFAULT 25;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "fishWeightRare" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "fishWeightEpic" INTEGER NOT NULL DEFAULT 4;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "fishWeightLegendary" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "campaignEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "campaignRewardPct" INTEGER NOT NULL DEFAULT 100;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "campaignTargetPct" INTEGER NOT NULL DEFAULT 100;
