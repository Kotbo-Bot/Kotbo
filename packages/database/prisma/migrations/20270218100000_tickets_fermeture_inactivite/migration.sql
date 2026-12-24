-- Rejouable.
-- Fermeture automatique d'un ticket resté sans réponse après la relance d'inactivité.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketInactivityCloseEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketInactivityCloseHours" INTEGER NOT NULL DEFAULT 24;
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "inactivityAlertAt" TIMESTAMP(3);
