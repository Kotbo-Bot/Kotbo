-- Rejouable.
-- Copie des transcriptions de tickets vers un stockage compatible S3 du serveur.
CREATE TABLE IF NOT EXISTS "ticket_transcript_storages" (
  "guildId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "endpoint" TEXT NOT NULL,
  "region" TEXT NOT NULL DEFAULT 'auto',
  "bucket" TEXT NOT NULL,
  "prefix" TEXT NOT NULL DEFAULT '',
  "accessKeyId" TEXT NOT NULL,
  "secretKeyEnc" TEXT NOT NULL,
  "archivedCount" INTEGER NOT NULL DEFAULT 0,
  "lastOkAt" TIMESTAMP(3),
  "lastErrorAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ticket_transcript_storages_pkey" PRIMARY KEY ("guildId")
);
DO $$ BEGIN
  ALTER TABLE "ticket_transcript_storages" ADD CONSTRAINT "ticket_transcript_storages_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
