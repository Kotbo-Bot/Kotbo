-- Cadeaux d'anniversaire : rôle, objet, dons entre membres, trace annuelle.
-- Rejouable : chaque ajout est conditionnel.

ALTER TABLE "birthday_configs" ADD COLUMN IF NOT EXISTS "giftRoleId" TEXT;
ALTER TABLE "birthday_configs" ADD COLUMN IF NOT EXISTS "giftItemId" TEXT;
ALTER TABLE "birthday_configs" ADD COLUMN IF NOT EXISTS "memberGifts" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "birthday_rewards" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "birthday_rewards_pkey" PRIMARY KEY ("guildId","userId","year")
);

DO $$ BEGIN
  ALTER TABLE "birthday_rewards" ADD CONSTRAINT "birthday_rewards_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
