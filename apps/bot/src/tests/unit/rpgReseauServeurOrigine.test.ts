import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

// Réseau : `guildId` désigne le principal, `originGuildId` le serveur où l'on a joué.
const configRead = mock(async (_args: { where: { guildId: string } }) => null);
const guildRead = mock(async (_args: { where: { id: string } }) => ({ clansEnabled: true, currentClanSeason: 1 }));

const mockDb = {
  rpgClanTowerConfig: { findUnique: configRead },
  rpgClanTowerConquest: { findMany: async () => [] },
  clan: { findMany: async () => [] },
  guild: { findUnique: guildRead },
  // Close entre-temps par un autre processus : rien n'est versé, seules les lectures comptent ici.
  rpgClanTowerEvent: { updateMany: async () => ({ count: 0 }) },
};
for (const dbPath of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, dbPath), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { closeClanTowerEvent } = await import('../../services/features/rpg/rpgClanTowerService.js');
type ClanTowerEvent = Parameters<typeof closeClanTowerEvent>[0];

const event = (originGuildId: string | null) => ({ id: 'event-1', guildId: 'principal', originGuildId }) as ClanTowerEvent;

describe('clôture de la Tour de clan en réseau', () => {
  test('lit le barème et la saison du serveur qui a ouvert la semaine', async () => {
    await closeClanTowerEvent(event('rattache'));

    expect(configRead.mock.lastCall?.[0].where.guildId).toBe('rattache');
    expect(guildRead.mock.lastCall?.[0].where.id).toBe('rattache');
  });

  test('un événement d\'avant la colonne garde les réglages du principal', async () => {
    await closeClanTowerEvent(event(null));

    expect(configRead.mock.lastCall?.[0].where.guildId).toBe('principal');
    expect(guildRead.mock.lastCall?.[0].where.id).toBe('principal');
  });
});
