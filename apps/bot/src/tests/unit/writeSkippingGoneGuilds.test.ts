import { describe, expect, test } from 'bun:test';
import { writeSkippingGoneGuilds } from '../../utils/writeSkippingGoneGuilds.js';

const rows = [{ guildId: 'a', n: 1 }, { guildId: 'gone', n: 2 }, { guildId: 'a', n: 3 }, { guildId: 'b', n: 4 }];
const refused = (code: string) => Object.assign(new Error(code), { code });

describe('writeSkippingGoneGuilds', () => {
  test('un serveur effacé ne bloque pas les lignes des autres', async () => {
    const written: number[] = [];
    const { failed } = await writeSkippingGoneGuilds(rows, async (batch) => {
      if (batch.some((r) => r.guildId === 'gone')) throw refused('P2003');
      written.push(...batch.map((r) => r.n));
    });
    expect(written).toEqual([1, 3, 4]);
    expect(failed).toEqual([]);
  });

  test('base injoignable : tout le lot est à retenter', async () => {
    const { failed } = await writeSkippingGoneGuilds(rows, async () => { throw refused('P1001'); });
    expect(failed).toEqual(rows);
  });
});
