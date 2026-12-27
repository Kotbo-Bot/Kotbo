-- Rejouable.
DO $$ BEGIN
    CREATE TYPE "DailyQuestionStatus" AS ENUM ('PENDING', 'QUEUED', 'OPEN', 'REVEALED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "daily_question_series" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "intervalHours" INTEGER NOT NULL DEFAULT 24,
    "revealAfterHours" INTEGER NOT NULL DEFAULT 23,
    "rewardCoins" INTEGER NOT NULL DEFAULT 0,
    "rewardXp" INTEGER NOT NULL DEFAULT 0,
    "rewardClanPoints" INTEGER NOT NULL DEFAULT 0,
    "allowMemberSubmissions" BOOLEAN NOT NULL DEFAULT false,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "daily_question_series_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "daily_question_series_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "daily_questions" (
    "id" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "choices" TEXT[],
    "answers" TEXT[],
    "status" "DailyQuestionStatus" NOT NULL DEFAULT 'QUEUED',
    "messageId" TEXT,
    "channelId" TEXT,
    "publishedAt" TIMESTAMP(3),
    "revealAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "daily_questions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "daily_questions_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "daily_question_series"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "daily_question_responses" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "daily_question_responses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "daily_question_responses_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "daily_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "daily_question_series_guildId_idx" ON "daily_question_series"("guildId");
CREATE INDEX IF NOT EXISTS "daily_question_series_enabled_nextRunAt_idx" ON "daily_question_series"("enabled", "nextRunAt");
CREATE INDEX IF NOT EXISTS "daily_questions_seriesId_status_createdAt_idx" ON "daily_questions"("seriesId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "daily_questions_status_revealAt_idx" ON "daily_questions"("status", "revealAt");
CREATE INDEX IF NOT EXISTS "daily_questions_authorId_idx" ON "daily_questions"("authorId");
CREATE UNIQUE INDEX IF NOT EXISTS "daily_question_responses_questionId_userId_key" ON "daily_question_responses"("questionId", "userId");
CREATE INDEX IF NOT EXISTS "daily_question_responses_userId_idx" ON "daily_question_responses"("userId");
