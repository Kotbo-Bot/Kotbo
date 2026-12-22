ALTER TABLE "automod_configs" ADD COLUMN IF NOT EXISTS "adminLockStaffGrantAdmin" BOOLEAN NOT NULL DEFAULT false;
