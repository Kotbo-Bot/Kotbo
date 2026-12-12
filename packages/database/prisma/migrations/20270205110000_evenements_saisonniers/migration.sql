-- Événements saisonniers : calendrier de l'avent et chasse aux œufs.
-- Rejouable : chaque ajout est conditionnel.

ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'ADVENT';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'EGG_HUNT';

CREATE TABLE IF NOT EXISTS "event_advent_openings" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_advent_openings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "event_advent_openings_eventId_userId_day_key" ON "event_advent_openings"("eventId", "userId", "day");

DO $$ BEGIN
  ALTER TABLE "event_advent_openings" ADD CONSTRAINT "event_advent_openings_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "event_eggs" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT,
    "golden" BOOLEAN NOT NULL DEFAULT false,
    "amount" INTEGER NOT NULL,
    "foundById" TEXT,
    "foundAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_eggs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "event_eggs_eventId_createdAt_idx" ON "event_eggs"("eventId", "createdAt");
CREATE INDEX IF NOT EXISTS "event_eggs_closedAt_expiresAt_idx" ON "event_eggs"("closedAt", "expiresAt");

DO $$ BEGIN
  ALTER TABLE "event_eggs" ADD CONSTRAINT "event_eggs_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
