-- Loteries : nouveau tirage d'un rang. On garde les gagnants remplacés pour qu'un
-- nouveau tirage ne les reprenne pas. Rejouable : l'ajout est conditionnel.

ALTER TABLE "lottery_winners" ADD COLUMN IF NOT EXISTS "replacedUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
