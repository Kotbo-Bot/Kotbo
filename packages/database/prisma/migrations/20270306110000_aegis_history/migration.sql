-- Rejouable.
-- Rattrapage des messages non analysés par AegisAI.
ALTER TABLE "aegis_configs" ADD COLUMN IF NOT EXISTS "analyzedUntil" TIMESTAMP(3);
ALTER TABLE "aegis_configs" ADD COLUMN IF NOT EXISTS "historySync" JSONB;
