-- Rejouable.
-- Réglages de la transcription des tickets : plage, périodes closes, envoi en MP.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketTranscriptEnd" TEXT NOT NULL DEFAULT 'DELETION';
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketTranscriptSkipClosed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketTranscriptDmOpener" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketTranscriptDmStaff" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "closedSpans" JSONB NOT NULL DEFAULT '[]';
