-- Tournois : rôles qui saisissent les résultats depuis Discord. Rejouable.
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "resultRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
