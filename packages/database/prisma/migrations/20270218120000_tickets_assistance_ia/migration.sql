-- Rejouable.
-- Assistance IA sur les tickets, désactivée par défaut.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketAiEnabled" BOOLEAN NOT NULL DEFAULT false;
