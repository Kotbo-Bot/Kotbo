-- Rejouable.
-- Attribution automatique des nouveaux tickets (désactivée par défaut).
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketAutoAssignEnabled" BOOLEAN NOT NULL DEFAULT false;
