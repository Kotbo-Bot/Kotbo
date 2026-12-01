-- Valeurs d'avant masquage des salons, restaurées à la désactivation.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "regulationLockSnapshot" JSONB;
