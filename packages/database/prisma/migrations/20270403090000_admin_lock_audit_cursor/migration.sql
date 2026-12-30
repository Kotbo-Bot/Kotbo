-- Rejouable.
-- Admin Lock : repère du journal d'audit pour rattraper les changements manqués.

ALTER TABLE "automod_configs" ADD COLUMN IF NOT EXISTS "adminLockAuditCursor" TEXT;
