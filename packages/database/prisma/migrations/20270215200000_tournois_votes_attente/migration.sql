-- Tournois : votes des membres et liste d'attente. Rejouable.
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "voteMinutes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "votesAtOnce" INTEGER NOT NULL DEFAULT 4;

CREATE TABLE IF NOT EXISTS "tournament_waiters" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tournament_waiters_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tournament_waiters_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "tournament_waiters_tournamentId_userId_key" ON "tournament_waiters"("tournamentId", "userId");
CREATE INDEX IF NOT EXISTS "tournament_waiters_tournamentId_createdAt_idx" ON "tournament_waiters"("tournamentId", "createdAt");

CREATE TABLE IF NOT EXISTS "tournament_votes" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "phase" INTEGER NOT NULL,
    "stage" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "entrantIds" TEXT[],
    "channelId" TEXT NOT NULL,
    "messageId" TEXT,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tournament_votes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tournament_votes_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "tournament_votes_tournamentId_phase_stage_round_position_key" ON "tournament_votes"("tournamentId", "phase", "stage", "round", "position");
CREATE INDEX IF NOT EXISTS "tournament_votes_endsAt_idx" ON "tournament_votes"("endsAt");

CREATE TABLE IF NOT EXISTS "tournament_vote_ballots" (
    "voteId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "choice" INTEGER NOT NULL,

    CONSTRAINT "tournament_vote_ballots_pkey" PRIMARY KEY ("voteId", "userId"),
    CONSTRAINT "tournament_vote_ballots_voteId_fkey" FOREIGN KEY ("voteId") REFERENCES "tournament_votes"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
