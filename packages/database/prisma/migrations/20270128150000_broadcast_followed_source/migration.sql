-- Source des notes de mise à jour à laquelle chaque serveur a été abonné : un
-- abonnement retiré sur Discord n'est plus recréé par la synchro.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "broadcastFollowedSourceId" TEXT;

-- Les serveurs qui ont déjà un salon des notes ont été abonnés à la source actuelle.
UPDATE "guilds"
SET "broadcastFollowedSourceId" = (
  SELECT "value"::jsonb ->> 'channelId' FROM "bot_global_config" WHERE "key" = 'BROADCAST_SOURCE_CHANNEL'
)
WHERE "broadcastChannelId" IS NOT NULL AND "broadcastFollowedSourceId" IS NULL;
