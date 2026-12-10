-- Tournois : pronostics d'un match, reliés à un pari libre du module Paris. Rejouable.
CREATE TABLE IF NOT EXISTS "tournament_bets" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "phase" INTEGER NOT NULL,
    "stage" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "entrantIds" TEXT[],
    "betId" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tournament_bets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tournament_bets_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "tournament_bets_betId_key" ON "tournament_bets"("betId");
CREATE UNIQUE INDEX IF NOT EXISTS "tournament_bets_tournamentId_phase_stage_round_position_key" ON "tournament_bets"("tournamentId", "phase", "stage", "round", "position");
