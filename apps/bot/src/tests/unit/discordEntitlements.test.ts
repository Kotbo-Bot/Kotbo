/**
 * Achat de Plus sur Discord : ouverture, fin, et cohabitation avec Stripe et les
 * cadeaux. Seuls la base et les services voisins (offre, accès, parcours) sont simulés.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

const GUILD_ID = '100000000000000001';
const DAY = 24 * 60 * 60_000;

type Row = Record<string, unknown>;
let row: Row | null = null;
let gift: { plan: string; expiresAt: Date } | null = null;

const fakePrisma = {
  guild: {
    findUnique: async () => (row ? { ...row } : null),
    findMany: async () => (row?.discordEntitlementId ? [{ id: GUILD_ID, discordEntitlementId: row.discordEntitlementId }] : []),
    upsert: async ({ update, create }: { update: Row; create: Row }) => {
      row = row ? { ...row, ...update } : { plan: 'FREE', accessExpiredAt: null, ...create };
      return row;
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      if (row?.discordEntitlementId !== where.discordEntitlementId) return { count: 0 };
      row = { ...row, ...data };
      return { count: 1 };
    },
  },
  billingGift: { findFirst: async () => gift },
};

function mockModule(relative: string, overrides: Record<string, unknown>): void {
  const source = path.resolve(import.meta.dir, `${relative}.ts`);
  for (const ext of ['ts', 'js']) {
    mock.module(path.resolve(import.meta.dir, `${relative}.${ext}`), () => completeModuleMock(source, overrides));
  }
}

const setGuildPlan = mock(async (_guildId: string, plan: string) => {
  row = { ...row, plan };
});
const grantAccess = mock(async (_guildId: string, _grant: { durationMinutes?: number | null }) => {
  row = { ...row, accessExpiredAt: null };
});
const announceAccessEnded = mock(async () => {});
const sendBillingNotice = mock(async () => true);
const sendDiscordCancellationDm = mock(async () => {});
mockModule('../../utils/db', { default: fakePrisma, prisma: fakePrisma, prismaRead: fakePrisma });
mockModule('../../services/system/planService', { setGuildPlan });
mockModule('../../services/system/accessService', {
  grantAccess,
  announceAccessEnded,
  sendBillingNotice,
  markAccessExpired: async () => {
    if (row?.accessExpiredAt) return false;
    row = { ...row, accessExpiredAt: new Date() };
    return true;
  },
  minutesUntil: (date: Date) => Math.ceil((date.getTime() - Date.now()) / 60_000),
});
mockModule('../../services/system/feedbackService', { sendDiscordCancellationDm });
mockModule('../../api/shared/core', { getDashboardOrigin: () => 'https://kotbo.test' });
mockModule('../../services/core/onboardingGate', { markOnboardingComplete: async () => {} });

const { catchUpDiscordEntitlements, syncDiscordEntitlement } = await import('../../services/billing/discordEntitlements.js');

const client = {} as Client;
const sync = (over: Partial<{ id: string; guildId: string | null; deleted: boolean; endsAt: Date | null }> = {}) =>
  syncDiscordEntitlement(client, { id: '1', guildId: GUILD_ID, deleted: false, endsAt: null, ...over });

beforeEach(() => {
  row = null;
  gift = null;
  setGuildPlan.mockClear();
  grantAccess.mockClear();
  announceAccessEnded.mockClear();
  sendBillingNotice.mockClear();
  sendDiscordCancellationDm.mockClear();
});

describe('achat de Plus sur Discord', () => {
  test("l'achat ouvre Plus sans échéance, une seule fois", async () => {
    await sync();
    await sync();

    expect(row).toMatchObject({ plan: 'PLUS', discordEntitlementId: '1' });
    expect(grantAccess).toHaveBeenCalledTimes(1);
    expect(grantAccess.mock.calls[0]?.[1].durationMinutes).toBeNull();
  });

  test("la fin remet le serveur en gratuit et ne l'annonce qu'une fois", async () => {
    await sync();
    await sync({ endsAt: new Date(Date.now() - 1000) });
    await sync({ deleted: true });

    expect(row).toMatchObject({ plan: 'FREE', discordEntitlementId: null });
    expect(announceAccessEnded).toHaveBeenCalledTimes(1);
    expect(sendDiscordCancellationDm).toHaveBeenCalledTimes(1);
  });

  test('un cadeau encore en cours reprend à la fin', async () => {
    await sync();
    gift = { plan: 'PLUS', expiresAt: new Date(Date.now() + DAY) };
    await sync({ deleted: true });

    expect(row?.plan).toBe('PLUS');
    expect(announceAccessEnded).not.toHaveBeenCalled();
  });

  test("Stripe garde la main sur l'offre tant qu'il couvre le serveur", async () => {
    row = { plan: 'PRO', stripeSubscriptionStatus: 'active', accessExpiredAt: null };
    await sync();
    expect(row).toMatchObject({ plan: 'PRO', discordEntitlementId: '1' });
    await sync({ deleted: true });

    expect(row).toMatchObject({ plan: 'PRO', discordEntitlementId: null });
    expect(setGuildPlan).not.toHaveBeenCalled();
  });

  test('un achat en plus de Stripe prévient le payeur une seule fois', async () => {
    row = { plan: 'PLUS', stripeSubscriptionStatus: 'active', accessExpiredAt: null };
    await sync();
    await sync();

    expect(sendBillingNotice).toHaveBeenCalledTimes(1);
  });

  test("la fin d'un autre achat ne coupe pas celui qui couvre", async () => {
    await sync();
    await sync({ id: '2', deleted: true });

    expect(row).toMatchObject({ plan: 'PLUS', discordEntitlementId: '1' });
  });

  test('une panne de Discord au rattrapage ne coupe personne', async () => {
    await sync();
    const fetch = mock(async (options: { entitlement?: string }) => {
      if (options.entitlement) throw new Error('503');
      return new Map();
    });
    await catchUpDiscordEntitlements({ application: { entitlements: { fetch } } } as unknown as Client<true>, 'sku');

    expect(row).toMatchObject({ plan: 'PLUS', discordEntitlementId: '1' });
  });
});
