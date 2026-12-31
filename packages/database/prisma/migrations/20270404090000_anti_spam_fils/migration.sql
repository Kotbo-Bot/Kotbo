-- Rejouable.
-- Anti-spam : rafale de fils et de posts de forum.

ALTER TABLE "spam_detection_configs" ADD COLUMN IF NOT EXISTS "threadSpamEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "threadSpamLimit" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN IF NOT EXISTS "threadSpamAction" TEXT NOT NULL DEFAULT 'DELETE';
