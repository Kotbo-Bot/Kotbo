-- Rejouable.
-- Horaires du support des tickets et comportement hors horaires.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketSupportHours" JSONB;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketOutOfHoursMode" TEXT NOT NULL DEFAULT 'NOTICE';
