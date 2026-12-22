-- Rejouable.
-- L'Archipel : coups portés au kraken de la mer, en commun.

ALTER TABLE "archipelago_seas" ADD COLUMN IF NOT EXISTS "krakenHits" INTEGER NOT NULL DEFAULT 0;
