-- CreateTable
CREATE TABLE "mass_ping_stats" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "messagesBefore" INTEGER,
    "messagesAfter" INTEGER NOT NULL,
    "activeBefore" INTEGER,
    "activeAfter" INTEGER NOT NULL,
    "leavesBefore" INTEGER,
    "leavesAfter" INTEGER NOT NULL,

    CONSTRAINT "mass_ping_stats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mass_ping_stats_guildId_sentAt_idx" ON "mass_ping_stats"("guildId", "sentAt");

-- AddForeignKey
ALTER TABLE "mass_ping_stats" ADD CONSTRAINT "mass_ping_stats_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
