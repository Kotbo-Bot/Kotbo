-- Rejouable.
-- Toujours égal à 1 : aucune information perdue.
ALTER TABLE "staff_poll_votes" DROP COLUMN IF EXISTS "weight";
