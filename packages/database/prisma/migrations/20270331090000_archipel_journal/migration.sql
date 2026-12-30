-- Rejouable.
-- L'Archipel : le journal de bord dit au retour en mer si la ville a grandi entre-temps.

ALTER TABLE "archipelago_seas" ADD COLUMN IF NOT EXISTS "townGrownAt" TIMESTAMP(3);
