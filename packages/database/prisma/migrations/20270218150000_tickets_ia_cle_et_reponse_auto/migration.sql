-- Rejouable.
-- Cle API d'IA par serveur et reponse automatique des nouveaux tickets.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketAiApiKeyEnc" TEXT;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketAiAutoReplyEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "aiAutoReplyAt" TIMESTAMP(3);
