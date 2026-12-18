-- Rejouable.
-- État d'un salon avant son archivage par la santé des salons, pour le restaurer.
CREATE TABLE IF NOT EXISTS "channel_health_archives" (
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "channelName" TEXT NOT NULL,
    "previousParentId" TEXT,
    "previousPosition" INTEGER NOT NULL DEFAULT 0,
    "permissionOverwrites" JSONB NOT NULL DEFAULT '[]',
    "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restoredAt" TIMESTAMP(3),
    "restoredBy" TEXT,

    CONSTRAINT "channel_health_archives_pkey" PRIMARY KEY ("guildId","channelId")
);

CREATE INDEX IF NOT EXISTS "channel_health_archives_guildId_restoredAt_idx" ON "channel_health_archives"("guildId", "restoredAt");
ALTER TABLE "channel_health_archives" DROP CONSTRAINT IF EXISTS "channel_health_archives_guildId_fkey";
ALTER TABLE "channel_health_archives" ADD CONSTRAINT "channel_health_archives_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
