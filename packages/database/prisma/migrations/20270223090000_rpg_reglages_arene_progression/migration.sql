-- Rejouable.
-- Règles du RPG réglées par serveur : arène, coûts des services, progression.
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "arenaEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "arenaMinLevel" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "arenaEnergyCost" INTEGER NOT NULL DEFAULT 20;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "arenaCooldownMin" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "reclassCost" INTEGER NOT NULL DEFAULT 2500;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "respecCost" INTEGER NOT NULL DEFAULT 1500;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "disenchantCost" INTEGER NOT NULL DEFAULT 750;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "classUnlockLevel" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "economy_configs" ADD COLUMN IF NOT EXISTS "statPointsPerLevel" INTEGER NOT NULL DEFAULT 3;
