ALTER TABLE "guild_network_members" ADD COLUMN IF NOT EXISTS "localGroups" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
