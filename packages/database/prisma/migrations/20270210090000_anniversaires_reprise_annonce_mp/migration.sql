-- Anniversaires : annonce reprise dans la journée après un échec, message privé
-- le jour J. Rejouable : chaque ajout est conditionnel.

ALTER TABLE "birthday_celebrations" ADD COLUMN IF NOT EXISTS "announcedAt" TIMESTAMP(3);
ALTER TABLE "birthday_celebrations" ADD COLUMN IF NOT EXISTS "announceAttempts" INTEGER NOT NULL DEFAULT 0;

-- Les fêtes passées ont déjà eu leur annonce : rien à reprendre.
UPDATE "birthday_celebrations" SET "announcedAt" = "createdAt" WHERE "announcedAt" IS NULL;

ALTER TABLE "birthday_configs" ADD COLUMN IF NOT EXISTS "dmEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "birthday_configs" ADD COLUMN IF NOT EXISTS "dmMessage" TEXT;
