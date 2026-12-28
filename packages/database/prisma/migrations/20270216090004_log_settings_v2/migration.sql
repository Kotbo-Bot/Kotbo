-- Rejouable.
-- Réglages globaux des logs : format, salon par famille, recopie des pièces
-- jointes, mémoire des messages. Les défauts reproduisent le comportement
-- d'avant : aucune config existante ne change.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "logFormat" TEXT NOT NULL DEFAULT 'default';
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "logCategoryChannels" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "logAttachmentCopy" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "logMessageCacheHours" INTEGER NOT NULL DEFAULT 2;

-- Les réactions deviennent un type de log coupé par défaut. Aucune ligne
-- n'existe encore pour ce type ; rien à migrer. Les types déplacés de
-- famille (channel_lifecycle, role_lifecycle) gardent leur identifiant et
-- donc leur réglage.
