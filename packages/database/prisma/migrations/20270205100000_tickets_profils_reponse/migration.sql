-- Réponses de ticket au nom du staff par défaut, et profils d'équipe (nom + avatar).
ALTER TABLE "ticket_staff_signatures" ALTER COLUMN "sendAsMe" SET DEFAULT true;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketReplyProfiles" JSONB;
