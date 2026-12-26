-- Rejouable.
ALTER TABLE "confessions" ADD COLUMN IF NOT EXISTS "sensitive" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "confessions" ADD COLUMN IF NOT EXISTS "authorNotified" BOOLEAN NOT NULL DEFAULT false;
