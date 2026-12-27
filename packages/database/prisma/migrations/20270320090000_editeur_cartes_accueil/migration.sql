-- Rejouable. Éditeur des cartes d'arrivée, de départ et de boost.
ALTER TABLE "WelcomeConfig" ADD COLUMN IF NOT EXISTS "leaveImageEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "WelcomeConfig" ADD COLUMN IF NOT EXISTS "leaveImageUrl" TEXT;
ALTER TABLE "WelcomeConfig" ADD COLUMN IF NOT EXISTS "welcomeCardDesign" JSONB;
ALTER TABLE "WelcomeConfig" ADD COLUMN IF NOT EXISTS "boostCardDesign" JSONB;
ALTER TABLE "WelcomeConfig" ADD COLUMN IF NOT EXISTS "leaveCardDesign" JSONB;
