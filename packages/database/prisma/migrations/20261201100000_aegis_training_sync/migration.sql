-- Kotbo × AegisAI : état du renvoi de l'historique pour l'entraînement.
ALTER TABLE "aegis_configs" ADD COLUMN IF NOT EXISTS "trainingSync" JSONB;
