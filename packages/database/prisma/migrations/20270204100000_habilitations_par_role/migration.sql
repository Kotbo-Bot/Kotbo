-- Habilitation accordée par un grade du staff à qui le porte (informatif).
ALTER TABLE "staff_roles" ADD COLUMN IF NOT EXISTS "clearanceLevelId" TEXT;

DO $$ BEGIN
  ALTER TABLE "staff_roles" ADD CONSTRAINT "staff_roles_clearanceLevelId_fkey"
    FOREIGN KEY ("clearanceLevelId") REFERENCES "staff_clearance_levels"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
