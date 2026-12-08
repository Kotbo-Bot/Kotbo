-- Loteries : rôles demandés pour participer, offres gratuites et billets libres.
-- Un billet libre (payé hors de Discord) attend la validation du staff : l'achat
-- porte un statut. Rejouable : chaque ajout est conditionnel.

ALTER TABLE "lotteries" ADD COLUMN IF NOT EXISTS "requiredRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "lottery_purchases" ADD COLUMN IF NOT EXISTS "offerKind" TEXT;
-- Achats d'avant cette migration : leur sorte est dans l'offre recopiée.
UPDATE "lottery_purchases" SET "offerKind" = COALESCE("offer"->>'kind', 'COINS') WHERE "offerKind" IS NULL;
ALTER TABLE "lottery_purchases" ALTER COLUMN "offerKind" SET NOT NULL;
ALTER TABLE "lottery_purchases" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'PAID';
ALTER TABLE "lottery_purchases" ADD COLUMN IF NOT EXISTS "decidedAt" TIMESTAMP(3);
ALTER TABLE "lottery_purchases" ADD COLUMN IF NOT EXISTS "decidedBy" TEXT;

CREATE INDEX IF NOT EXISTS "lottery_purchases_lotteryId_status_idx" ON "lottery_purchases"("lotteryId", "status");
CREATE INDEX IF NOT EXISTS "lottery_purchases_lotteryId_userId_offerKind_idx" ON "lottery_purchases"("lotteryId", "userId", "offerKind");
