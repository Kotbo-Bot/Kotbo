-- Rejouable.
CREATE TABLE IF NOT EXISTS "guild_channel_records" (
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" INTEGER NOT NULL,
    "parentId" TEXT,
    "parentName" TEXT,
    "isTempVoice" BOOLEAN NOT NULL DEFAULT false,
    "ownerId" TEXT,
    "ownerName" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "guild_channel_records_pkey" PRIMARY KEY ("guildId", "channelId")
);

CREATE INDEX IF NOT EXISTS "guild_channel_records_guildId_ownerId_idx" ON "guild_channel_records"("guildId", "ownerId");
ALTER TABLE "guild_channel_records" DROP CONSTRAINT IF EXISTS "guild_channel_records_guildId_fkey";
ALTER TABLE "guild_channel_records" ADD CONSTRAINT "guild_channel_records_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
