-- Rejouable.
-- Cadenas dans le pseudo des membres en quarantaine, et nettoyage après sanction.
ALTER TABLE "raid_protection_configs" ADD COLUMN IF NOT EXISTS "jailNicknameLock" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "raid_protection_configs" ADD COLUMN IF NOT EXISTS "sanctionCleanupTypes" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "raid_protection_configs" ADD COLUMN IF NOT EXISTS "sanctionCleanupMessages" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "raid_protection_configs" ADD COLUMN IF NOT EXISTS "sanctionCleanupInvites" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "member_jails" ADD COLUMN IF NOT EXISTS "nickLocked" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "member_jails" ADD COLUMN IF NOT EXISTS "nickBefore" TEXT;
