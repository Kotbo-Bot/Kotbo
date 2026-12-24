-- Rejouable.
-- Apparence du message de bienvenue : mise en page, fond de la carte, textes tirés au hasard, mention, boutons.
ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "welcomeLayout" TEXT NOT NULL DEFAULT 'TEXT';
ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "welcomeCardBackground" TEXT NOT NULL DEFAULT 'KOTBO';
ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "welcomeCardColor" TEXT;
ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "welcomeExtraMessages" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "welcomePingMember" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "welcomeButtons" JSONB NOT NULL DEFAULT '[]';
