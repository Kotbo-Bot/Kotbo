-- Rejouable.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "hideBranding" BOOLEAN NOT NULL DEFAULT false;
