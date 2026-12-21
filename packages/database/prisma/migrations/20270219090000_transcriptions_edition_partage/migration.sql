-- Rejouable.
ALTER TABLE "transcripts" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'messages';
ALTER TABLE "transcripts" ADD COLUMN IF NOT EXISTS "sourceId" TEXT;
ALTER TABLE "transcripts" ADD COLUMN IF NOT EXISTS "title" TEXT;
ALTER TABLE "transcripts" ADD COLUMN IF NOT EXISTS "notes" JSONB;
ALTER TABLE "transcripts" ADD COLUMN IF NOT EXISTS "createdById" TEXT;
ALTER TABLE "transcripts" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "transcripts" ADD COLUMN IF NOT EXISTS "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "transcripts" ADD COLUMN IF NOT EXISTS "shareToken" TEXT;
ALTER TABLE "transcripts" ADD COLUMN IF NOT EXISTS "shareExpiresAt" TIMESTAMP(3);
ALTER TABLE "transcripts" ADD COLUMN IF NOT EXISTS "shareRequireLogin" BOOLEAN NOT NULL DEFAULT false;

-- Les transcriptions deja rattachees a un ticket sont des transcriptions de ticket.
UPDATE "transcripts" SET "kind" = 'ticket'
WHERE "id" IN (SELECT "transcriptId" FROM "tickets" WHERE "transcriptId" IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS "transcripts_shareToken_key" ON "transcripts"("shareToken");
CREATE INDEX IF NOT EXISTS "transcripts_guildId_kind_createdAt_idx" ON "transcripts"("guildId", "kind", "createdAt");
CREATE INDEX IF NOT EXISTS "transcripts_sourceId_idx" ON "transcripts"("sourceId");
