-- Snapshots du Wrapped 2026 et réglages par serveur.
-- Rejouable : chaque ajout est conditionnel.

CREATE TABLE IF NOT EXISTS "wrapped_snapshots" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "route" TEXT NOT NULL DEFAULT 'full',
    "data" JSONB NOT NULL,
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "durationMs" INTEGER,
    "computedAt" TIMESTAMP(3) NOT NULL,
    "frozenAt" TIMESTAMP(3),
    "shareToken" TEXT,
    "sharedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "wrapped_snapshots_pkey" PRIMARY KEY ("guildId","userId","year","kind")
);

CREATE TABLE IF NOT EXISTS "wrapped_guild_settings" (
    "guildId" TEXT NOT NULL,
    "publicEnabled" BOOLEAN NOT NULL DEFAULT false,
    "lockOverride" BOOLEAN,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "wrapped_guild_settings_pkey" PRIMARY KEY ("guildId")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wrapped_snapshots_shareToken_key" ON "wrapped_snapshots"("shareToken");
CREATE INDEX IF NOT EXISTS "wrapped_snapshots_year_kind_frozenAt_idx" ON "wrapped_snapshots"("year", "kind", "frozenAt");
CREATE INDEX IF NOT EXISTS "wrapped_snapshots_year_kind_computedAt_idx" ON "wrapped_snapshots"("year", "kind", "computedAt");
CREATE INDEX IF NOT EXISTS "wrapped_snapshots_userId_year_idx" ON "wrapped_snapshots"("userId", "year");
