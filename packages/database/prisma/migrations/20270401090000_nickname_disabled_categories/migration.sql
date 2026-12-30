-- Rejouable.
-- Pseudos : catégories de la liste globale qu'un serveur ne veut pas appliquer.

ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "nickModDisabledCategories" TEXT[] DEFAULT ARRAY[]::TEXT[];
