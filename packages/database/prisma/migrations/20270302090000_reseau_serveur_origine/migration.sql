-- Rejouable.
ALTER TABLE "sanctions" ADD COLUMN IF NOT EXISTS "originGuildId" TEXT;
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "originGuildId" TEXT;
ALTER TABLE "recruitment_candidatures" ADD COLUMN IF NOT EXISTS "originGuildId" TEXT;
ALTER TABLE "custom_form_submissions" ADD COLUMN IF NOT EXISTS "originGuildId" TEXT;
