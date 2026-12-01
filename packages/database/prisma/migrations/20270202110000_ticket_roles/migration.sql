ALTER TABLE "guilds" ADD COLUMN "ticketStaffRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "guilds" ADD COLUMN "ticketSupervisorRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "guilds" ADD COLUMN "ticketPingRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
