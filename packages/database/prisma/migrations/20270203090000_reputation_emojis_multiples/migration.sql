-- Plusieurs emojis de remerciement, et plusieurs remerciements du même membre
-- dans la journée quand l'attente est réglée à 0.
ALTER TABLE "reputation_configs" ADD COLUMN IF NOT EXISTS "reactionEmojis" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- L'emoji unique d'avant devient le premier de la liste. Rejouable : la colonne
-- n'existe plus après un premier passage.
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'reputation_configs' AND column_name = 'reactionEmoji'
  ) THEN
    EXECUTE $sql$
      UPDATE "reputation_configs" SET "reactionEmojis" = ARRAY["reactionEmoji"]
      WHERE "reactionEmoji" IS NOT NULL AND "reactionEmoji" <> ''
    $sql$;
  END IF;
END $$;
ALTER TABLE "reputation_configs" DROP COLUMN IF EXISTS "reactionEmoji";

-- Emoji de la réaction qui a remercié : la même réaction retirée puis remise ne compte qu'une fois.
ALTER TABLE "reputation_votes" ADD COLUMN IF NOT EXISTS "reactionEmoji" TEXT;

-- « Un vote par personne et par jour » devient un réglage, vérifié par le bot sous verrou.
DROP INDEX IF EXISTS "reputation_votes_guildId_giverId_receiverId_day_key";
CREATE INDEX IF NOT EXISTS "reputation_votes_guildId_giverId_receiverId_createdAt_idx"
  ON "reputation_votes"("guildId", "giverId", "receiverId", "createdAt");
