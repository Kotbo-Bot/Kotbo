-- Nombre de réponses autorisées par membre Discord ; NULL = illimité.
ALTER TABLE "custom_forms" ADD COLUMN IF NOT EXISTS "maxSubmissionsPerUser" INTEGER;
