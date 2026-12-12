-- Tournois : début prévu facultatif, pour les placer dans le planning. Rejouable.
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "scheduledAt" TIMESTAMP(3);
