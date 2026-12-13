ALTER TABLE "staff_calls" ADD COLUMN "startNotifiedAt" TIMESTAMP(3);
ALTER TABLE "custom_event_registrations" ADD COLUMN "pendingMemberIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
