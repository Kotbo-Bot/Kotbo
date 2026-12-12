-- Rejouable.
-- Quota mensuel des questions Ctrl J en gratuit.
CREATE TABLE IF NOT EXISTS "analytics_ask_usages" (
  "guildId" TEXT NOT NULL,
  "monthKey" TEXT NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "analytics_ask_usages_pkey" PRIMARY KEY ("guildId", "monthKey")
);
