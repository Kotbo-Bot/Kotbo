-- Rejouable.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "recruitmentAutoReject" JSONB;
