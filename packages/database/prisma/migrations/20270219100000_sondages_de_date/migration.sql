-- Rejouable.
CREATE TABLE IF NOT EXISTS "date_polls" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "kind" TEXT NOT NULL,
    "durationMin" INTEGER NOT NULL DEFAULT 60,
    "slots" TIMESTAMP(3)[],
    "creatorId" TEXT NOT NULL,
    "inviteeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "chosenSlot" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "date_polls_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "date_poll_votes" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "yes" TIMESTAMP(3)[],
    "maybe" TIMESTAMP(3)[],
    CONSTRAINT "date_poll_votes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "date_polls_guildId_status_idx" ON "date_polls"("guildId", "status");
CREATE UNIQUE INDEX IF NOT EXISTS "date_poll_votes_pollId_userId_key" ON "date_poll_votes"("pollId", "userId");
ALTER TABLE "date_polls" DROP CONSTRAINT IF EXISTS "date_polls_guildId_fkey";
ALTER TABLE "date_polls" ADD CONSTRAINT "date_polls_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "date_poll_votes" DROP CONSTRAINT IF EXISTS "date_poll_votes_pollId_fkey";
ALTER TABLE "date_poll_votes" ADD CONSTRAINT "date_poll_votes_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "date_polls"("id") ON DELETE CASCADE ON UPDATE CASCADE;
