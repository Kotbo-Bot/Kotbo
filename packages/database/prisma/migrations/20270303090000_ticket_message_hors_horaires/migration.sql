-- Rejouable.
-- Message personnalisé affiché hors des horaires du support (vide = message par défaut).
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketOutOfHoursMessage" TEXT NOT NULL DEFAULT '';
