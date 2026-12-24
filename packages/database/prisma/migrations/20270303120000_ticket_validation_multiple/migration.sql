-- Rejouable.
-- Validation préalable à plusieurs : accords requis par le serveur et validateurs déjà passés.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketApprovalsRequired" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "approvedBy" TEXT[] DEFAULT ARRAY[]::TEXT[];
