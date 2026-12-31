-- Rejouable.
-- AutoMod natif : contenu repéré.

ALTER TABLE "discord_automod_events" ADD COLUMN IF NOT EXISTS "matchedContent" TEXT;
