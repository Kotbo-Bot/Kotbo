-- Rejouable.
-- Admin Lock : autoriser ou non un grade du staff à donner un rôle administrateur.
ALTER TABLE "automod_configs" ADD COLUMN IF NOT EXISTS "adminLockStaffGrantAdmin" BOOLEAN NOT NULL DEFAULT false;
