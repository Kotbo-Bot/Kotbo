-- Rejouable.
-- Disponibilités hebdomadaires du staff (grille de dispos du Planning).
CREATE TABLE IF NOT EXISTS "staff_availabilities" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cells" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "staff_availabilities_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "staff_availabilities_guildId_userId_key" ON "staff_availabilities"("guildId", "userId");

DO $$ BEGIN
  ALTER TABLE "staff_availabilities" ADD CONSTRAINT "staff_availabilities_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
