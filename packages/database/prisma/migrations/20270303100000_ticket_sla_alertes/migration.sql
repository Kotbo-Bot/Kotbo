-- Rejouable.
-- Alertes SLA des tickets : réglages du serveur et paliers déjà envoyés par ticket.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketSlaAlertsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketSlaEscalatePriority" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "slaWarnedAt" TIMESTAMP(3);
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "slaBreachedAt" TIMESTAMP(3);
