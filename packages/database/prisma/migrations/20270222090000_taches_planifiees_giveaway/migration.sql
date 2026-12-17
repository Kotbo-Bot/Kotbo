-- Rejouable.
-- Tâche planifiée « Lancer un giveaway » : modèle de concours lancé à chaque exécution.
ALTER TABLE "scheduled_tasks" ADD COLUMN IF NOT EXISTS "giveawayTemplateId" TEXT;
CREATE INDEX IF NOT EXISTS "scheduled_tasks_giveawayTemplateId_idx" ON "scheduled_tasks"("giveawayTemplateId");
ALTER TABLE "scheduled_tasks" DROP CONSTRAINT IF EXISTS "scheduled_tasks_giveawayTemplateId_fkey";
ALTER TABLE "scheduled_tasks" ADD CONSTRAINT "scheduled_tasks_giveawayTemplateId_fkey" FOREIGN KEY ("giveawayTemplateId") REFERENCES "giveaway_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
