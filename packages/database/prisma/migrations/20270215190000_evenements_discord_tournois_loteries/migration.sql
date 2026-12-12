-- Tournois et loteries : événement planifié Discord créé et suivi par le bot. Rejouable.
ALTER TABLE "lotteries" ADD COLUMN IF NOT EXISTS "discordEventId" TEXT;
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "discordEventId" TEXT;
