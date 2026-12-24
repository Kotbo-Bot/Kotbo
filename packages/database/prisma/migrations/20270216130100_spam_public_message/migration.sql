-- Rejouable.
-- AlterTable
ALTER TABLE "spam_detection_configs" ADD COLUMN IF NOT EXISTS "publicMessage" TEXT,
ADD COLUMN IF NOT EXISTS "publicMessageEnabled" BOOLEAN NOT NULL DEFAULT false;
