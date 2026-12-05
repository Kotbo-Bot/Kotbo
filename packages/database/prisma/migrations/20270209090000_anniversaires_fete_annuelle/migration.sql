-- Anniversaires : la trace annuelle couvre chaque fête, plus seulement les cadeaux.
-- Une date effacée puis ressaisie n'est plus annoncée deux fois la même année.
-- Rejouable : chaque étape est conditionnelle.

DO $$ BEGIN
  IF to_regclass('"birthday_rewards"') IS NOT NULL AND to_regclass('"birthday_celebrations"') IS NULL THEN
    ALTER TABLE "birthday_rewards" RENAME TO "birthday_celebrations";
    ALTER TABLE "birthday_celebrations" RENAME CONSTRAINT "birthday_rewards_pkey" TO "birthday_celebrations_pkey";
    ALTER TABLE "birthday_celebrations" RENAME CONSTRAINT "birthday_rewards_guildId_fkey" TO "birthday_celebrations_guildId_fkey";
  END IF;
END $$;

-- Les fêtes déjà passées, connues par la date du membre.
INSERT INTO "birthday_celebrations" ("guildId", "userId", "year")
SELECT "guildId", "userId", "lastCelebratedYear"
FROM "member_birthdays"
WHERE "lastCelebratedYear" IS NOT NULL
ON CONFLICT DO NOTHING;
