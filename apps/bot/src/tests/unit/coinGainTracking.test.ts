import { describe, expect, mock, test } from 'bun:test';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { coinGainExtension, withoutCoinGain } from '../../services/analytics/coinGainTracking.js';

const member = { guildId: 'g1', userId: 'u1' };

function setup() {
  const gains: number[] = [];
  const extension = coinGainExtension(async () => member, async (_member, coins) => void gains.push(coins));
  return { gains, ops: extension.query.rpgProfile };
}

const increment = (value: number) => ({ balance: { increment: value } });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('pièces gagnées', () => {
  test('compte les incréments positifs, quelle que soit l’écriture', async () => {
    const { gains, ops } = setup();
    await ops.update({ args: { where: { id: 'p' }, data: increment(5) }, query: async () => member });
    await ops.upsert({ args: { where: {}, update: increment(7), create: {} }, query: async () => member });
    await ops.updateMany({ args: { where: { id: 'p' }, data: increment(9) }, query: async () => ({ count: 1 }) });
    await settle();
    expect(gains).toEqual([5, 7, 9]);
  });

  test('ignore débits, valeurs posées et écritures conditionnelles sans effet', async () => {
    const { gains, ops } = setup();
    await ops.update({ args: { data: { balance: { decrement: 5 } } }, query: async () => member });
    await ops.update({ args: { data: { balance: 100 } }, query: async () => member });
    await ops.updateMany({ args: { where: { id: 'p' }, data: increment(-3) }, query: async () => ({ count: 1 }) });
    await ops.updateMany({ args: { where: { id: 'p' }, data: increment(3) }, query: async () => ({ count: 0 }) });
    await settle();
    expect(gains).toEqual([]);
  });

  test('un select réduit est complété pour connaître le membre', async () => {
    const { ops } = setup();
    const query = mock(async (_args: unknown) => member);
    await ops.update({ args: { data: increment(1), select: { balance: true } }, query });
    expect(query.mock.calls[0]![0]).toMatchObject({ select: { balance: true, guildId: true, userId: true } });
  });

  test('withoutCoinGain exclut tout, ou seulement la mise rendue', async () => {
    const { gains, ops } = setup();
    const write = (value: number) => () => ops.update({ args: { data: increment(value) }, query: async () => member });
    await withoutCoinGain(write(500));
    await withoutCoinGain(write(140), 100);
    await withoutCoinGain(write(100), 100);
    await write(2)();
    await settle();
    expect(gains).toEqual([40, 2]);
  });

  // Les requêtes Prisma sont paresseuses : le contexte doit tenir jusqu'à leur exécution.
  test('le contexte suit une vraie requête Prisma', async () => {
    const seen: number[] = [];
    const base = new PrismaClient({ adapter: new PrismaPg({ connectionString: 'postgresql://x:x@127.0.0.1:1/x' }) });
    const client = base
      .$extends(coinGainExtension(async () => member, async (_member, coins) => void seen.push(coins)))
      .$extends({ query: { rpgProfile: { update: async () => member as never } } });
    const write = () => client.rpgProfile.update({ where: { id: 'p' }, data: increment(10) });
    await withoutCoinGain(write);
    await write();
    await settle();
    expect(seen).toEqual([10]);
  });
});
