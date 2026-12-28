-- Rejouable. Éditeur des cartes d'arrivée, de départ et de boost.
ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "leaveImageEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "leaveImageUrl" TEXT;
ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "welcomeCardDesign" JSONB;
ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "boostCardDesign" JSONB;
ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "leaveCardDesign" JSONB;
