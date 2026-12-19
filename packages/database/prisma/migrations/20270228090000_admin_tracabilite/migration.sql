ALTER TABLE "bot_error_logs" ADD COLUMN "guildId" TEXT;
ALTER TABLE "bot_error_logs" ADD COLUMN "userId" TEXT;
CREATE INDEX "bot_error_logs_guildId_createdAt_idx" ON "bot_error_logs"("guildId", "createdAt");

CREATE TABLE "bot_error_resolutions" (
    "fingerprint" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "source" TEXT,
    "version" TEXT NOT NULL,
    "resolvedBy" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "regressedAt" TIMESTAMP(3),

    CONSTRAINT "bot_error_resolutions_pkey" PRIMARY KEY ("fingerprint")
);
