-- Rejouable.
-- Pause des automatisations, demande de fermeture et note interne d'un ticket.
ALTER TABLE "tickets"
  ADD COLUMN IF NOT EXISTS "paused" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "pausedUntil" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "pausedById" TEXT,
  ADD COLUMN IF NOT EXISTS "closeRequestedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "closeRequestedById" TEXT,
  ADD COLUMN IF NOT EXISTS "closeRequestReason" TEXT,
  ADD COLUMN IF NOT EXISTS "closeRequestAutoHours" INTEGER,
  ADD COLUMN IF NOT EXISTS "closeRequestMessageId" TEXT,
  ADD COLUMN IF NOT EXISTS "staffNote" TEXT,
  ADD COLUMN IF NOT EXISTS "staffNoteById" TEXT,
  ADD COLUMN IF NOT EXISTS "staffNoteAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "tickets_closeRequestedAt_idx" ON "tickets"("closeRequestedAt");
