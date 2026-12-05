-- Délai de grâce après un prélèvement refusé et avis de carte bientôt expirée.
-- Rejouable : chaque ajout est conditionnel.

ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "paymentFailedAt" TIMESTAMP(3);
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "cardExpiryNoticeSentFor" TIMESTAMP(3);
