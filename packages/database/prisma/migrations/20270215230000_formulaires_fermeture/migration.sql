-- Formulaires : fermeture à une date ou à un nombre total de réponses ; NULL = aucune. Rejouable.
ALTER TABLE "custom_forms" ADD COLUMN IF NOT EXISTS "closesAt" TIMESTAMP(3);
ALTER TABLE "custom_forms" ADD COLUMN IF NOT EXISTS "maxSubmissions" INTEGER;
