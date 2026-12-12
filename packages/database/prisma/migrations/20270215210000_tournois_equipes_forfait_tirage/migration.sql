-- Forfait, tirage au sort en direct, équipes, heure et lieu des matchs, historique des résultats.
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "teamSize" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "drawStartsAt" TIMESTAMP(3);
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "drawStepMs" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "drawMessageId" TEXT;
ALTER TABLE "tournament_entrants" ADD COLUMN IF NOT EXISTS "withdrawnAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "tournament_teams" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "entrantId" TEXT,
    "waiterId" TEXT,
    "code" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tournament_teams_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tournament_teams_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tournament_teams_entrantId_fkey" FOREIGN KEY ("entrantId") REFERENCES "tournament_entrants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tournament_teams_waiterId_fkey" FOREIGN KEY ("waiterId") REFERENCES "tournament_waiters"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "tournament_teams_entrantId_key" ON "tournament_teams"("entrantId");
CREATE UNIQUE INDEX IF NOT EXISTS "tournament_teams_waiterId_key" ON "tournament_teams"("waiterId");
CREATE UNIQUE INDEX IF NOT EXISTS "tournament_teams_tournamentId_code_key" ON "tournament_teams"("tournamentId", "code");

CREATE TABLE IF NOT EXISTS "tournament_team_members" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tournament_team_members_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tournament_team_members_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "tournament_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "tournament_team_members_tournamentId_userId_key" ON "tournament_team_members"("tournamentId", "userId");
CREATE INDEX IF NOT EXISTS "tournament_team_members_teamId_createdAt_idx" ON "tournament_team_members"("teamId", "createdAt");
CREATE INDEX IF NOT EXISTS "tournament_team_members_userId_idx" ON "tournament_team_members"("userId");

CREATE TABLE IF NOT EXISTS "tournament_match_slots" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "phase" INTEGER NOT NULL,
    "stage" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "startsAt" TIMESTAMP(3),
    "place" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "tournament_match_slots_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tournament_match_slots_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "tournament_match_slots_tournamentId_phase_stage_round_posit_key" ON "tournament_match_slots"("tournamentId", "phase", "stage", "round", "position");

CREATE TABLE IF NOT EXISTS "tournament_result_changes" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "phase" INTEGER NOT NULL,
    "stage" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "matchNumber" INTEGER NOT NULL,
    "entrantIds" TEXT[],
    "scores" INTEGER[],
    "previousEntrantIds" TEXT[],
    "previousScores" INTEGER[],
    "changedBy" TEXT,
    "undoneAt" TIMESTAMP(3),
    "undoneBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tournament_result_changes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tournament_result_changes_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "tournament_result_changes_tournamentId_createdAt_idx" ON "tournament_result_changes"("tournamentId", "createdAt");
