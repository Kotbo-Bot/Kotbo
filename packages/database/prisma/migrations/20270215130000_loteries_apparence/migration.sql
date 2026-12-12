-- Loteries : apparence de l'annonce (couleur, image, bouton Mes tickets). L'apparence
-- des boutons d'offres vit dans le JSON des offres. Rejouable : l'ajout est conditionnel.

ALTER TABLE "lotteries" ADD COLUMN IF NOT EXISTS "appearance" JSONB NOT NULL DEFAULT '{}';
