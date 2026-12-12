-- Module Tournois : le tournoi et ses phases, ses participants, les résultats saisis
-- par le staff. Rejouable : chaque ajout est conditionnel.

CREATE TABLE IF NOT EXISTS "tournaments" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "channelId" TEXT,
    "messageId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "phases" JSONB NOT NULL DEFAULT '[]',
    "maxEntrants" INTEGER NOT NULL DEFAULT 0,
    "requiredRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "publishedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tournaments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tournaments_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "tournaments_guildId_createdAt_idx" ON "tournaments"("guildId", "createdAt");

CREATE TABLE IF NOT EXISTS "tournament_entrants" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT,
    "name" TEXT NOT NULL,
    "seed" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tournament_entrants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tournament_entrants_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "tournament_entrants_tournamentId_userId_key" ON "tournament_entrants"("tournamentId", "userId");
CREATE INDEX IF NOT EXISTS "tournament_entrants_tournamentId_seed_idx" ON "tournament_entrants"("tournamentId", "seed");

CREATE TABLE IF NOT EXISTS "tournament_results" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "phase" INTEGER NOT NULL,
    "stage" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "entrantIds" TEXT[],
    "scores" INTEGER[],
    "reportedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tournament_results_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tournament_results_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "tournament_results_tournamentId_phase_stage_round_position_key" ON "tournament_results"("tournamentId", "phase", "stage", "round", "position");
