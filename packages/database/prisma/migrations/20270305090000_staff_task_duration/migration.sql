-- Rejouable.
-- Durée d'une tâche du staff, réglée depuis le Planning.
ALTER TABLE "staff_tasks" ADD COLUMN IF NOT EXISTS "durationMinutes" INTEGER;
