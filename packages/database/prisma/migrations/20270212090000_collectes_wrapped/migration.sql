-- Collectes du Wrapped : agrégats par membre, paire vocale, message réagi et
-- épisode de raid, plus la photo de référence XP / solde.
-- Rejouable : chaque ajout est conditionnel.

CREATE TABLE IF NOT EXISTS "member_hourly_stats" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "hour" INTEGER NOT NULL,
    "messagesCount" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "member_hourly_stats_pkey" PRIMARY KEY ("guildId","userId","dateKey","hour")
);

CREATE TABLE IF NOT EXISTS "member_gain_daily_stats" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "xpGained" INTEGER NOT NULL DEFAULT 0,
    "coinsGained" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "member_gain_daily_stats_pkey" PRIMARY KEY ("guildId","userId","dateKey")
);

CREATE TABLE IF NOT EXISTS "wrapped_baselines" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "xp" INTEGER,
    "balance" INTEGER,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wrapped_baselines_pkey" PRIMARY KEY ("guildId","userId")
);

CREATE TABLE IF NOT EXISTS "voice_co_presence_daily_stats" (
    "guildId" TEXT NOT NULL,
    "userIdA" TEXT NOT NULL,
    "userIdB" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "voice_co_presence_daily_stats_pkey" PRIMARY KEY ("guildId","userIdA","userIdB","dateKey")
);

CREATE TABLE IF NOT EXISTS "message_reaction_daily_stats" (
    "guildId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "reactionsCount" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "message_reaction_daily_stats_pkey" PRIMARY KEY ("guildId","dateKey","channelId","messageId")
);

CREATE TABLE IF NOT EXISTS "shield_raid_logs" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "shieldLevel" INTEGER NOT NULL,
    "refusedCount" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "shield_raid_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "member_hourly_stats_userId_idx" ON "member_hourly_stats"("userId");
CREATE INDEX IF NOT EXISTS "member_hourly_stats_dateKey_idx" ON "member_hourly_stats"("dateKey");
CREATE INDEX IF NOT EXISTS "member_gain_daily_stats_userId_dateKey_idx" ON "member_gain_daily_stats"("userId","dateKey");
CREATE INDEX IF NOT EXISTS "member_gain_daily_stats_dateKey_idx" ON "member_gain_daily_stats"("dateKey");
CREATE INDEX IF NOT EXISTS "wrapped_baselines_userId_idx" ON "wrapped_baselines"("userId");
CREATE INDEX IF NOT EXISTS "voice_co_presence_daily_stats_userIdA_idx" ON "voice_co_presence_daily_stats"("userIdA");
CREATE INDEX IF NOT EXISTS "voice_co_presence_daily_stats_userIdB_idx" ON "voice_co_presence_daily_stats"("userIdB");
CREATE INDEX IF NOT EXISTS "voice_co_presence_daily_stats_dateKey_idx" ON "voice_co_presence_daily_stats"("dateKey");
CREATE INDEX IF NOT EXISTS "message_reaction_daily_stats_dateKey_idx" ON "message_reaction_daily_stats"("dateKey");
CREATE INDEX IF NOT EXISTS "shield_raid_logs_guildId_startedAt_idx" ON "shield_raid_logs"("guildId","startedAt");
CREATE INDEX IF NOT EXISTS "member_daily_stats_userId_dateKey_idx" ON "member_daily_stats"("userId","dateKey");

DO $$ BEGIN
  ALTER TABLE "member_hourly_stats" ADD CONSTRAINT "member_hourly_stats_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "member_gain_daily_stats" ADD CONSTRAINT "member_gain_daily_stats_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "wrapped_baselines" ADD CONSTRAINT "wrapped_baselines_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "voice_co_presence_daily_stats" ADD CONSTRAINT "voice_co_presence_daily_stats_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "message_reaction_daily_stats" ADD CONSTRAINT "message_reaction_daily_stats_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "shield_raid_logs" ADD CONSTRAINT "shield_raid_logs_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Photo de référence, une seule fois : rien n'est repris si elle existe déjà.
INSERT INTO "wrapped_baselines" ("guildId", "userId", "xp", "balance")
SELECT g."id", COALESCE(l."userId", p."userId"), l."xp", p."balance"
FROM "member_levels" l
FULL OUTER JOIN "rpg_profiles" p ON p."guildId" = l."guildId" AND p."userId" = l."userId"
JOIN "guilds" g ON g."id" = COALESCE(l."guildId", p."guildId")
WHERE g."analyticsEnabled" AND NOT EXISTS (SELECT 1 FROM "wrapped_baselines")
ON CONFLICT DO NOTHING;
