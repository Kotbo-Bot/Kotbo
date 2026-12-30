import { describe, expect, test } from 'bun:test';
import { findGuildItem } from '../../services/features/rpg/rpgItemLookup.js';

const base = (rows: Array<{ id: string; guildId: string | null }>) => ({ rpgItem: { findMany: async () => rows } }) as never;

describe('objet désigné par son nom', () => {
  test("l'objet du serveur l'emporte sur le livré, quel que soit l'ordre rendu", async () => {
    const livre = { id: 'livre', guildId: null };
    const serveur = { id: 'serveur', guildId: 'g' };
    expect((await findGuildItem(base([livre, serveur]), 'g', 'Potion'))?.id).toBe('serveur');
    expect((await findGuildItem(base([serveur, livre]), 'g', 'Potion'))?.id).toBe('serveur');
  });

  test("à défaut, l'objet livré ; sinon rien", async () => {
    expect((await findGuildItem(base([{ id: 'livre', guildId: null }]), 'g', 'Potion'))?.id).toBe('livre');
    expect(await findGuildItem(base([]), 'g', 'Potion')).toBeNull();
  });
});
