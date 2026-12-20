-- Rejouable.
-- Sujets des messages (AegisAI /topic).
ALTER TABLE "aegis_configs" ADD COLUMN IF NOT EXISTS "analyzeTopics" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "aegis_topic_daily_stats" (
    "guildId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "messages" INTEGER NOT NULL DEFAULT 0,
    "toxic" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "aegis_topic_daily_stats_pkey" PRIMARY KEY ("guildId", "dateKey", "channelId", "topic")
);

DO $$ BEGIN
  ALTER TABLE "aegis_topic_daily_stats" ADD CONSTRAINT "aegis_topic_daily_stats_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
