-- Rejouable.
-- RPG : apparence du héros choisie par le joueur. NULL garde la tenue d'origine.
ALTER TABLE "rpg_profiles" ADD COLUMN IF NOT EXISTS "heroCape" TEXT;
ALTER TABLE "rpg_profiles" ADD COLUMN IF NOT EXISTS "heroCrest" TEXT;
ALTER TABLE "rpg_profiles" ADD COLUMN IF NOT EXISTS "heroHeadgear" TEXT;
