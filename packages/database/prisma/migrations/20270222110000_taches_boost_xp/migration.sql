-- Rejouable.
-- Tâche planifiée qui lance un boost d'XP : multiplicateur et durée.
ALTER TABLE "scheduled_tasks" ADD COLUMN IF NOT EXISTS "xpBoostMultiplier" DOUBLE PRECISION;
ALTER TABLE "scheduled_tasks" ADD COLUMN IF NOT EXISTS "xpBoostHours" INTEGER;
