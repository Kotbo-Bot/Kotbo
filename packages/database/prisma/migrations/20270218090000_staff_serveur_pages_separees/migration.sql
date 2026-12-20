-- Rejouable.
ALTER TABLE "staff_server_links" ADD COLUMN IF NOT EXISTS "separateStaffPages" BOOLEAN NOT NULL DEFAULT false;
