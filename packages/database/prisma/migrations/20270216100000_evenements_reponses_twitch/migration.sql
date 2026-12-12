-- Rejouable.
-- Événements personnalisés : rappel déjà envoyé aux inscrits.
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "reminderSentAt" TIMESTAMP(3);
-- Réponses automatiques : délai entre deux déclenchements (0 = aucun) et compteur d'utilisations.
ALTER TABLE "auto_responses" ADD COLUMN IF NOT EXISTS "cooldownSeconds" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "auto_responses" ADD COLUMN IF NOT EXISTS "cooldownScope" TEXT NOT NULL DEFAULT 'CHANNEL';
ALTER TABLE "auto_responses" ADD COLUMN IF NOT EXISTS "usageCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "auto_responses" ADD COLUMN IF NOT EXISTS "lastUsedAt" TIMESTAMP(3);
-- Twitch : de quoi retrouver et réécrire l'annonce en fin de live.
ALTER TABLE "twitch_channel_follows" ADD COLUMN IF NOT EXISTS "liveMessageId" TEXT;
ALTER TABLE "twitch_channel_follows" ADD COLUMN IF NOT EXISTS "liveChannelId" TEXT;
ALTER TABLE "twitch_channel_follows" ADD COLUMN IF NOT EXISTS "liveTitle" TEXT;
ALTER TABLE "twitch_channel_follows" ADD COLUMN IF NOT EXISTS "liveStartedAt" TIMESTAMP(3);
ALTER TABLE "twitch_channel_follows" ADD COLUMN IF NOT EXISTS "offlineAt" TIMESTAMP(3);
