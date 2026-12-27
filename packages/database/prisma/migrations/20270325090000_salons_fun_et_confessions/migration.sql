-- Rejouable.
-- Salons fun : mots déjà joués, histoire conservée, scores par jeu et gains.
ALTER TABLE "fun_game_states" ADD COLUMN IF NOT EXISTS "countingLastMessageId" TEXT;
ALTER TABLE "fun_game_states" ADD COLUMN IF NOT EXISTS "oneWordStoryText" TEXT NOT NULL DEFAULT '';
ALTER TABLE "fun_game_states" ADD COLUMN IF NOT EXISTS "oneWordStoryAuthorIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "fun_game_states" ADD COLUMN IF NOT EXISTS "wordChainLength" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "fun_game_states" ADD COLUMN IF NOT EXISTS "wordChainRecord" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "fun_game_states" ADD COLUMN IF NOT EXISTS "emojiRiddleStartedAt" TIMESTAMP(3);

ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "funRewardCoins" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "funRewardXp" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "fun_word_chain_words" (
  "guildId" TEXT NOT NULL,
  "word" TEXT NOT NULL,
  CONSTRAINT "fun_word_chain_words_pkey" PRIMARY KEY ("guildId", "word"),
  CONSTRAINT "fun_word_chain_words_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "fun_game_players" (
  "guildId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "game" TEXT NOT NULL,
  "score" INTEGER NOT NULL DEFAULT 0,
  "rewardedDay" TEXT,
  "rewardedToday" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "fun_game_players_pkey" PRIMARY KEY ("guildId", "userId", "game"),
  CONSTRAINT "fun_game_players_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "fun_game_players_guildId_game_score_idx" ON "fun_game_players"("guildId", "game", "score");

-- Confessions : délai propre aux réponses, avis à l'auteur, signalements.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'guilds' AND column_name = 'confessionReplyCooldownSeconds'
  ) THEN
    ALTER TABLE "guilds" ADD COLUMN "confessionReplyCooldownSeconds" INTEGER NOT NULL DEFAULT 60;
    -- Un délai plus court que la valeur par défaut a été choisi : les réponses le gardent.
    UPDATE "guilds" SET "confessionReplyCooldownSeconds" = "funConfessionCooldownSeconds" WHERE "funConfessionCooldownSeconds" < 60;
  END IF;
END $$;
ALTER TABLE "confessions" ADD COLUMN IF NOT EXISTS "notifyReplies" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "confessions" ADD COLUMN IF NOT EXISTS "replyNotifiedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "confession_reports" (
  "id" TEXT NOT NULL,
  "guildId" TEXT NOT NULL,
  "confessionId" TEXT NOT NULL,
  "replyId" TEXT,
  "targetId" TEXT NOT NULL,
  "reporterId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "confession_reports_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "confession_reports_confessionId_fkey" FOREIGN KEY ("confessionId") REFERENCES "confessions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "confession_reports_replyId_fkey" FOREIGN KEY ("replyId") REFERENCES "confession_replies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "confession_reports_targetId_reporterId_key" ON "confession_reports"("targetId", "reporterId");
CREATE INDEX IF NOT EXISTS "confession_reports_confessionId_idx" ON "confession_reports"("confessionId");
CREATE INDEX IF NOT EXISTS "confession_reports_replyId_idx" ON "confession_reports"("replyId");
