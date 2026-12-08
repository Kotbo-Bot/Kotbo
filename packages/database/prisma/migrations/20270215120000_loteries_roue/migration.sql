-- Loteries : roue animee (GIF) jointe a l'annonce des gagnants, active par defaut.
-- Rejouable : l'ajout est conditionnel.

ALTER TABLE "lotteries" ADD COLUMN IF NOT EXISTS "wheelAnimation" BOOLEAN NOT NULL DEFAULT true;
