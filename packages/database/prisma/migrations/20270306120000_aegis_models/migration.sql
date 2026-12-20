-- Rejouable.
-- Toxicité, émotions et sujets : trois modèles séparés.
ALTER TABLE "aegis_configs" ADD COLUMN IF NOT EXISTS "analyzeToxicity" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "aegis_configs" ADD COLUMN IF NOT EXISTS "analyzeEmotions" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "aegis_topic_daily_stats" DROP COLUMN IF EXISTS "toxic";
