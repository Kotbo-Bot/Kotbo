-- Rejouable.
-- Boost d'XP personnel offert le jour de l'anniversaire.
ALTER TABLE "birthday_configs" ADD COLUMN IF NOT EXISTS "giftXpBoost" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "xp_boosts" ADD COLUMN IF NOT EXISTS "userId" TEXT;
