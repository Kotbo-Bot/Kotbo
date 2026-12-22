-- Rejouable.
-- L'Archipel : réglages, doublons, mers partagées, marins et découvreurs d'îles.

CREATE TABLE IF NOT EXISTS "archipelago_configs" (
    "guildId" TEXT NOT NULL,
    "seaSize" TEXT NOT NULL DEFAULT 'SMALL',
    "announceChannelId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "archipelago_configs_pkey" PRIMARY KEY ("guildId"),
    CONSTRAINT "archipelago_configs_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "archipelago_purses" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "doubloons" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "archipelago_purses_pkey" PRIMARY KEY ("guildId", "userId"),
    CONSTRAINT "archipelago_purses_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "archipelago_purses_userId_idx" ON "archipelago_purses"("userId");

CREATE TABLE IF NOT EXISTS "archipelago_seas" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "seed" INTEGER NOT NULL,
    "size" TEXT NOT NULL,
    "discovered" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lit" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "looted" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "milestone" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "archipelago_seas_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "archipelago_seas_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "archipelago_seas_guildId_number_key" ON "archipelago_seas"("guildId", "number");

CREATE TABLE IF NOT EXISTS "archipelago_sailors" (
    "id" TEXT NOT NULL,
    "seaId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "position" TEXT NOT NULL,
    "supplies" INTEGER NOT NULL,
    "suppliesAt" TIMESTAMP(3) NOT NULL,
    "cargo" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "fragments" INTEGER NOT NULL DEFAULT 0,
    "renown" INTEGER NOT NULL DEFAULT 0,
    "visits" JSONB NOT NULL DEFAULT '{}',
    "ship" JSONB NOT NULL DEFAULT '{}',
    "encounter" TEXT,
    "bonusPaid" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActionAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "archipelago_sailors_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "archipelago_sailors_seaId_fkey" FOREIGN KEY ("seaId") REFERENCES "archipelago_seas"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "archipelago_sailors_seaId_userId_key" ON "archipelago_sailors"("seaId", "userId");
CREATE INDEX IF NOT EXISTS "archipelago_sailors_seaId_renown_idx" ON "archipelago_sailors"("seaId", "renown");
CREATE INDEX IF NOT EXISTS "archipelago_sailors_guildId_userId_idx" ON "archipelago_sailors"("guildId", "userId");

CREATE TABLE IF NOT EXISTS "archipelago_discoveries" (
    "id" TEXT NOT NULL,
    "seaId" TEXT NOT NULL,
    "islandId" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "archipelago_discoveries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "archipelago_discoveries_seaId_fkey" FOREIGN KEY ("seaId") REFERENCES "archipelago_seas"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "archipelago_discoveries_seaId_islandId_key" ON "archipelago_discoveries"("seaId", "islandId");
CREATE INDEX IF NOT EXISTS "archipelago_discoveries_userId_idx" ON "archipelago_discoveries"("userId");
