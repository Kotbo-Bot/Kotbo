-- Salaire, XP et délai de /travailler, réglables depuis le dashboard.
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "workRewardMin" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "workRewardMax" INTEGER NOT NULL DEFAULT 99;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "workLevelBonus" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "workCooldownMin" INTEGER NOT NULL DEFAULT 60;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "workXpReward" INTEGER NOT NULL DEFAULT 15;
