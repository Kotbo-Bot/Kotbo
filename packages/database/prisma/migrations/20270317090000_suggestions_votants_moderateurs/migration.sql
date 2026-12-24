-- Rejouable.
ALTER TABLE "suggestion_configs" ADD COLUMN IF NOT EXISTS "votersForModerators" BOOLEAN NOT NULL DEFAULT false;
