-- Rejouable.
-- L'Archipel : ambiance de chaque mer, appels à l'aide entre marins et trésor englouti. Les mers
-- déjà ouvertes restent ensoleillées.

ALTER TABLE "archipelago_seas" ADD COLUMN IF NOT EXISTS "theme" TEXT NOT NULL DEFAULT 'SUNNY';

ALTER TABLE "archipelago_sailors" ADD COLUMN IF NOT EXISTS "sosAt" TIMESTAMP(3);
ALTER TABLE "archipelago_sailors" ADD COLUMN IF NOT EXISTS "sosOpen" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "archipelago_sailors" ADD COLUMN IF NOT EXISTS "riddleFound" BOOLEAN NOT NULL DEFAULT false;
