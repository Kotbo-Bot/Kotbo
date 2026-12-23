-- Rejouable.
-- L'Archipel : la ville que le serveur fait grandir, et la photo du jour de la baleine blanche.
ALTER TABLE "archipelago_seas" ADD COLUMN IF NOT EXISTS "townGifts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "archipelago_seas" ADD COLUMN IF NOT EXISTS "whalePhotoDay" TEXT;
ALTER TABLE "archipelago_sailors" ADD COLUMN IF NOT EXISTS "photoDay" TEXT;
