import prisma from './db.js';

/** En maintenance, seuls le propriétaire du bot et les admins globaux gardent la main. */
export async function bypassesMaintenance(userId: string): Promise<boolean> {
  if (userId === process.env.DISCORD_CLIENT_OWNER_ID) return true;
  return !!(await prisma.globalAdmin.findUnique({ where: { userId } }));
}
