import type { Prisma } from '@prisma/client';

/** Objet du catalogue désigné par son nom : celui du serveur l'emporte sur le livré du même nom. */
export async function findGuildItem(db: Prisma.TransactionClient, guildId: string, name: string) {
  const items = await db.rpgItem.findMany({
    where: { name, OR: [{ guildId: null }, { guildId }] },
    select: { id: true, emoji: true, guildId: true },
  });
  return items.find((candidate) => candidate.guildId !== null) ?? items[0] ?? null;
}
