-- Rejouable.
ALTER TABLE "staff_calls" ADD COLUMN IF NOT EXISTS "startNotifiedAt" TIMESTAMP(3);
ALTER TABLE "custom_event_registrations" ADD COLUMN IF NOT EXISTS "pendingMemberIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
