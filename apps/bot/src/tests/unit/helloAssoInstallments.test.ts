/** Commande HelloAsso payée en plusieurs fois : l'objectif se franchit à l'échéance qui le dépasse. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { kotboEventBus } from '@kotbo/core';
import { completeModuleMock } from '../helpers/moduleMock.js';

let collected = 0;
const db = { helloAssoPayment: { aggregate: async () => ({ _sum: { amountCents: collected } }) } };
for (const [module, overrides] of [
  ['utils/db', { default: db, prisma: db, prismaRead: db }],
  ['utils/cache', { getCachedGuild: async () => ({ language: 'fr' }) }],
] as const) {
  const source = path.resolve(import.meta.dir, `../../${module}.ts`);
  for (const ext of ['ts', 'js']) {
    mock.module(path.resolve(import.meta.dir, `../../${module}.${ext}`), () => completeModuleMock(source, overrides));
  }
}
const { onPaymentAmountChanged } = await import('../../services/integrations/helloAssoActions.js');

const features = { goals: { on: true, rules: [{ formSlug: 'don', target: 100, channelId: 'c', message: 'Objectif' }] } };
// Salon introuvable : la jauge ne se poste pas, seul le franchissement compte ici.
const guild = { id: 'g', preferredLocale: 'fr', channels: { cache: new Map(), fetch: async () => null } } as never;
const payment = (amountCents: number) => ({ orderId: '1', formSlug: 'don', isMembership: false, amountCents }) as never;
const reached: number[] = [];
kotboEventBus.subscribe('helloasso:goal', (event: { amountCents: number }) => { reached.push(event.amountCents); });

beforeEach(() => { reached.length = 0; });

describe('échéances HelloAsso', () => {
  test("l'échéance qui dépasse l'objectif le signale une fois", async () => {
    collected = 12_000;
    await onPaymentAmountChanged(guild, features, payment(6_000), 3_000);
    collected = 15_000;
    await onPaymentAmountChanged(guild, features, payment(9_000), 6_000);
    expect(reached).toEqual([12_000]);
  });
});
