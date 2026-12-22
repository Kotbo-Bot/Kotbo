-- Rejouable.
-- Rappels répétés, date de fin des messages collants, menu de rôles dans le fil de bienvenue.
ALTER TABLE "staff_reminders" ADD COLUMN IF NOT EXISTS "repeat" TEXT;
ALTER TABLE "staff_reminders" ADD COLUMN IF NOT EXISTS "repeatFrom" TIMESTAMP(3);
ALTER TABLE "sticky_messages" ADD COLUMN IF NOT EXISTS "expiresAt" TIMESTAMP(3);
ALTER TABLE "welcome_thread_steps" ADD COLUMN IF NOT EXISTS "roleMenuId" TEXT;
