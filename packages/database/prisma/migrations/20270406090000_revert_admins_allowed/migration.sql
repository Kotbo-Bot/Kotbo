-- Rejouable.
-- Annulation ciblée : ouverture aux administrateurs, décidée par le propriétaire.

ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "revertAdminsAllowed" BOOLEAN NOT NULL DEFAULT false;
